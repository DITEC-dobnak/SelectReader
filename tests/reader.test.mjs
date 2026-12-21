import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Cache, identity, normalize, search, validateId, validateSelection } from '../reader.mjs';
import { Diagram, geometry, numbers } from '../web/diagram.mjs';
import { runInNewContext } from 'node:vm';

test('Ctrl+Tab cycles visible tabs in the focused pane and Shift reverses across the first tab', async () => {
  const source = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  let keydown, selected = 'last', dialog = null;
  const document = {addEventListener:(_,fn)=>{keydown=fn;},querySelector:()=>dialog};
  const pane = (focused,ids) => ({
    contains:()=>focused, matches:()=>!focused, querySelector:()=>({getClientRects:()=>[{}]}),
    querySelectorAll:()=>ids.map(id=>({getAttribute:()=>String(id===selected),click:()=>{selected=id;}})),
  });
  const paneControllers = new Map([[pane(false,['other'])],[pane(true,['pinned','second','last'])]]);
  runInNewContext(source.slice(source.lastIndexOf("document.addEventListener('keydown', event => {"),source.lastIndexOf('\npoll();')),
    {document,paneControllers,closeContextMenu(){}});
  const press = shiftKey => keydown({key:'Tab',ctrlKey:true,shiftKey,preventDefault(){}});
  press(false);
  assert.equal(selected,'pinned');
  press(true);
  assert.equal(selected,'last');
  press(true);
  assert.equal(selected,'second');
  dialog = {};
  keydown({key:'Tab',ctrlKey:true,preventDefault:assert.fail});
  assert.equal(selected,'second');
});

test('window title follows model changes after the native window is registered', async () => {
  const source = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const doc = {title:'Select Reader [registration]'}, state = {};
  const render = runInNewContext(source.slice(source.indexOf('function localCopyName('),source.indexOf('function recentModels(')) +
    source.slice(source.indexOf('function renderState()'),
    source.indexOf('  const indexing =',source.indexOf('function renderState()'))) + '}\nrenderState;',
    {state,document:doc,desktopPage:true});
  state.selection = {repository:'First',model:'One'};
  render();
  assert.equal(doc.title,'Select Reader [registration]');
  state.windowRegistered = true;
  render();
  assert.equal(doc.title,'First / One');
  state.selection = {repository:'Second',model:'Two'};
  render();
  assert.equal(doc.title,'Second / Two');
  state.selection.localName = 'Before review';
  render();
  assert.equal(doc.title,'Before review');
  state.selection = null;
  render();
  assert.equal(doc.title,'Select Reader');
});

test('model history shows repository/model and only dates the local copy, to the minute', async () => {
  const source = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const button = runInNewContext(
    source.slice(source.indexOf('function formatTime('),source.indexOf('function favoriteKey(')) +
    source.slice(source.indexOf('function localCopyName('),source.indexOf('function recentModels(')) +
    source.slice(source.indexOf('function modelHistoryButton('),source.indexOf('async function refreshHistory(')) +
    '\nmodelHistoryButton;', {document:{createElement:tag=>({tag,append(...children){this.children=children;}})}});
  const selection = {repository:'Repo',model:'Model',server:'host'};
  assert.equal(button({...selection,localName:'Before review'}).children[0].textContent,'Before review');
  const [,metadata,notice] = button(selection,'2026-12-02T18:42:59',true).children;
  assert.equal(metadata.textContent,'host · 2.12.2026, 18:42');
  assert.equal(notice.tag,'small');
  assert.equal(notice.textContent,'Incomplete copy. Missing diagrams will be downloaded after opening.');
  for (const [timestamp,description] of [[undefined,'host'],['2026-12-02T18:42:59','host · 2.12.2026, 18:42']]) {
    const [title,subtitle] = button(selection,timestamp).children;
    assert.equal(title.tag,'strong');
    assert.equal(title.textContent,'Repo / Model');
    assert.equal(subtitle.tag,'small');
    assert.equal(subtitle.textContent,description);
  }
});

test('compare picker starts with blank selections and requires two different copies', async () => {
  const source = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const left = {value:''}, right = {value:''}, run = {disabled:false};
  const context = {
    Option: class {
      constructor(text, value, defaultSelected, selected) {
        Object.assign(this, {text, value, defaultSelected, selected});
      }
    },
    compareCopies: [{}, {}], compareLeft:left, compareRight:right, $:() => run,
  };
  const picker = runInNewContext(
    source.slice(source.indexOf('function comparePlaceholder()'),source.indexOf('compareLeft.onchange=')) +
    '\n({comparePlaceholder, updateCompareSelection});',
    context,
  );
  const placeholder = picker.comparePlaceholder();
  assert.equal(placeholder.value,'');
  assert.equal(placeholder.selected,true);
  assert.equal(placeholder.disabled,true);
  picker.updateCompareSelection();
  assert.equal(run.disabled,true);
  left.value = '0';
  right.value = '1';
  picker.updateCompareSelection();
  assert.equal(run.disabled,false);
  right.value = '0';
  picker.updateCompareSelection();
  assert.equal(run.disabled,true);
});

