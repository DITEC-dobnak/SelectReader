import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { connect } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, rm, access, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Cache } from '../reader.mjs';
import { createServer, Reader, currentWindowsIdentity, checkRelease, dataDirectory } from '../server.mjs';
import { ModelReadError } from '../direct-models.mjs';
import { diagnosticLog } from '../diagnostic-log.mjs';
import { selection, diagram, item, snapshot } from './fixture.mjs';

async function setup(t, options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'select-reader-api-test-'));
  const cache = new Cache(directory), reader = new Reader(cache, {retryDelay: options.retryDelay ?? 5000});
  const server = createServer(reader, cache, { port: 0, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, data, headers = {}) => fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) });
  t.after(async () => {
    reader.cancelRetry();
    reader.controller?.abort();
    await new Promise(resolve => server.close(resolve));
    await cache.writes;
    await rm(directory, { recursive: true });
  });
  return { reader, cache, server, base, post };
}

test('installed builds separate persistent data from binaries while portable builds keep local data', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'select-reader-install-test-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const localAppData = path.join(directory, 'user-data');
  assert.equal(dataDirectory({appRoot:directory, localAppData}), directory);
  await writeFile(path.join(directory, 'SelectReader.install.ini'), '[Installation]\nMode=installed\n');
  assert.equal(dataDirectory({appRoot:directory, localAppData}), path.join(localAppData, 'SelectReader', 'Data'));
  assert.equal(dataDirectory({appRoot:path.join(directory, 'updated-app'), installed:true, localAppData}),
    path.join(localAppData, 'SelectReader', 'Data'));
  for (const invalid of ['', 'relative-path']) {
    assert.throws(() => dataDirectory({appRoot:directory, localAppData:invalid}), /LOCALAPPDATA/);
  }
});

test('legacy state diagrams refresh action captions online and remain usable offline', async t => {
  const {reader} = await setup(t);
  const entry = {...diagram,nativeClass:'_Ent2_StateDiagram',type:'State Diagram'};
  const legacy = {id:entry.id,attributes:{},relations:[],warnings:[],diagram:{symbols:[]}};
  reader.selection = selection;
  reader.entries.set(entry.id,entry);
  reader.details.set(entry.id,legacy);
  let calls = 0;
  reader.detailLoader = async ()=>{
    calls++;
    return {...legacy,diagram:{schemaVersion:1,symbols:[{id:'transition',eventActionText:'Send application'}]}};
  };
  reader.offline = true;
  assert.equal((await reader.detail(entry.id)).diagram.schemaVersion,undefined);
  assert.equal(calls,0);
  reader.offline = false;
  assert.equal((await reader.detail(entry.id)).diagram.symbols[0].eventActionText,'Send application');
  assert.equal((await reader.detail(entry.id)).diagram.schemaVersion,1);
  assert.equal(calls,1);
});

test('diagnostics rotate across restarts, keep only two bounded logs and omit private fields', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'select-reader-log-test-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  for (let run=0; run<2; run++) {
    const logger=diagnosticLog(directory,512);
    for (let i=0; i<30; i++)
      logger.error({event:'request-failed',code:'MODEL_READ',status:500,password:'private',message:'secret model name'});
  }
  assert.deepEqual((await readdir(directory)).sort(),['reader.log','reader.previous.log']);
  for (const name of await readdir(directory)) {
    const bytes=await readFile(path.join(directory,name));
    assert.ok(bytes.length>0 && bytes.length<=512);
    assert.doesNotMatch(bytes.toString(),/private|secret/);
    for (const line of bytes.toString().trim().split('\n')) {
      const record=JSON.parse(line);
      assert.equal(record.code,'MODEL_READ');
      assert.equal(record.status,500);
    }
  }
});

test('release notification only advertises newer stable versions, comparing numeric components', async () => {
  const release = (tag_name, extra = {}) => async () => Response.json({tag_name, ...extra});
  assert.equal(await checkRelease('1.9.2', release('v1.10.0')), '1.10.0');
  assert.equal(await checkRelease('1.10.0', release('v1.9.9')), null);
  assert.equal(await checkRelease('1.10.0', release('v1.10.0')), null);
  assert.equal(await checkRelease('1.10.0', release('v2.0.0', {prerelease:true})), null);
  await assert.rejects(checkRelease('1.0.0', async () => new Response(null,{status:403})), /403/);
});

test('update checks are shared across views and retry after an hour, including after a failure', async t => {
  let calls = 0, now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const {base} = await setup(t, {releaseProvider: async () => {
    if (++calls === 2) throw new Error('offline');
    return calls === 1 ? null : '2.0.0';
  }});
  const check = () => fetch(`${base}/api/update`);
  const first = await Promise.all([check(), check()]);
  assert.equal((await first[0].json()).available, null);
  assert.equal((await first[1].json()).available, null);
  now += 3_599_999;
  assert.equal((await (await check()).json()).available, null);
  assert.equal(calls, 1);
  now++;
  assert.ok(!(await check()).ok);
  assert.ok(!(await check()).ok);
  assert.equal(calls, 2);
  now += 3_600_000;
  assert.equal((await (await check()).json()).available, '2.0.0');
  assert.equal(calls, 3);
});

