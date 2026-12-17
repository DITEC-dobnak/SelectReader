import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { exportModel, ExportJob } from '../model-export.mjs';
import { planPages, renderPage } from '../export-markdown.mjs';
import { classDiagramData } from '../uml-data.mjs';

const selection={server:'mock', model:'Model',modelId:'m',repository:'Repo'};
const entries=['A','B'].map((name,i)=>({name,id:`d${i}`,type:'State Diagram'}));
const catalog=async(s,options)=>{
  assert.equal(options.diagramsOnly,true);
  return {complete:true,entries,modelId:s.modelId,contextId:'context'};
};
const detail=e=>({attributes:{Description:'Test'},relations:e.id==='d0'?[{item:entries[1]}]:[],
  diagram:{symbols:[{id:'one',fields:{Type:'SD::State',Name:'State'},relations:[]}]}});

test('local copy can start a server export without reopening the model',async ()=>{
  const reader={offline:true,selection};
  const job=new ExportJob('base',async target=>{
    assert.deepEqual(target,selection);
    return {count:2};
  });
  assert.throws(()=>job.start({offline:true,selection:{...selection,modelId:null}}),{status:409});
  job.start(reader);
  assert.throws(()=>job.start(reader),{status:409});
  await job.finished;
  assert.equal(job.state.phase,'complete');
  assert.equal(reader.offline,true);
});

test('job automatically resumes the same checkpoint once and remains stoppable during backoff',async ()=>{
  for(const outcome of ['success','fail','cancel']){
    const calls=[];
    const job=new ExportJob('base',async(_s,_b,{resume,progress})=>{
      calls.push(resume);
      progress({run:'base/run',current:'A',done:1,total:2});
      if(calls.length===1 || outcome==='fail')throw new Error('test failure');
      return {count:2};
    },async(ms,_value,{signal})=>{
      assert.equal(ms,10000);
      assert.equal(job.state.phase,'retry');
      assert.equal(job.state.active,true);
      if(outcome==='cancel'){job.cancel();signal.throwIfAborted();}
    });
    job.start({selection});await job.finished;
    assert.deepEqual(calls,outcome==='cancel'?[undefined]:[undefined,'base/run']);
    assert.equal(job.state.phase,{success:'complete',fail:'failed',cancel:'cancelled'}[outcome]);
  }
});

test('denied Windows access does not trigger an automatic export restart',async ()=>{
  let calls=0;
  const job=new ExportJob('base',async()=>{
    calls++;
    throw Object.assign(new Error('Denied'),{status:403});
  },async()=>{});
  job.start({selection});
  await job.finished;
  assert.equal(calls,1);
  assert.equal(job.state.phase,'failed');
  assert.equal(job.state.error,'Denied');
});

test('export clock excludes pauses, survives resume and resets for a new job',async t=>{
  t.mock.timers.enable({apis:['Date'],now:10000});
  let finish;
  const job=new ExportJob('base',async(s,b,{progress,signal})=>{
    progress({run:'base/run'});
    await new Promise((ok,fail)=>{finish=ok;signal.addEventListener('abort',()=>fail(signal.reason));});
    return {count:1};
  });
  const reader={selection};
  assert.equal(job.start(reader).startedAt,10000);
  t.mock.timers.tick(2500); job.cancel(); await job.finished;
  assert.equal(job.state.elapsedMs,2500);
  t.mock.timers.tick(10000); assert.equal(job.start(reader,true).elapsedMs,2500);
  t.mock.timers.tick(1800); finish(); await job.finished;
  assert.equal(job.state.elapsedMs,4300);
  assert.equal(job.start(reader).elapsedMs,0);finish();await job.finished;
});