test('download guidance remains visible after indexing until diagrams and references are saved', async () => {
  const source = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const render = source.slice(source.indexOf('  const indexing =', source.indexOf('function renderState()')), source.indexOf("  $('diagram-downloads').hidden"));
  const elements = {}, $ = id => elements[id] ??= {};
  const state = { offline: false, catalogComplete: false };
  const context = { $, setText: (id,text) => $(id).textContent = text, state, selection: {copyId:'copy'}, status:{phase:'loading'} };
  const update = () => runInNewContext(`{${render}}`,context);
  update();
  assert.equal($('download-guidance').hidden,false);
  assert.equal($('download-guidance').textContent,'Please wait for the catalog to load. The data is not yet complete.');
  context.status.phase = 'ready';
  Object.assign(state,{catalogComplete:true,diagramDownloads:{saved:97,total:1145,failed:[]}});
  for (const offline of [false,true]) {
    state.offline = offline;
    update();
    assert.equal($('download-guidance').hidden,false);
    assert.match($('download-guidance').textContent,/You can keep working/);
  }
  const guidance = $('download-guidance').textContent;
  state.diagramDownloads.saved = 1145;
  state.diagramDownloads.references = {saved:1,total:2,failed:['retrying']};
  update();
  assert.equal($('download-guidance').hidden,false);
  assert.equal($('download-guidance').textContent,guidance);
  state.diagramDownloads.references.stopped=true;
  update();
  assert.match($('download-guidance').textContent,/Reopen the model/);
  Object.assign(state.diagramDownloads.references,{saved:2,failed:[],stopped:false});
  update();
  assert.equal($('download-guidance').hidden,true);
});

test('model bar puts the completed catalog between the timestamp and diagram progress, without an object count', async () => {
  const source = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const snapshot = source.slice(source.indexOf("  setText('snapshot', selection"),source.indexOf('  if (status.error &&'));
  const progress = source.slice(source.indexOf("  $('diagram-downloads').hidden"),source.indexOf("  $('retry-index').hidden"));
  const elements = {}, $ = id => elements[id] ??= {};
  runInNewContext(snapshot + progress, {
    $, setText:(id,text) => $(id).textContent=text, selection:{}, complete:false, formatTime:()=>'3.12.2026, 11:20',
    state:{offline:true,catalogComplete:true,updatedAt:'2026-12-03T11:20:00',count:151508}, downloads:{saved:320,total:1145,failed:[]},
  });
  assert.equal($('snapshot').textContent,'Local copy · saved 3.12.2026, 11:20 · Complete catalog');
  assert.equal($('diagram-downloads').textContent,'Diagrams saved: 320 / 1145');
});

test('opening the model picker shows only the spinner until local history is ready', async () => {
  const source = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const dialog = () => ({ open: false, showModal() { this.open = true; }, close() { this.open = false; } });
  const picker = dialog(), overlay = dialog();
  const elements = { picker, 'picker-busy':overlay, 'picker-error':{}, history:{replaceChildren(){}}, 'history-section':{} };
  let finish, requests = 0;
  const open = runInNewContext(source.slice(source.indexOf('async function showPicker('),source.indexOf('function openPickerModel(')) + '\nshowPicker;',
    { $: id => elements[id], setText(){}, discoverRepositories(){}, refreshHistory() {
      requests++;
      return new Promise(resolve => { finish = resolve; });
    } });
  const pending = open();
  await open();
  assert.equal(requests,1);
  assert.equal(overlay.open,true);
  assert.equal(picker.open,false);
  finish();
  await pending;
  assert.equal(overlay.open,false);
  assert.equal(picker.open,true);
  picker.close();
  const dismissed = open();
  overlay.close();
  await open();
  assert.equal(requests,2);
  finish();
  await dismissed;
  assert.equal(picker.open,false);
});

test('model picker blocks repeat actions while busy and releases the overlay after success or failure', async () => {
  const source = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const overlay = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  const busy = runInNewContext(source.slice(source.indexOf('async function withPickerBusy('), source.indexOf('function openPickerModel(')) + '\nwithPickerBusy;',
    { $: () => overlay, setText() {} });
  let finish;
  const pending = busy('Opening', () => new Promise(resolve => { finish = resolve; }));
  assert.equal(overlay.open, true);
  await busy('Opening again', () => assert.fail('Duplicate action'));
  finish();
  await pending;
  assert.equal(overlay.open, false);
  await assert.rejects(busy('Renaming', async () => { throw new Error('Rename failed'); }), /Rename failed/);
  assert.equal(overlay.open, false);
});