test('manual update checks bypass cached results and failures, requiring a local Origin', async t => {
  let calls = 0;
  const {base,post} = await setup(t, {releaseProvider: async () => {
    calls++;
    if (calls === 3) throw new Error('offline');
    return calls === 1 ? null : '2.0.0';
  }});
  const headers = {Origin:base};
  assert.equal((await (await fetch(`${base}/api/update`)).json()).available,null);
  assert.equal((await post('/api/update',{})).status,403);
  assert.equal(calls,1);
  assert.equal((await (await post('/api/update',{},headers)).json()).available,'2.0.0');
  assert.equal(calls,2);
  assert.equal((await (await fetch(`${base}/api/update`)).json()).available,'2.0.0');
  assert.equal(calls,2);
  assert.equal((await post('/api/update',{},headers)).status,500);
  assert.equal((await fetch(`${base}/api/update`)).status,500);
  assert.equal(calls,3);
  assert.equal((await (await post('/api/update',{},headers)).json()).available,'2.0.0');
  assert.equal(calls,4);
});

test('missing-only retries preserve fresh entries and narrow the next retry after partial success', async t => {
  const keys = ['_Ent2_A','_Ent2_B','_Ent2_C'], modelId = '00010002000000ff';
  const seen = [];
  const { reader, base, post } = await setup(t, { nativeCatalog: async (_, {onReady,onBatch,retryClasses}) => {
    const i = seen.length;
    seen.push(retryClasses ? [...retryClasses] : null);
    onReady({ modelId, contextId: '0001000200000011' });
    onBatch([[diagram], [item], []][i]);
    return { complete: i === 2, schemaClasses: keys, errors: keys.slice(i+1).map(className => ({className,code:'TCP_TIMEOUT'})) };
  } });
  const target = {...selection, modelId}, headers = {Origin:base};
  for (let i=0;i<3;i++) {
    assert.equal((await post(i ? '/api/catalog/missing' : '/api/open', target, headers)).status,200);
    await reader.job;
    assert.equal(reader.state().missingTypeCount, 2-i);
  }
  assert.deepEqual(seen,[null,keys.slice(1),keys.slice(2)]);
  assert.deepEqual([...reader.entries.keys()], [diagram.id,item.id]);
  assert.equal(reader.catalogComplete,true);
  assert.equal((await post('/api/catalog/missing', target, headers)).status,409);
});

test('automatically retries only missing types after each completed partial pass and recovers from connection failure', async t => {
  const modelId='00010002000000ff', classes=['_Ent2_A','_Ent2_B'], seen=[];
  let release, started;
  const waiting = new Promise(resolve => { started=resolve; });
  const {reader,base,post}=await setup(t, {
    retryDelay:30, logger:{error(){}},
    nativeCatalog:async (_, {onReady,onBatch,retryClasses}) => {
      seen.push(retryClasses ? [...retryClasses] : null);
      if (seen.length === 2) throw new ModelReadError('TCP_TIMEOUT','Timeout');
      onReady({modelId,contextId:'0001000200000011'});
      if (seen.length === 1) {
        onBatch([diagram]);
        return {complete:false,schemaClasses:classes,errors:[{className:classes[1],code:'TCP_TIMEOUT'}]};
      }
      if (seen.length === 3) {
        started();
        await new Promise(resolve=>{release=resolve;});
        onBatch([item]);
        return {complete:false,schemaClasses:classes,errors:[{className:classes[1],code:'TCP_TIMEOUT'}]};
      }
      return {complete:true,schemaClasses:classes,errors:[]};
    }
  });
  assert.equal((await post('/api/open',{...selection,modelId},{Origin:base})).status,200);
  await waiting;
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(seen.length,3, 'no retries overlap');
  release();
  for(let i=0;i<30 && !reader.catalogComplete;i++) await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(reader.catalogComplete,true);
  assert.deepEqual(seen,[null,[classes[1]],[classes[1]],[classes[1]]]);
  assert.deepEqual([...reader.entries.keys()],[diagram.id,item.id]);
  await new Promise(resolve=>setTimeout(resolve,60));
  assert.equal(seen.length,4);
});

test('default automatic retry starts five seconds after the partial pass', async t => {
  const modelId='00010002000000ff', classes=['_Ent2_A'];
  let firstFinished, retryStarted;
  const started = new Promise(resolve=>{retryStarted=resolve;});
  const {reader,base,post}=await setup(t,{
    nativeCatalog:async (_, {onReady,retryClasses}) => {
      onReady({modelId,contextId:'0001000200000011'});
      if (retryClasses) {
        retryStarted(performance.now());
        return {complete:true,schemaClasses:classes,errors:[]};
      }
      return {complete:false,schemaClasses:classes,errors:[{className:classes[0],code:'TCP_TIMEOUT'}]};
    }
  });
  await post('/api/open',{...selection,modelId},{Origin:base});
  await reader.job;
  firstFinished=performance.now();
  assert.ok((await started)-firstFinished >= 4900);
  await reader.job;
  assert.equal(reader.catalogComplete,true);
});

test('manual retry and closing the model cancel pending automatic retries', async t => {
  const modelId='00010002000000ff', classes=['_Ent2_A'], seen=[];
  const {reader,base,post}=await setup(t,{
    retryDelay:80,
    nativeCatalog:async (_, {onReady,retryClasses}) => {
      seen.push(retryClasses ? [...retryClasses] : null);
      onReady({modelId,contextId:'0001000200000011'});
      return {complete:false,schemaClasses:classes,errors:[{className:classes[0],code:'TCP_TIMEOUT'}]};
    }
  });
  const target={...selection,modelId}, headers={Origin:base};
  await post('/api/open',target,headers);
  await reader.job;
  await post('/api/catalog/missing',target,headers);
  await reader.job;
  assert.equal(seen.length,2);
  assert.equal((await post('/api/cache/remove',{...target,closeActive:true},headers)).status,200);
  await new Promise(resolve=>setTimeout(resolve,120));
  assert.equal(seen.length,2);
  assert.equal(reader.selection,null);
});