test('export reuses saved diagrams and opens data sessions only for missing diagrams',async t=>{
  const base=await mkdtemp(path.join(tmpdir(),'reader-export-cache-'));
  t.after(()=>rm(base,{recursive:true}));
  const reader={selection,offline:true,details:new Map([[entries[0].id,detail(entries[0])]])};
  let sessions=0;
  const seen=[];
  const job=new ExportJob(base,(s,b,options)=>exportModel(s,b,{...options,catalog,session:async(_s,_c,fn)=>{
    sessions++;
    return fn(async e=>{seen.push(e.id);return detail(e);});
  }}));
  job.start(reader);await job.finished;
  assert.equal(job.state.phase,'complete');
  assert.deepEqual(seen,['d1']);
  const first=await readFile(path.join(job.state.path,'State Diagrams','A.md'),'utf8');
  assert.match(first,/```mermaid/);
  reader.details.set(entries[1].id,detail(entries[1]));
  sessions=0;
  job.start(reader);await job.finished;
  assert.equal(job.state.phase,'complete');
  assert.equal(sessions,0);
  assert.equal(await readFile(path.join(job.state.path,'State Diagrams','A.md'),'utf8'),first);
});

test('whole model uses fresh diagram list, publishes only on success and resumes completed reads',async t=>{
  const base=await mkdtemp(path.join(tmpdir(),'reader-export-test-'));
  t.after(()=>rm(base,{recursive:true}));
  let run;
  await assert.rejects(exportModel(selection,base,{catalog,concurrency:1,progress:p=>{if(p.run)run=p.run;},
    session:async(s,ctx,fn)=>fn(async e=>{if(e.id==='d1')throw Error('interrupted');return detail(e);})}),/interrupted/);
  assert.deepEqual(await readdir(run),['.reader-work']);
  const created=(await stat(run)).birthtime;
  const seen=[];
  const result=await exportModel(selection,base,{catalog,resume:run,session:async(s,ctx,fn)=>fn(async e=>{seen.push(e.id);return detail(e);})});
  const date=created.toLocaleDateString('sv-SE');
  assert.equal(result.path,path.join(base,`Model_Repo_${date}`));
  assert.deepEqual(await readdir(base),[path.basename(result.path)]);
  assert.deepEqual(seen,['d1']);
  const get=file=>readFile(path.join(result.path,file),'utf8');
  assert.match(await get('index.md'),/\[State Diagrams \(2\)\]\(<State Diagrams\/index.md>\)/);
  assert.match(await get('State Diagrams/B.md'),/## Referenced by\n\n- \[A\]\(<A.md>\)/);
  assert.match(await get('State Diagrams/A.md'),/```mermaid\nstateDiagram-v2/);
  assert.match(await get('Events.md'),/\| Event \| Description \| Used in \|/);
  assert.match(await get('Other classes.md'),/^# Other classes\n/);
  await assert.rejects(exportModel(selection,base,{catalog:async()=>({complete:false})}),/diagram list is incomplete/);
  const repeat=()=>exportModel(selection,base,{catalog,session:async(s,ctx,fn)=>fn(detail)});
  const copies=await Promise.all([repeat(),repeat()]);
  assert.deepEqual(copies.map(r=>r.path).sort(),[`${result.path}_2`,`${result.path}_3`]);
  assert.deepEqual((await readdir(base)).sort(),[result,...copies].map(r=>path.basename(r.path)).sort());
});

test('page names protect indexes and handle case, reserved names, separators and collisions',()=>{
  const pages=planPages(['index','INDEX','Con','a/b','a:b'].map((name,i)=>({name,type:'Class Diagram',id:String(i)})),'C:\\out');
  const names=pages.map(p=>p.file.toLowerCase());
  assert.equal(new Set(names).size,5);
  assert.ok(names.includes('class diagrams/_con.md'));
  assert.ok(names.includes('class diagrams/a_b (2).md'));
  assert.ok(!names.includes('class diagrams/index.md'));
});

test('sequence export uses English system labels and warnings while preserving model text', () => {
  const page = { id:'sequence', name:'Žiadosť', file:'Object Sequence Diagrams/Request.md', refs:new Set(), back:new Set() };
  const uml = { kind:'sequence', participants:[{id:'system', systemBoundary:true}], rows:[],
    stepCount:1, messageCount:0, unplacedCount:1, unplaced:[{kind:'note', text:'Overenie žiadosti'}] };
  const text = renderPage(page, {attributes:{Description:'Popis žiadosti'}, relations:[], diagram:{uml, symbols:[]}},
    {selection, byName:new Map()}).join('\n');
  assert.match(text, /^# Žiadosť/);
  assert.match(text, /## Description\n\nPopis žiadosti/);
  assert.match(text, /- Participants: System/);
  assert.match(text, /> Warning: 1 of 1 steps have no verified order\./);
  assert.match(text, /### Steps without verified order\n\n- Overenie žiadosti/);
  assert.match(text, /participant psystem as System/);
});

test('class page restores COM sections and sequence links target the exact overloaded operation',async t=>{
  const base=await mkdtemp(path.join(tmpdir(),'reader-class-export-'));
  t.after(()=>rm(base,{recursive:true}));
  const pages=[{name:'Types',id:'cd',type:'Class Diagram'},{name:'Calls',id:'sq',type:'Object Sequence Diagram'}];
  const ops=['one','two'].map(id=>({id,name:'Čítaj',parameters:['in code']}));
  const c={id:'foreign',name:'Číslo',namespace:'Common',home:'Local',target:{id:'c'},
    stereotype:'business',custom:['enumerator'],attributes:[{name:'Code',type:'Int',optional:true,defaultValue:'0',description:'Code.\r\n'}],operations:ops};
  const sub={...c,id:'local',name:'Item',namespace:'Local',target:{id:'s'},operations:[]};
  const symbols=[{id:'p',fields:{Type:'CD::Package'},target:{name:'Local'}},{id:'g',fields:{Type:'CD::Generalization'}}];
  const uml={kind:'class',classes:[c,sub],edges:[{id:'g',type:'generalization',symbolIds:['local','foreign']}]};
  const seq={kind:'sequence',participants:[],rows:[{kind:'message',target:{id:'two',name:'Čítaj'}}]};
  const result=await exportModel(selection,base,{catalog:async()=>({complete:true,modelId:'m',entries:pages}),
    session:async(_s,_ctx,fn)=>fn(async p=>({attributes:{},relations:[],diagram:p.id==='cd'?{symbols,uml}:{symbols:[],uml:seq}}))});
  const page=await readFile(path.join(result.path,'Class Diagrams','Types.md'),'utf8');
  assert.deepEqual([...page.matchAll(/^## (.+)$/gm)].map(m=>m[1]),['Elements','Classes','Diagram','Referenced by']);
  assert.match(page,/### Packages\n\n- Local\n\n### Generalizations\n\n- Item ▷ Common\.Číslo/);
  assert.match(page,/### Common\.Číslo\n\n- Stereotypes: «business» «enumerator»/);
  assert.match(page,/\| Code\. \|/);
  assert.match(page,/class n1\["Common\.Číslo"\] \{\n +<<business, enumerator>>\n +Code : Int = 0 #123;optional#125;/);
  assert.match(page,/n1 <\|-- n2/);
  assert.match(page,/id="op-common-cislo-citaj-2".*Čítaj\( in code \).*\[Calls\]/);
  const calls=await readFile(path.join(result.path,'Object Sequence Diagrams','Calls.md'),'utf8');
  assert.match(calls,/Types\.md#op-common-cislo-citaj-2>/);
});

test('default export reads with up to twenty concurrent sessions',async t=>{
  const base=await mkdtemp(path.join(tmpdir(),'reader-export-workers-'));
  t.after(()=>rm(base,{recursive:true}));
  const pages=Array.from({length:161},(_,i)=>({id:`d${i}`,name:`Page ${i}`,type:'State Diagram'}));
  let active=0,peak=0,sessions=0;
  const result=await exportModel(selection,base,{
    catalog:async()=>({complete:true,entries:pages,modelId:selection.modelId,contextId:'context'}),
    session:async(_s,_ctx,fn)=>{
      sessions++;
      peak=Math.max(peak,++active);
      try { await fn(async e=>detail(e)); } finally { active--; }
    }
  });
  assert.equal(peak,20);
  assert.equal(sessions,20);
  assert.equal(result.count,pages.length);
  await assert.rejects(exportModel(selection,base,{concurrency:21}),RangeError);
});

test('class export preserves SA multiplicities and aggregation ends in text and Mermaid',async ()=>{
  const classes=['KontrolaSaUOVociPlanuVykonov','Vstup','Vystup','Chyba'].map((name,i)=>({
    id:`c${i}`,name,nativeClass:'_Ent2_Class',
  }));
  const relation=(role,item)=>({role,item});
  const source=new Map(classes.map(c=>[c.id,{attributes:{},relations:[]}]));
  const symbols=classes.map(c=>({id:`s${c.id}`,target:c,fields:{Type:'CD::Class'},relations:[]}));
  const association=(name,a,b,startMultiplicity,aggregate,composite=false)=>{
    const id=`a${symbols.length}`, target={id,name,nativeClass:'_Ent2_Association'};
    const roles=[a,b].map((c,end)=>{
      const role={id:`${id}-${end}`,name:'',nativeClass:'_Ent2_Role'};
      source.set(role.id,{attributes:{AssociationEnd:String(end)},relations:[relation('_Ent2_Role_To_Class',c)]});
      return role;
    });
    source.set(id,{attributes:{StartMultiplicityUML:startMultiplicity,EndMultiplicityUML:'1',
      Aggregate:aggregate,CompositeAggregation:String(composite)},
    relations:roles.reverse().map(role=>relation('_Ent2_Association_To_Role',role))});
    symbols.push({id,target,fields:{Type:'CD::Association'},endpoints:[a,b].map(c=>({id:`s${c.id}`}))});
  };
  association('1',classes[0],classes[1],'0..1','0');
  association('2',classes[0],classes[2],'0..1','0');
  association('Aggregates',classes[2],classes[3],'*','0');
  association('Parts',classes[1],classes[3],'1..*','1',true);
  association('Related',classes[0],classes[3],'0..*','2');
  association('Aggregates',classes[1],classes[2],'*',undefined);
  const uml=await classDiagramData(symbols,async item=>source.get(item.id),assert.fail,undefined,true);
  const page=planPages([{id:'cd',name:'Kontrola',type:'Class Diagram'}],'C:\\out')[0];
  const text=renderPage(page,{attributes:{},relations:[],diagram:{symbols,uml}},
    {selection,lookup:new Map(),usage:new Map(),byName:new Map()}).join('\n');
  for(const line of [
    '- KontrolaSaUOVociPlanuVykonov 1 — 0..1 Vstup: 1 (aggregation at KontrolaSaUOVociPlanuVykonov)',
    '- KontrolaSaUOVociPlanuVykonov 1 — 0..1 Vystup: 2 (aggregation at KontrolaSaUOVociPlanuVykonov)',
    '- Vystup 1 — \\* Chyba (aggregation at Vystup)',
    '- Vstup 1 — 1..\\* Chyba: Parts (composition at Chyba)',
    '- KontrolaSaUOVociPlanuVykonov 1 — 0..\\* Chyba: Related',
    '- Vstup 1 — \\* Vystup: Aggregates',
    '    n1 "1" o-- "0..1" n2 : 1',
    '    n1 "1" o-- "0..1" n3 : 2',
    '    n3 "1" o-- "*" n4',
    '    n2 "1" --* "1..*" n4 : Parts',
    '    n1 "1" -- "0..*" n4 : Related',
    '    n2 "1" -- "*" n3 : Aggregates',
  ]) assert.ok(text.split('\n').includes(line),`Missing line: ${line}`);
  assert.doesNotMatch(text,/#42;/);
});

test('a reset reopens the session at the failed diagram; persistent resets stop after ten retries',async t=>{
  const base=await mkdtemp(path.join(tmpdir(),'reader-reconnect-'));
  t.after(()=>rm(base,{recursive:true}));
  for(const persistent of [false,true]) {
    const seen=[];
    let sessions=0;
    const work=exportModel(selection,base,{catalog,concurrency:1,waitForRetry:async()=>{},session:async(s,ctx,fn)=>{
      sessions++;
      await fn(async e=>{
        seen.push(e.id);
        if(e.id==='d1' && (persistent || sessions===1))throw Object.assign(Error('reset'),{code:'ECONNRESET'});
        return detail(e);
      });
    }});
    if(persistent)await assert.rejects(work,{code:'ECONNRESET'});else assert.equal((await work).count,2);
    assert.equal(sessions,persistent?11:2);
    assert.deepEqual(seen,['d0',...Array(sessions).fill('d1')]);
  }
});