test('Print opens a light copy at full diagram bounds without changing the zoomed dark view', async () => {
  const source = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const live = {viewBox:'50 60 100 80'}, copy = {setAttribute(key,value){this[key]=value;},querySelectorAll:()=>[]};
  const doc = {documentElement:{dataset:{}}, body:{append(svg){assert.equal(svg,copy);}},
    importNode(svg,deep){assert.equal(svg,live);assert.equal(deep,true);return copy;},
    createElement:()=>({}),head:{append(link){link.onload();}}};
  const screen = {title:'Reader',documentElement:{dataset:{theme:'dark'}}};
  let printed = false;
  const preview = {document:doc,addEventListener(){},print(){
    assert.equal(doc.documentElement.dataset.theme,'light');
    assert.equal(copy.viewBox,'0 0 800 600');
    assert.equal(copy.preserveAspectRatio,'xMidYMin meet');
    printed = true;
  },close(){}};
  const print = runInNewContext(source.slice(source.indexOf('async function printDiagram('),
    source.indexOf('function bindElementMenu('))+'\nprintDiagram;',
    {document:screen,window:{open:()=>preview},location:{href:'http://localhost/'},URL});
  await print({svg:live,initial:[0,0,800,600],container:{closest:()=>null}});
  assert.ok(printed);
  assert.equal(live.viewBox,'50 60 100 80');
  assert.equal(screen.documentElement.dataset.theme,'dark');
});

test('update notice downloads the advertised setup and opens its exact release without cancelling the download', async () => {
  const [source, html] = await Promise.all([
    readFile(new URL('../web/app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../web/index.html', import.meta.url), 'utf8'),
  ]);
  const handlers = new Map(), opened = [], requests = [];
  const controls = new Map(['app-version', 'release-version', 'release-download', 'release-notice'].map(id => [id, {
    dataset:{}, setAttribute(){}, addEventListener:(name, handler)=>handlers.set(name, handler),
  }]));
  let available = '1.6.0';
  const refresh = runInNewContext(
    source.slice(source.indexOf('async function refreshReleaseNotice('), source.indexOf("$('check-updates').addEventListener(")) +
    '\nrefreshReleaseNotice;',
    {$:id=>controls.get(id), desktopPage:null, handle:action=>action, window:{open:(...args)=>opened.push(args)}, api:async (...args)=>{
      requests.push(args);
      return {current:'1.5.0', available};
    }},
  );
  const link = /<a\b[^>]*\bid="release-download"[^>]*>/.exec(html)?.[0];
  assert.ok(link);
  assert.doesNotMatch(link, /\btarget=/);
  for (const version of ['1.6.0', '1.7.0']) {
    available = version;
    assert.equal(await refresh(), version);
    assert.equal(controls.get('release-notice').hidden, false);
    assert.equal(controls.get('release-version').textContent, version);
    assert.equal(controls.get('release-download').href,
      `https://github.com/DITEC-dobnak/SelectReader/releases/download/v${version}/SelectReader-Setup-${version}-win-x64.exe`);
    let prevented = false;
    handlers.get('click')({preventDefault(){prevented=true;}});
    assert.equal(prevented, false);
    assert.deepEqual(opened.at(-1), [
      `https://github.com/DITEC-dobnak/SelectReader/releases/tag/v${version}`, '_blank', 'noopener,noreferrer',
    ]);
  }
  available = null;
  assert.equal(await refresh(true), null);
  assert.equal(controls.get('release-notice').hidden, true);
  assert.equal(requests.at(-1)[0], '/api/update');
  assert.equal(Object.keys(requests.at(-1)[1]).length, 0);
});