test('schema changes stop automatic retries and report the error', async t => {
  const modelId='00010002000000ff', classes=['_Ent2_A'];
  let calls=0;
  const {reader,base,post}=await setup(t,{
    retryDelay:25, logger:{error(){}},
    nativeCatalog:async (_, {onReady}) => {
      if (++calls>1) throw new ModelReadError('MODEL_SCHEMA_CHANGED','Typy modelu sa zmenili.');
      onReady({modelId,contextId:'0001000200000011'});
      return {complete:false,schemaClasses:classes,errors:[{className:classes[0],code:'TCP_TIMEOUT'}]};
    }
  });
  await post('/api/open',{...selection,modelId},{Origin:base});
  await new Promise(resolve=>setTimeout(resolve,120));
  assert.equal(calls,2);
  assert.equal(reader.status.phase,'error');
  assert.match(reader.status.error,/Typy modelu sa zmenili/);
});

test('startup is native-only, opens no model and exposes its actual capability', async t => {
  let calls = 0;
  const { base } = await setup(t, { directList: async () => { calls++; throw new Error('Unexpected request'); } });
  assert.equal((await fetch(base)).status, 200);
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.version, 2);
  assert.equal(health.transport, 'direct-tcp');
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.selection, null);
  assert.equal(state.modelReadingSupported, true);
  assert.equal(state.modelListingSupported, true);
  assert.equal(calls, 0);
});

test('invalid model selections return English validation errors with client-error status', async t => {
  const { reader, base, post } = await setup(t);
  for (const [input, message] of [
    [null, 'Missing model selection.'],
    [{ ...selection, model: '' }, 'Invalid parameter model.'],
  ]) {
    const response = await post('/api/open', input, { Origin: base });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, message);
    assert.equal(reader.selection, null);
  }
});

test('Reader controls require local Origin and protect an active export',async t=>{
  const exits=[], job={state:{active:true}};
  const {post,base}=await setup(t,{onExit:cmd=>exits.push(cmd),markdownExport:job});
  for(const cmd of ['stop','restart']) {
    assert.equal((await post(`/api/reader/${cmd}`,{})).status,403);
    assert.equal((await post(`/api/reader/${cmd}`,{},{Origin:base})).status,409);
  }
  job.state.active=false;
  assert.equal((await post('/api/reader/restart',{},{Origin:base})).status,202);
  assert.deepEqual(exits,['restart']);
});

test('silent or sleeping tabs survive idle timeout; only explicit last leave schedules shutdown',async t=>{
  const exits=[],job={state:{active:true}};
  const {base,post}=await setup(t,{idleMs:80,onExit:cmd=>exits.push(cmd),markdownExport:job});
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const connect=async(view=crypto.randomUUID())=>{
    const res=await fetch(`${base}/api/state?view=${view}`,{headers:{'Sec-Fetch-Site':'same-origin',Connection:'close'}});
    assert.equal(res.status,200);
    await res.json();
    return ()=>post('/api/reader/leave',{view},{Origin:base});
  };
  job.state.active=false;
  const view=crypto.randomUUID(), a=await connect(), b=await connect(view);
  await a();await wait(120);assert.deepEqual(exits,[]);
  await connect(view);
  job.state.active=true;
  await b();await wait(120);assert.deepEqual(exits,[]);
  const c=await connect();job.state.active=false;
  await wait(120);assert.deepEqual(exits,[]);
  await c();await wait(160);assert.deepEqual(exits,['stop']);
});

test('desktop releases its listener after the windows connection disappears without a leave beacon', async t => {
  const {base,server}=await setup(t,{desktop:true,desktopIdleMs:60,onExit:()=>server.close()});
  const headers={'Sec-Fetch-Site':'same-origin'};
  const session=async()=> {
    const controller=new AbortController();
    try {
      const response=await fetch(`${base}/api/reader/windows`,{headers,signal:controller.signal});
      assert.equal(response.status,200);
      return controller;
    } catch (error) { controller.abort(); throw error; }
  };
  await (await fetch(`${base}/api/state?view=${crypto.randomUUID()}`,{headers})).json();
  (await session()).abort();
  const reconnected=await session();
  try {
    await new Promise(resolve=>setTimeout(resolve,200));
    assert.equal(server.listening,true);
    const closed=once(server,'close',{signal:AbortSignal.timeout(3000)});
    reconnected.abort();
    await closed;
  } finally { reconnected.abort(); }
});

test('desktop last close releases the listener even with an unfinished browser connection', async t => {
  const {base,post,server}=await setup(t,{desktop:true,desktopIdleMs:20,onExit:()=>server.close()});
  const view=crypto.randomUUID();
  await (await fetch(`${base}/api/state?view=${view}`,{headers:{'Sec-Fetch-Site':'same-origin'}})).json();
  const socket=connect(server.address().port,'127.0.0.1');
  try {
    await once(socket,'connect');
    socket.write('GET / HTTP/1.1\r\n');
    const closed=once(server,'close',{signal:AbortSignal.timeout(3000)});
    await post('/api/reader/leave',{view,desktopClose:true},{Origin:base});
    await closed;
  } finally { socket.destroy(); }
});