test('diagram warnings stay in each inspector when element details change and clear on the next diagram', async () => {
  const source = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const createElement = tag => ({
    tag, children: [], hidden: false, textContent: '',
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
  });
  const stages = [{}, {}], inspectors = new Map(stages.map(stage => [stage, {
    warnings: createElement('div'), panel: createElement('div'),
  }]));
  const state = {offline:false}, inspected = [];
  const restore = runInNewContext(
    source.slice(source.indexOf('function renderDetailWarnings('), source.indexOf('async function loadLinks(')) +
    '\nrestoreDiagramInspector;',
    {document:{createElement}, state, inspectors, diagramLinks(){},
      inspectDiagramElement: (...args) => inspected.push(args)},
  );
  const result = warnings => ({
    entry:{id:'diagram',type:'Class Diagram'},
    detail:{diagram:{uml:{}},warnings},
  });
  restore({}, result(['First warning', 'Second warning']), stages[0]);
  restore({}, result(['Other diagram warning']), stages[1]);
  const first = inspectors.get(stages[0]), second = inspectors.get(stages[1]);
  assert.equal(first.warnings.children[0].children[0].textContent, 'Warnings and limitations (2)');
  assert.equal(second.warnings.children[0].children[1].textContent, 'Other diagram warning');
  assert.equal(inspected.length, 2);
  first.panel.replaceChildren(createElement('section'));
  assert.equal(first.warnings.children[0].children[2].textContent, 'Second warning');
  restore({}, result([]), stages[0]);
  assert.equal(first.warnings.hidden, true);
  assert.equal(first.warnings.children.length, 0);
  assert.equal(second.warnings.hidden, false);

  state.offline = true;
  const offline = result(['File: the attachment is not a text document; its bytes are not rendered as text.']);
  offline.detail.diagram = {};
  offline.detail.textOnly = true;
  restore({}, offline, stages[0]);
  assert.equal(first.warnings.children[0].children[0].textContent, 'Warnings and limitations (2)');
  assert.match(first.warnings.children[0].children[1].textContent, /only contains text properties/);
  assert.match(first.warnings.children[0].children[2].textContent, /does not yet include UML semantics/);
});

const diagramTypes = [{uml:{kind:'class'}},{uml:{kind:'sequence'}},
  {symbols:[{nativeClass:'_Ent2_BPMNTask'}]},{symbols:[{nativeClass:'_Ent2_UCDUseCase'}]},
  {symbols:[{nativeClass:'_Ent2_SDState'}]},{symbols:[{nativeClass:'_Ent2_Form'},{nativeClass:'_Ent2_UserControl'}]},{symbols:[]}];

function interactiveDiagram(t, onOpen) {
  const handlers = new Map(), containerHandlers = new Map(), selection = {isCollapsed:true,removeAllRanges(){}};
  const rect = {left:0,top:0,width:400,height:200};
  const svg = {setAttribute(){},addEventListener:(name,handler)=>handlers.set(name,handler),
    getBoundingClientRect:()=>rect,clientHeight:200,contains:()=>true};
  globalThis.document = {createElementNS:()=>svg,getSelection:()=>selection};
  globalThis.ResizeObserver = class {observe(){}};
  t.after(()=>{delete globalThis.document;delete globalThis.ResizeObserver;});
  const view = new Diagram({closest:()=>null,replaceChildren(){},addEventListener:(name,handler)=>containerHandlers.set(name,handler),
    focus(){},getClientRects:()=>[rect]},null,onOpen);
  view.initial = [0,0,2000,2000];
  view.update = ()=>{};
  return {view,handlers,containerHandlers,selection};
}

test('connection lines and captions highlight together, switch cleanly, and clear on background or Escape', t => {
  const {view,handlers,containerHandlers,selection} = interactiveDiagram(t);
  const element = (id,text=false)=>{
    const classes = new Set();
    const node = {classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name)},
      getAttribute:name=>name==='data-connection' ? id : null,
      closest:selector=>selector.split(',').includes('[data-connection]') || selector==='text' && text ? node : null};
    return node;
  };
  const line = element('first'), arrow = element('first'), caption = element('first',true), hit = element('first');
  const second = element('second'), secondCaption = element('second',true), otherPane = element('first');
  const elements = [line,arrow,caption,hit,second,secondCaption];
  view.svg.querySelectorAll = ()=>elements;
  handlers.get('click')({button:0,target:hit,detail:1});
  assert.ok([line,arrow,caption,hit].every(n=>n.classList.contains('traced')));
  assert.equal(second.classList.contains('traced'),false);
  assert.equal(otherPane.classList.contains('traced'),false);
  handlers.get('click')({button:0,target:secondCaption,detail:1});
  assert.ok([second,secondCaption].every(n=>n.classList.contains('traced')));
  assert.ok([line,arrow,caption,hit].every(n=>!n.classList.contains('traced')));
  selection.isCollapsed = false;
  handlers.get('click')({button:0,target:caption,detail:1});
  assert.equal(second.classList.contains('traced'),true);
  selection.isCollapsed = true;
  let prevented = false;
  handlers.get('keydown')({key:'Enter',target:line,preventDefault:()=>{prevented=true;}});
  assert.equal(prevented,true);
  assert.equal(caption.classList.contains('traced'),true);
  handlers.get('click')({button:0,target:{closest:()=>null}});
  assert.ok(elements.every(n=>!n.classList.contains('traced')));
  handlers.get('keydown')({key:' ',target:line,preventDefault(){}});
  containerHandlers.get('keydown')({key:'Escape'});
  assert.ok(elements.every(n=>!n.classList.contains('traced')));
  const classAssociation = element(null);
  view.traceAssociation(classAssociation);
  assert.equal(classAssociation.classList.contains('traced'),true);
  view.traceAssociation(line);
  assert.equal(classAssociation.classList.contains('traced'),false);
});

test('diagram wheels pan over elements in every type and only Ctrl zooms', t => {
  const {view,handlers} = interactiveDiagram(t);
  const wheel = handlers.get('wheel');
  for (const data of diagramTypes) {
    view.data = data;
    for (const [changes,dx,dy] of [
      [{},0,40],
      [{deltaX:7,deltaY:11},14,22],
      [{shiftKey:true},40,0],
      [{shiftKey:true,deltaX:5,deltaY:10},10,20],
      [{deltaMode:1,deltaY:2},0,64],
      [{deltaMode:2,deltaY:1},0,400],
    ]) {
      view.box = [100,200,800,400];
      let prevented = false;
      wheel({deltaX:0,deltaY:20,deltaMode:0,ctrlKey:false,
        target:{closest:()=>true},preventDefault:()=>{prevented=true;},...changes});
      assert.deepEqual(view.box,[100+dx,200+dy,800,400]);
      assert.equal(prevented,true);
    }
    for (const deltaY of [100,-100]) {
      view.box = [100,200,800,400];
      wheel({deltaX:0,deltaY,deltaMode:0,ctrlKey:true,clientX:200,clientY:100,preventDefault(){}});
      const factor = 1.08**Math.sign(deltaY);
      assert.deepEqual(view.box,[100+800*(1-factor)*.5,200+400*(1-factor)*.5,800*factor,400*factor]);
    }
  }
});

test('diagram text double-clicks select without opening details in every type', t => {
  const opened = [], timers = new Map();
  let nextTimer = 0;
  t.mock.method(globalThis,'setTimeout',(callback)=>{timers.set(++nextTimer,callback);return nextTimer;});
  t.mock.method(globalThis,'clearTimeout',id=>timers.delete(id));
  const {view,handlers,selection} = interactiveDiagram(t,(...args)=>opened.push(args));
  const target = {dataset:{target:'element'},closest:selector=>selector==='text' || selector==='[data-target]' ? target : null};
  const press = {isPrimary:true,button:0,target};
  const click = {button:0,target,detail:1};
  for (const data of diagramTypes) {
    view.data = data;
    view.box = [0,0,800,400];
    opened.length = 0;
    handlers.get('pointerdown')(press);
    handlers.get('click')(click);
    assert.equal(timers.size,1);
    assert.deepEqual(opened,[]);
    handlers.get('pointerdown')(press);
    handlers.get('click')({...click,detail:2});
    assert.equal(timers.size,0);
    assert.deepEqual(opened,[]);
    handlers.get('pointerdown')(press);
    handlers.get('click')(click);
    timers.get(nextTimer)();
    timers.clear();
    assert.deepEqual(opened,[['element',undefined]]);
    selection.isCollapsed = false;
    handlers.get('click')(click);
    assert.equal(timers.size,0);
    selection.isCollapsed = true;
    handlers.get('click')({...click,detail:0});
    assert.equal(opened.length,2);
  }
});

test('SQD double-click keeps native word selection and triple-click selects the whole step for copying', t => {
  const {view,handlers,containerHandlers,selection} = interactiveDiagram(t);
  selection.isCollapsed = false;
  selection.removeAllRanges = () => { selection.isCollapsed = true; };
  const lines = ['First','line','Second line'].map(textContent => ({
    textContent, getBBox:()=>({}), hasAttribute:()=>false, before(){}, classList:{add(){},remove(){}},
    closest(selector){return selector === 'text' ? this : selector === '.uml-sequence-note' ? step : null;}
  }));
  const step = {dataset:{copyText:'First line\nSecond line'},
    querySelectorAll:selector=>selector === 'text:not(.sequence-step-number)' ? lines : []};
  const click = handlers.get('click');
  click({button:0,target:lines[1],detail:2,preventDefault:assert.fail});
  assert.equal(selection.isCollapsed,false);
  assert.deepEqual(view.selectedLabels,[]);
  click({button:0,target:lines[1],detail:3,preventDefault(){}});
  assert.deepEqual(view.selectedLabels,lines);
  let copied;
  containerHandlers.get('copy')({clipboardData:{setData:(_,text)=>{copied=text;}},preventDefault(){}});
  assert.equal(copied,'First line\nSecond line');
});