test('desktop last close waits briefly for reload and cancels a confirmed export before stopping', async t => {
  const exits=[], job={state:{active:true}, cancel() { this.cancelled = true; }};
  const {base,post}=await setup(t,{desktop:true,desktopIdleMs:60,onExit:cmd=>exits.push(cmd),markdownExport:job});
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const view=crypto.randomUUID();
  const connect=()=>fetch(`${base}/api/state?view=${view}`,{headers:{'Sec-Fetch-Site':'same-origin'}});
  const leave=()=>post('/api/reader/leave',{view,desktopClose:true,confirmedExport:true},{Origin:base});
  await connect();
  await leave();
  await connect();
  await wait(100);
  assert.equal(job.cancelled,undefined);
  assert.deepEqual(exits,[]);
  await leave();
  await wait(100);
  assert.equal(job.cancelled,true);
  assert.deepEqual(exits,[]);
  job.state.active=false;
  await wait(100);
  assert.deepEqual(exits,['stop']);
});

test('desktop close does not cancel an export without confirmation or while another view remains', async t => {
  const exits=[], job={state:{active:true}, cancel() { this.cancelled = true; }};
  const {base,post}=await setup(t,{desktop:true,desktopIdleMs:40,onExit:cmd=>exits.push(cmd),markdownExport:job});
  const views=[crypto.randomUUID(),crypto.randomUUID()];
  for (const view of views) await fetch(`${base}/api/state?view=${view}`,{headers:{'Sec-Fetch-Site':'same-origin'}});
  await post('/api/reader/leave',{view:views[0],desktopClose:true,confirmedExport:true},{Origin:base});
  await new Promise(resolve=>setTimeout(resolve,60));
  assert.equal(job.cancelled,undefined);
  await post('/api/reader/leave',{view:views[1],desktopClose:true},{Origin:base});
  await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(job.cancelled,undefined);
  assert.deepEqual(exits,[]);
  job.state.active=false;
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.deepEqual(exits,['stop']);
});

test('catalog lists all matches of one required type without an 80-item cutoff', async t => {
  const { base, reader } = await setup(t);
  reader.entries.set(item.id, item);
  for (let n = 0; n < 101; n++) reader.entries.set(String(n), { ...diagram, id: String(n) });
  const result = await (await fetch(`${base}/api/search?type=${encodeURIComponent(diagram.type)}`)).json();
  assert.equal(result.total, 101);
  assert.equal(result.items.length, 101);
  assert.ok(result.items.every(entry => entry.type === diagram.type));
  const other = { ...diagram, id:'other-diagram', type:'State Diagram', name:'Other' };
  reader.entries.set(other.id, other);
  const all = await (await fetch(`${base}/api/search?kind=diagrams&type=*`)).json();
  assert.equal(all.items.length, 102);
  assert.ok(all.items.some(entry => entry.id === other.id));
  assert.ok(!all.items.some(entry => entry.id === item.id));
  for (const query of ['', '?type=', '?kind=diagrams'])
    assert.equal((await fetch(`${base}/api/search${query}`)).status, 400);
});

test('relationships search can find objects across types without selecting a dictionary type', async t => {
  const { base, reader } = await setup(t);
  const requirement = { ...item, id: 'requirement', type: 'Requirement', name: 'Actual ECU requirement' };
  reader.entries.set(requirement.id, requirement);
  const result = await (await fetch(`${base}/api/search?kind=relationships&q=actual%20ecu`)).json();
  assert.equal(result.total, 1);
  assert.deepEqual(result.items, [requirement]);
  const typed = await (await fetch(`${base}/api/search?kind=relationships&type=Class&q=actual%20ecu`)).json();
  assert.equal(typed.total, 0);
});

test('removing a local copy requires origin and explicit closure of the active model; other copies survive', async t => {
  const { base, post, cache, reader } = await setup(t);
  const other = { ...selection, model: 'Other' };
  await cache.save(snapshot);
  await cache.save({ ...snapshot, selection: other });
  await reader.openOffline(selection);
  assert.equal((await post('/api/cache/remove', selection)).status, 403);
  assert.equal((await post('/api/cache/remove', selection, { Origin: base })).status, 409);
  assert.equal((await post('/api/cache/remove', { ...selection, closeActive: true }, { Origin: base })).status, 200);
  assert.equal(reader.selection, null);
  assert.deepEqual((await cache.history()).map(h => h.selection), [other]);
});

test('only a locally chosen export destination can override the default; cancelling keeps the choice', async t => {
  const chosen = 'D:\\Výstupy modelov', calls = [], choices = [chosen, null];
  const { base, post } = await setup(t, {
    folderPicker: async () => choices.shift(),
    markdownExport: { base: 'default', state: { phase: 'idle' }, start: (_, resume, folder) => calls.push(folder) },
  });

  const origin = { Origin: base };
  assert.equal((await post('/api/export/folder', {})).status, 403);
  assert.equal((await post('/api/export/start', { folder: chosen }, origin)).status, 400);
  assert.deepEqual(await (await post('/api/export/folder', {}, origin)).json(), { folder: chosen });
  assert.deepEqual(await (await post('/api/export/folder', {}, origin)).json(), { folder: null });
  assert.equal((await post('/api/export/start', { folder: chosen }, origin)).status, 202);
  assert.equal((await post('/api/export/start', {}, origin)).status, 202);
  assert.deepEqual(calls, [chosen, 'default']);
});

test('open export folder uses the default or the picker choice even during export', async t => {
  const calls = [], chosen = 'D:\\Výstupy modelov', job = {base:'default',state:{active:false}};
  const { base, post } = await setup(t, {
    markdownExport:job, folderPicker:async()=>chosen, folderOpener:async(...args)=>calls.push(args),
  });
  const headers = {Origin:base}, route = '/api/export/open-folder';
  assert.equal((await post(route,{})).status,403);
  assert.equal((await post(route,{folder:chosen},headers)).status,400);
  assert.equal((await post(route,{},headers)).status,200);
  await post('/api/export/folder',{},headers);
  job.state.active=true;
  assert.equal((await post(route,{folder:chosen},headers)).status,200);
  assert.deepEqual(calls,[['default',true],[chosen,false]]);
});

test('Windows identity metadata is explicit about process ownership and local versus domain accounts', () => {
  const local = currentWindowsIdentity({ platform: 'win32', username: 'test-user', domain: 'TEST-PC', computer: 'test-pc' });
  assert.equal(local.qualifiedUsername, 'TEST-PC\\test-user');
  assert.equal(local.isLocalAccount, true);
  assert.equal(local.source, 'windows-process');
  assert.equal(currentWindowsIdentity({ platform: 'win32', username: 'test-user', domain: 'EXAMPLE', computer: 'TEST-PC' }).isLocalAccount, false);
  assert.equal(currentWindowsIdentity({ platform: 'win32', username: 'test-user', domain: 'EXAMPLE', computer: null }).isLocalAccount, null);
  assert.throws(() => currentWindowsIdentity({ platform: 'linux' }), error => error.status === 501);
  assert.throws(() => currentWindowsIdentity({ platform: 'win32', username: 'test-user', domain: '' }), error => error.status === 503);
});

test('identity lookup neither authenticates nor stores data or returns unrelated provider fields', async t => {
  let lookups = 0, authenticationCalls = 0;
  const { base, cache } = await setup(t, {
    identityProvider: () => {
      lookups++;
      return { ...currentWindowsIdentity({ platform: 'win32', username: 'test-user', domain: 'TEST-PC', computer: 'TEST-PC' }), password: 'synthetic-extra' };
    },
    prepareLogin: async () => { authenticationCalls++; throw new Error('Must not prepare authentication'); },
    checkLogin: async () => { authenticationCalls++; throw new Error('Must not authenticate'); },
  });
  const response = await fetch(`${base}/api/current-identity`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const identity = await response.json();
  assert.equal(identity.qualifiedUsername, 'TEST-PC\\test-user');
  assert.equal(Object.hasOwn(identity, 'password'), false);
  assert.equal(lookups, 1);
  assert.equal(authenticationCalls, 0);
  assert.deepEqual(await cache.history(), []);
});

test('normal Windows connection never calls JAAS or returns the OS principal as a credential', async t => {
  let calls = 0;
  const { base, post } = await setup(t, {
    windowsConnect: async server => {
      assert.equal(server, 'test-server');
      calls++;
      return { method: 'windows-smb', verifiedUserId: 'NETWORK\\private-principal', shareReadable: true,
        networkIdentityVerified: true, credentialsRequested: false, persistentMapping: false };
    },
    prepareLogin: async () => { throw new Error('UserIdent must not be used'); },
    checkLogin: async () => { throw new Error('UserIdent must not be used'); },
  });
  assert.equal((await post('/api/windows-connection', { server: 'test-server' })).status, 403);
  assert.equal(calls, 0);
  const response = await post('/api/windows-connection', { server: 'test-server', verifiedUserId: 'ignored-client-value' }, { Origin: base });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.method, 'windows-smb');
  assert.equal(result.credentialsRequested, false);
  assert.equal(result.modelAccessVerified, false);
  assert.ok(!JSON.stringify(result).includes('private-principal'));
  assert.equal(calls, 1);
});

test('repository discovery always uses the native client with the explicit server', async t => {
  const requests = [];
  const metadata = { transport: 'direct-tcp', repositories: [{ name: 'Native', server: 'test-server', port: 6200 }],
    elapsedMs: 12, modelReadingSupported: false };
  const { post, reader } = await setup(t, { directList: async (server, options) => {
    requests.push({ server, ...options });
    return metadata;
  } });
  for (const route of ['/api/repositories', '/api/direct-repositories']) {
    const response = await post(route, { server: 'test-server' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), metadata);
  }
  assert.deepEqual(requests, [{ server: 'test-server', port: 9700 }, { server: 'test-server', port: 9700 }]);
  assert.equal(reader.selection, null);
});

test('model enumeration requires local Origin and strips private provider metadata without opening content', async t => {
  let calls = 0;
  const { base, post, reader, cache } = await setup(t, {
    directModels: async (server, repository) => {
      assert.equal(server, selection.server);
      assert.equal(repository, selection.repository);
      calls++;
      return { complete: true, port: 6200, elapsedMs: 8, verifiedUserId: 'PRIVATE\\principal',
        models: [{ id: '0001000200000001', name: 'Example', version: '0', privateValue: 'not-for-browser' }] };
    },
    checkLogin: () => { throw new Error('UserIdent must not run'); },
  });
  assert.equal((await post('/api/models', selection)).status, 403);
  assert.equal(calls, 0);
  const response = await post('/api/models', { ...selection, verifiedUserId: 'ignored-client-principal', port: 123 }, { Origin: base });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.models, [{ id: '0001000200000001', name: 'Example', version: '0' }]);
  assert.equal(result.modelReadingSupported, true);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|principal|not-for-browser/);
  assert.equal(reader.selection, null);
  assert.deepEqual(await cache.history(), []);
});