test('background drag pans by default, Shift selects rows, and text keeps native selection', t => {
  const handlers = new Map(), rect = {left:0,top:0,right:100,bottom:100,width:100,height:100};
  const svg = { setAttribute(){}, classList:{toggle(){},add(){},remove(){}}, closest:()=>null,
    setPointerCapture(){}, getBoundingClientRect:()=>rect, querySelectorAll:()=>[],
    addEventListener:(name,handler)=>handlers.set(name,handler) };
  const frame = {style:{},remove(){}};
  const doc = {createElementNS:()=>svg,createElement:()=>frame,getSelection:()=>({removeAllRanges(){}})};
  globalThis.document = doc;
  globalThis.ResizeObserver = class {observe(){}};
  t.after(()=>{delete globalThis.document; delete globalThis.ResizeObserver;});
  const frames = [];
  const view = new Diagram({closest:()=>null,replaceChildren(){},addEventListener(){},focus(){},append:f=>frames.push(f)});
  view.update=()=>{};
  const press = {pointerId:1,isPrimary:true,button:0,clientX:10,clientY:10,target:svg,preventDefault(){}};
  const move = {...press,clientX:30,clientY:20};
  for (const data of diagramTypes) {
    view.data = data;
    view.box=[40,40,100,100];
    frames.length = 0;
    handlers.get('pointerdown')(press);
    handlers.get('pointermove')({...move,shiftKey:true});
    handlers.get('pointerup')(move);
    assert.deepEqual(view.box,[20,30,100,100]);
    handlers.get('pointerdown')({...press,shiftKey:true});
    handlers.get('pointermove')(move);
    handlers.get('pointerup')(move);
    assert.deepEqual(frames,[frame]);
    assert.deepEqual(view.box,[20,30,100,100]);
    handlers.get('pointerdown')({...press,target:{closest:()=>true},preventDefault:assert.fail});
    handlers.get('pointermove')(move);
    assert.deepEqual(view.box,[20,30,100,100]);
  }
});

test('focused canvas handles keyboard zoom in both linked comparison panes', t => {
  const {view,containerHandlers}=interactiveDiagram(t);
  const other={svg:{setAttribute(){}}};
  view.linkedView=other;
  view.box=[0,0,800,400];
  view.update=Diagram.prototype.update;
  let prevented=0;
  for(const [key,code,width] of [['+','Equal',640],['-','Minus',800],['Add','NumpadAdd',640],['Subtract','NumpadSubtract',800]]) {
    containerHandlers.get('keydown')({key,code,ctrlKey:true,preventDefault(){prevented++;}});
    assert.equal(view.box[2],width);
    assert.deepEqual(other.box,view.box);
  }
  assert.equal(prevented,4);
});

test('diagram arrows pan in screen pixels and Shift accelerates without stealing modified shortcuts', t => {
  const handlers=new Map();
  const svg={setAttribute(){},addEventListener(){},getBoundingClientRect:()=>({width:400,height:200})};
  globalThis.document={createElementNS:()=>svg};
  globalThis.ResizeObserver=class {observe(){}};
  t.after(()=>{delete globalThis.document;delete globalThis.ResizeObserver;});
  const view=new Diagram({closest:()=>null,replaceChildren(){},
    addEventListener:(name,handler)=>handlers.set(name,handler)});
  view.box=[100,200,800,400];
  view.update=()=>{};
  let prevented=0;
  const keydown=handlers.get('keydown');
  keydown({key:'ArrowRight',preventDefault:()=>{prevented++;}});
  keydown({key:'ArrowDown',preventDefault:()=>{prevented++;}});
  assert.deepEqual(view.box,[164,264,800,400]);
  keydown({key:'ArrowLeft',shiftKey:true,preventDefault:()=>{prevented++;}});
  assert.deepEqual(view.box,[-28,264,800,400]);
  for (const modifier of ['ctrlKey','metaKey','altKey'])
    keydown({key:'ArrowDown',[modifier]:true,preventDefault:assert.fail});
  assert.deepEqual(view.box,[-28,264,800,400]);
  assert.equal(prevented,3);
});

test('diagram scrolling respects visible document bounds with extra panning room for CLD', () => {
  for (const kind of ['sequence', 'class']) {
    const diagram = { data: { uml: { kind } }, initial: [0, 0, 960, 2000],
      svg: { getBoundingClientRect: () => ({ width: 800, height: 500 }), setAttribute() {} } };
    for (const [box, expected, classExpected] of [
      [[-200, -900, 400, 200], [0, 0], [-200, -125]],
      [[2000, 3000, 400, 200], [560, 1750], [760, 1875]],
      [[50, 80, 400, 200], [50, 80], [50, 80]],
      [[200, 300, 2400, 2000], [0, 0], [0, 300]],
    ]) {
      diagram.box = box;
      Diagram.prototype.update.call(diagram);
      assert.deepEqual(diagram.box.slice(0, 2), kind === 'class' ? classExpected : expected);
    }
    diagram.svg.getBoundingClientRect = () => ({left:300,width:800,height:500});
    for (const [dividerWidth, dividerLeft, expectedX, classExpectedX] of [[6,900,660,810],[6,740,740,850],[0,0,560,760]]) {
      diagram.inspectorDivider = {getBoundingClientRect:()=>({width:dividerWidth,left:dividerLeft})};
      diagram.box = [2000,3000,400,200];
      Diagram.prototype.update.call(diagram);
      assert.deepEqual(diagram.box,kind === 'class' ? [classExpectedX,1875,400,200] : [expectedX,1750,400,200]);
    }
  }
});