test('model enumeration failures and incomplete results are explicit and cannot expose process output', async t => {
  const logs = [];
  let incomplete = false;
  const { base, post } = await setup(t, {
    directModels: async () => {
      if (incomplete) return { complete: false, models: [] };
      throw new Error('PRIVATE\\principal synthetic-sensitive-output');
    },
    logger: { error: value => logs.push(value) },
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await post('/api/models', selection, { Origin: base });
    assert.equal(response.status, 502);
    const text = await response.text();
    assert.doesNotMatch(text, /principal|sensitive-output/);
    incomplete = true;
  }
  assert.doesNotMatch(JSON.stringify(logs), /principal|sensitive-output/);
});

test('online model opening streams native entries, reads details lazily and keeps a distinct offline copy', async t => {
  let finish, calls = 0;
  const pending = new Promise(resolve => { finish = resolve; });
  const modelId = '0001000200000001';
  const { base, post, reader, cache } = await setup(t, {
    nativeCatalog: async (target, { onReady, onBatch, progress }) => {
      calls++;
      assert.deepEqual(target, selection);
      onReady({ modelId, contextId: '0001000300000001' });
      onBatch([diagram, item]);
      progress({ completed: 0, total: 2, current: '_Ent2_UseCaseDiagram' });
      await pending;
      return { complete: true };
    },
    nativeDetail: async (target, entry, context) => {
      assert.equal(target.modelId, modelId);
      assert.equal(entry.id, diagram.id);
      assert.equal(context, '0001000300000001');
      return { ...snapshot.details[0][1], cached: false };
    },
  });
  assert.equal((await post('/api/open', selection)).status, 403);
  assert.equal(calls, 0);
  assert.equal((await post('/api/open', selection, { Origin: base })).status, 200);
  assert.equal(reader.state().status.phase, 'loading');
  assert.equal(reader.state().count, 2);
  assert.equal(reader.state().catalogComplete, false);
  assert.equal(reader.state().offline, false);
  const response = await fetch(`${base}/api/item/${diagram.id}`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).detail.diagram.symbols.length, 1);
  finish();
  await reader.job;
  assert.equal(reader.state().catalogComplete, true);
  assert.equal(reader.state().status.phase, 'ready');
  assert.ok(await cache.load({ ...selection, modelId }));
  assert.equal(await cache.load(selection), null);
  for (const route of ['/api/fulltext', '/api/stop'])
    assert.equal((await post(route, {})).status, 404);
  assert.equal((await (await fetch(`${base}/api/state`)).json()).count, 2);
});

test('online refresh keeps the prior native copy until a complete replacement is available', async t => {
  const modelId = '0001000200000001', nativeSelection = { ...selection, modelId };
  let finish;
  const waiting = new Promise(resolve => { finish = resolve; });
  const { base, post, reader, cache } = await setup(t, {
    nativeCatalog: async (_selection, { onReady, onBatch }) => {
      onReady({ modelId, contextId: '0001000300000001' });
      onBatch([diagram]);
      await waiting;
      return { complete: true };
    },
  });

  test('old cached class diagrams are upgraded online and semantic members remain navigable', async t => {
    const modelId = '0001000200000001', nativeSelection = { ...selection, modelId };
    const classDiagram = { ...diagram, type: 'Class Diagram', nativeClass: '_Ent2_ClassDiagram' };
    const member = { ...item, id: 'cccccccccccccccccccccccccccccccc', type: 'Attribute' };
    let detailCalls = 0;
    const { base, post, reader, cache } = await setup(t, {
      nativeCatalog: async (_selection, { onReady, onBatch }) => {
        onReady({ modelId, contextId: '0001000300000001' });
        onBatch([classDiagram]);
        return { complete: true };
      },
      nativeDetail: async () => {
        detailCalls++;
        return { id: classDiagram.id, attributes: {}, relations: [], warnings: [], diagram: {
          schemaVersion: 3, symbols: [], uml: { kind: 'class', classes: [
            { attributes: [{ target: member }], operations: [] },
          ] },
        } };
      },
    });
    await cache.save({ ...snapshot, selection: nativeSelection, entries: [classDiagram] });
    await post('/api/open', nativeSelection, { Origin: base });
    await reader.job;
    const response = await fetch(`${base}/api/item/${diagram.id}`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).detail.diagram.uml.kind, 'class');
    assert.equal(detailCalls, 1);
    assert.ok(reader.entries.has(member.id));
  });
  await cache.save({ ...snapshot, selection: nativeSelection });
  assert.equal((await post('/api/open', nativeSelection, { Origin: base })).status, 200);
  assert.equal(reader.entries.size, 2);
  assert.equal(reader.state().catalogComplete, false);
  assert.match(reader.state().searchScope, /saved copy/);
  finish();
  await reader.job;
  assert.equal(reader.entries.size, 1);
  assert.equal(reader.entries.has(item.id), false);
  assert.equal(reader.state().catalogComplete, true);
});

test('keeps existing offline copies, search and stored diagrams usable without any network reader', async t => {
  const { base, post, cache } = await setup(t, { directList: async () => { throw new Error('Must not contact server'); } });
  await cache.save(snapshot);
  assert.equal((await post('/api/open', { ...selection, offline: true })).status, 200);
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.offline, true);
  assert.equal(state.count, 2);
  const results = await (await fetch(`${base}/api/search?type=${encodeURIComponent(diagram.type)}&q=pristupovych`)).json();
  assert.equal(results.total, 1);
  let response = await fetch(`${base}/api/item/${diagram.id}`);
  const detail = (await response.json()).detail;
  assert.equal(detail.cached, true);
  assert.equal(detail.diagram.symbols.length, 1);
  response = await fetch(`${base}/api/item/${item.id}`);
  assert.equal(response.status, 404);
  response = await fetch(`${base}/api/item/${diagram.id}?refresh=1`);
  assert.equal(response.status, 409);
  assert.deepEqual(await cache.load(selection), snapshot);
});