const selection = { server: 'server', repository: 'repository', model: 'model' };
const first = { id: 'a', name: 'Prihlásenie používateľa', path: 'Portál/Prihlásenie', type: 'Use Case Diagram' };
const second = { id: 'b', name: 'Žiadosť', path: 'Portál/Žiadosť', type: 'Class' };

test('search ignores case/accents and matches all words across names, paths and loaded text', () => {
  const entries = new Map([[first.id, first], [second.id, second]]);
  const details = new Map([['b', { attributes: { Popis: 'Odoslanie potvrdeného formulára' } }]]);
  assert.equal(normalize('PRIHLÁSENIE'), 'prihlasenie');
  assert.deepEqual(search(entries, details, { query: 'PRIHLASENIE pouzivatela' }).items, [first]);
  assert.deepEqual(search(entries, details, { query: 'potvrdeneho formulara' }).items, [second]);
  assert.equal(search(entries, details, { query: 'portal' }).total, 2);
  assert.equal(search(entries, details, { kind: 'dictionary', type: 'Class' }).total, 1);
  assert.equal(search(entries, details, { query: 'neexistuje' }).total, 0);
  assert.equal(search(entries, details, { offset: 1, limit: 1 }).items.length, 1);
});

test('a compact query finds adjacent words in a diagram name without joining separate fields', () => {
  const diagram = { id: 'd', name: 'Pr2 Portál WS Rozhodnutie Export rozhodnutí', type: 'Class Diagram' };
  const other = { ...diagram, id: 'e', name: 'Export', path: 'Rozhodnutí' };
  const entries = new Map([[diagram.id, diagram], [other.id, other]]);
  assert.deepEqual(search(entries, new Map(), { kind: 'diagrams', query: 'exportrozhodnuti' }).items, [diagram]);
  const item={id:'i',name:'Poradie prihlášok',type:'Class'};
  entries.set(item.id,item);
  assert.deepEqual(search(entries,new Map(),{kind:'dictionary',query:'PORADIEPRIHLASOK'}).items,[item]);
});

test('diagram filtering matches names, not the shared model path or loaded properties', () => {
  const matching={id:'matching',name:'Číselníky Prihlášky',type:'Class Diagram',path:'Prihlášky/Class Diagram/Číselníky Prihlášky'};
  const unrelated={id:'unrelated',name:'Rozhodnutie',type:'Class Diagram',path:'Prihlášky/Class Diagram/Rozhodnutie'};
  const entries=new Map([matching,unrelated].map(entry=>[entry.id,entry]));
  const details=new Map([[unrelated.id,{attributes:{Description:'Prihlášky'}}]]);
  assert.deepEqual(search(entries,details,{kind:'diagrams',query:'PRIHLASKY'}).items,[matching]);
  assert.deepEqual(search(entries,details,{kind:'diagrams',query:'ciselnikyprihlasky'}).items,[matching]);
  assert.equal(search(entries,details,{query:'prihlasky'}).total,2);
});

test('diagram search counts each diagram once and refreshes content matches when a saved detail changes', () => {
  const entry = {id:'d',type:'Class Diagram',name:'Žiadosť'};
  const entries = new Map([['d',entry]]);
  const detail = text=>({diagram:{uml:{kind:'class',classes:[],edges:[],notes:[{text}]}}});
  const details = new Map([['d',detail('Žiadosť / žiadosť')]]);
  const find = query=>search(entries,details,{kind:'diagrams',query});
  assert.deepEqual(find('ziadost'),{total:1,items:[entry],content:{d:{byName:true,count:2,snippet:'Žiadosť / žiadosť'}}});
  details.set('d',detail('Overenie platby'));
  assert.deepEqual(find('ziadost').content,{});
  assert.equal(find('overenieplatby').content.d.byName,false);
  assert.deepEqual(find(''),{total:1,items:[entry]});
});

test('selection identity isolates server, repository and model and prevents invalid inputs', () => {
  assert.equal(identity(selection), identity({ ...selection, server: 'SERVER' }));
  assert.notEqual(identity(selection), identity({ ...selection, repository: 'other' }));
  assert.deepEqual(validateSelection(selection), selection);
  assert.throws(() => validateSelection({ ...selection, server: '../../test' }));
  assert.throws(() => validateSelection({ ...selection, model: '' }));
  assert.equal(validateId('a123-b456'), 'a123-b456');
  assert.throws(() => validateId('../secret'));
});

test('cache persists complete and partial copies atomically and reports corruption', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'select-reader-test-'));
  try {
    const cache = new Cache(directory);
    assert.equal(await cache.load(selection), null);
    assert.deepEqual(await cache.history(), []);
    const data = { version: 1, selection, entries: [first], details: [], complete: false, updatedAt: new Date().toISOString() };
    await Promise.all([cache.save(data), cache.save({ ...data, complete: true, entries: [first, second] })]);
    assert.equal((await cache.load(selection)).entries.length, 2);
    assert.deepEqual((await cache.history()).map(copy => copy.selection), [selection]);
    const savedDiagram = [first.id, { diagram: { symbols: [] } }];
    await cache.save({ ...data, details: [savedDiagram] });
    assert.deepEqual(await cache.history(), []);
    await cache.save({ ...data, complete: true, entries: [first, second], details: [savedDiagram] });
    assert.equal((await cache.history())[0].complete, true);
    assert.equal(JSON.parse(await readFile(cache.filename(selection), 'utf8')).version, 2);
    await writeFile(cache.filename(selection), '{bad', 'utf8');
    await assert.rejects(cache.load(selection), /Cannot load the local copy/);
    await assert.rejects(cache.history());
  } finally { await rm(directory, { recursive: true }); }
});

test('individual diagram writes survive restart without changing the catalog or another diagram', async t => {
  const directory=await mkdtemp(path.join(tmpdir(),'reader-save-batch-'));
  t.after(()=>rm(directory,{recursive:true}));
  const cache=new Cache(directory);
  const data={version:1,selection,entries:[first],details:[],complete:true};
  for(const legacy of [true,false]){
    if(legacy){await writeFile(cache.filename(selection),JSON.stringify(data)); await cache.load(selection);}
    else await cache.save(data);
    const catalog=await readFile(cache.filename(selection),'utf8'),detail={diagram:{symbols:[]}};
    await cache.saveDetail(selection,first.id,detail,[second],'2026-01-01');
    const dir=cache.parts(cache.filename(selection),JSON.parse(catalog).generation??'legacy');
    const part=await readFile(path.join(dir,cache.partName(first.id)),'utf8');
    await cache.saveDetail(selection,second.id,{attributes:{}},[],'2026-01-02');
    assert.equal(await readFile(cache.filename(selection),'utf8'),catalog);
    assert.equal(await readFile(path.join(dir,cache.partName(first.id)),'utf8'),part);
    const copy=await new Cache(directory).load(selection);
    assert.deepEqual(copy.entries,[first,second]);
    assert.deepEqual(new Map(copy.details).get(first.id),detail);
    assert.equal(copy.updatedAt,'2026-01-02');
    assert.equal((await cache.history())[0].comparable,true);
  }
});

test('diagram geometry preserves coordinates and rejects missing positions rather than inventing layout', () => {
  assert.deepEqual(numbers('(120.5, -40.25)'), [120.5, -40.25]);
  assert.deepEqual(numbers('1e3 5e-2'), [1000, .05]);
  assert.deepEqual(geometry({ fields: { Position: '20 40', Width: '100', Height: '60' } }),
    { x: 20, y: 40, width: 100, height: 60, points: [[20, 40]] });
  assert.equal(geometry({ fields: { Width: '100' } }), null);
});

test('warm local name/text search over 20000 objects stays under 200 ms', t => {
  const entries = new Map(), details = new Map();
  for (let index = 0; index < 20000; index++) {
    const id = String(index);
    entries.set(id, { id, name: `Objekt ${index}`, path: `Portál/Balík ${index % 50}`, type: 'Class' });
    details.set(id, { attributes: { Popis: `${index % 10 === 0 ? 'Potvrdenie žiadosti' : 'Spracovanie formulára'} ${'text '.repeat(60)}` } });
  }
  search(entries, details, { query: 'potvrdenie' });
  const started = performance.now();
  const result = search(entries, details, { query: 'potvrdenie ziadosti' });
  const elapsed = performance.now() - started;
  assert.equal(result.total, 2000);
  assert.ok(elapsed < 200, `Search took ${elapsed.toFixed(1)} ms`);
  t.diagnostic(`20000 objects, 2000 text matches: ${elapsed.toFixed(1)} ms`);
  details.set('1', { attributes: { Popis: 'Nový opis so zmenou' } });
  assert.equal(search(entries, details, { query: 'novy opis' }).total, 1);
});