test('legacy cached application warnings and attachment labels display in English without rewriting model data', async t => {
  const { base, post, cache, reader } = await setup(t);
  const detail = {
    ...snapshot.details[0][1],
    attributes: { Description:'Popis žiadosti', Attachment:'Binárna príloha (3 B)', Popis:'Binárna príloha (42 B)' },
    warnings: [
      'Attachment: príloha nie je textový dokument; jej bajty sa nevykresľujú ako text.',
      'Popis: nepodporovaný typ x; zobrazené pôvodné bajty.',
      'Symbol: Text: príloha nie je textový dokument; jej bajty sa nevykresľujú ako text.',
      'Používateľská poznámka: príloha sa zachová.',
    ],
    diagram: { symbols:[{ id:'symbol', fields:{ Name:'Symbol', Text:'Binárna príloha (5 B)' } }] },
  };
  const copy = { ...snapshot, details:[[diagram.id, detail]] };
  await cache.save(copy);
  assert.equal((await post('/api/open', { ...selection, offline:true })).status, 200);
  const displayed = (await (await fetch(`${base}/api/item/${diagram.id}`)).json()).detail;
  assert.deepEqual(displayed.attributes, {
    Description:'Popis žiadosti', Attachment:'Binary attachment (3 B)', Popis:'Binárna príloha (42 B)',
  });
  assert.deepEqual(displayed.warnings, [
    'Attachment: the attachment is not a text document; its bytes are not rendered as text.',
    'Popis: unsupported type x; showing the original bytes.',
    'Symbol: Text: the attachment is not a text document; its bytes are not rendered as text.',
    'Používateľská poznámka: príloha sa zachová.',
  ]);
  assert.equal(displayed.diagram.symbols[0].fields.Text, 'Binary attachment (5 B)');
  assert.deepEqual(reader.details.get(diagram.id), detail);
  assert.deepEqual(await cache.load(selection), copy);
});

test('opening a native local copy reads only missing details online and persists them for later offline use', async t => {
  const target = { ...selection, modelId: '00010002000000ff' };
  const entry = { ...diagram, nativeClass: '_Ent2_UseCaseDiagram', nativeId: '0001000200000001' };
  const result = snapshot.details[0][1];
  let calls = 0, available = false;
  const { base, post, cache } = await setup(t, {
    nativeCatalog: () => assert.fail('Unexpected catalog load'),
    nativeDetail: async (selected, object, context) => {
      calls++;
      assert.deepEqual(selected, target);
      assert.deepEqual(object, entry);
      assert.equal(context, null);
      if (!available) throw Object.assign(new Error('Server nie je dostupný.'), { status: 503 });
      return result;
    },
  });
  const original = { ...snapshot, selection: target, entries: [entry, item], details: [] };
  await cache.save(original);
  const open = () => post('/api/open', { ...target, offline: true }, { Origin: base });
  const read = () => fetch(`${base}/api/item/${entry.id}`);
  assert.equal((await open()).status, 200);
  assert.equal(calls, 0);
  assert.equal((await read()).status, 503);
  assert.deepEqual(await cache.load(target), original);
  available = true;
  assert.deepEqual((await (await read()).json()).detail, result);
  available = false;
  assert.equal((await open()).status, 200);
  assert.equal((await (await read()).json()).detail.cached, true);
  assert.equal(calls, 2);
});

test('failed offline selection preserves the previously opened copy', async t => {
  const { reader, cache } = await setup(t);
  await cache.save(snapshot);
  await reader.openOffline(selection);
  await assert.rejects(reader.openOffline({ ...selection, model: 'MissingCache' }), /no local copy/);
  assert.deepEqual(reader.selection, selection);
  assert.equal(reader.entries.size, 2);
});

test('rejects invalid requests, cross-origin access, DNS rebinding and arbitrary file paths', async t => {
  const { base, post, server } = await setup(t);
  const crossOrigin = await fetch(`${base}/api/open`, { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(crossOrigin.status, 403);
  assert.equal((await post('/api/open', { ...selection, model: '../other' })).status, 400);
  assert.equal((await post('/api/repositories', { server: 'http://invalid/' })).status, 400);
  assert.equal((await fetch(`${base}/.cache/test.json`)).status, 404);
  assert.equal((await fetch(`${base}/api/search?type=Class&offset=-1`)).status, 400);
  const status = await new Promise((resolve, reject) => {
    const request = http.get({ hostname: '127.0.0.1', port: server.address().port, path: '/api/state', headers: { Host: 'evil.example' } }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', reject);
  });
  assert.equal(status, 403);
});

test('removed vendor connector sources and compiled executable cannot return unnoticed', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  for (const removed of ['Bridge.cs', 'bin/SelectBridge.exe', 'tests/BridgeCursorTests.cs', 'tests/bridge.test.mjs'])
    await assert.rejects(access(path.join(root, ...removed.split('/'))), { code: 'ENOENT' });
  const source = await readFile(path.join(root, 'server.mjs'), 'utf8');
  assert.doesNotMatch(source, /buildBridge|BridgeClient|csc\.exe|New-Object|ComObject|powershell/i);
});

test('browser code references existing controls and has no removed online/fallback UI', async () => {
  const root = fileURLToPath(new URL('../web/', import.meta.url));
  const [html, script] = await Promise.all([readFile(path.join(root, 'index.html'), 'utf8'), readFile(path.join(root, 'app.mjs'), 'utf8')]);
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  for (const match of script.matchAll(/\$\('([^']+)'\)/g))
    assert.ok(ids.has(match[1]), `Missing control: ${match[1]}`);
  assert.doesNotMatch(html, /Select COM|compatibility-note|direct-discover|reload-detail/);
  assert.match(html, /<details\b[^>]*aria-labelledby="diagnostics-heading"[^>]*\bhidden\s*>/);
  assert.doesNotMatch(script, /Select automation|\/api\/fulltext|\/api\/stop/);
  assert.match(script, /\/api\/models/);
});

test('changelog is served from the bundled file without opening a model', async t => {
  const {base,reader}=await setup(t);
  const response=await fetch(`${base}/api/changelog`);
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/application\/json/);
  const {markdown}=await response.json();
  assert.equal(markdown,await readFile(new URL('../CHANGELOG.md',import.meta.url),'utf8'));
  assert.equal(reader.selection,null);
});

test('browser entry point dependencies are served as JavaScript', async t => {
  const {base} = await setup(t);
  const script = await (await fetch(`${base}/app.mjs`)).text();
  const imports = [...script.matchAll(/from '\.\/([^']+)'/g)].map(match => match[1]);
  assert.ok(imports.length);
  for (const name of imports) {
    const response = await fetch(`${base}/${name}`);
    assert.equal(response.status, 200, name);
    assert.match(response.headers.get('content-type'), /text\/javascript/, name);
  }
});

test('credential routes require the local Origin and never expose, cache or retain submitted secrets', async t => {
  const secret = 'synthetic-only-http-secret';
  let submitted, calls = 0;
  const logs = [];
  const { base, post, cache } = await setup(t, {
    logger: { error: event => logs.push(event) },
    prepareLogin: async () => ({ encrypted: true, context: 'default', mechanism: 'UserIdent', credentialsRequired: true }),
    checkLogin: async input => {
      submitted = input;
      calls++;
      return { encrypted: true, context: 'default', mechanism: 'UserIdent', credentialsVerified: true, password: input.password };
    },
  });
  const input = { ...selection, port: 9701, username: 'test-user', password: secret };
  assert.equal((await post('/api/authentication/check', input)).status, 403);
  assert.equal(calls, 0);
  let response = await post('/api/authentication/prepare', { ...selection, port: 9701 }, { Origin: base });
  assert.equal(response.status, 200);
  response = await post('/api/authentication/check', input, { Origin: base });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.credentialsVerified, true);
  assert.equal(result.modelAccessVerified, false);
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.equal(submitted.password, '');
  assert.deepEqual(await cache.history(), []);
  assert.ok(!JSON.stringify(logs).includes(secret));
  assert.ok(!JSON.stringify(await (await fetch(`${base}/api/state`)).json()).includes(secret));
});

test('unexpected credential errors are sanitized before logging or responding', async t => {
  const secret = 'synthetic-error-value';
  const logs = [];
  let submitted;
  const { base, post } = await setup(t, {
    logger: { error: event => logs.push(event) },
    checkLogin: async input => { submitted = input; throw new Error(`unexpected ${input.password}`); },
  });
  const response = await post('/api/authentication/check', { ...selection, port: 9701, username: 'test-user', password: secret }, { Origin: base });
  assert.equal(response.status, 502);
  assert.ok(!(await response.text()).includes(secret));
  assert.ok(!JSON.stringify(logs).includes(secret));
  assert.equal(submitted.password, '');
});

test('HTTP accepts an unencrypted result only with explicit plaintext consent', async t => {
  const result = { encrypted: false, context: 'default', mechanism: 'UserIdent' };
  const { base, post } = await setup(t, {
    logger: { error() {} },
    prepareLogin: async () => ({ ...result, credentialsRequired: true }),
    checkLogin: async () => ({ ...result, credentialsVerified: true }),
  });
  const input = { ...selection, port: 9700, username: 'test-user', password: 'synthetic-only' };
  assert.equal((await post('/api/authentication/check', input, { Origin: base })).status, 502);
  const prepared = await post('/api/authentication/prepare', { ...input, allowPlaintext: true }, { Origin: base });
  assert.equal(prepared.status, 200);
  assert.equal((await prepared.json()).plaintextAcknowledged, true);
  const response = await post('/api/authentication/check', { ...input, allowPlaintext: true }, { Origin: base });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.encrypted, false);
  assert.equal(body.plaintextAcknowledged, true);
  assert.equal(body.credentialsVerified, true);
  assert.equal(body.modelAccessVerified, false);
});

test('credential checks are never retried automatically or run concurrently', async t => {
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const entered = new Promise(resolve => { started = resolve; });
  let calls = 0;
  const { base, post } = await setup(t, {
    logger: { error() {} },
    checkLogin: async () => {
      calls++;
      started();
      await gate;
      return { encrypted: true, context: 'default', mechanism: 'UserIdent', credentialsVerified: true };
    },
  });
  const input = { ...selection, port: 9701, username: 'test-user', password: 'synthetic-only' };
  const first = post('/api/authentication/check', input, { Origin: base });
  await entered;
  try { assert.equal((await post('/api/authentication/check', input, { Origin: base })).status, 409); }
  finally { release(); }
  assert.equal((await first).status, 200);
  assert.equal(calls, 1);
});
