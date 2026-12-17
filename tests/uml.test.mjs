import test from 'node:test';
import assert from 'node:assert/strict';
import { classDiagramData, sequenceDiagramData, stateDiagramData } from '../uml-data.mjs';
import { classLayout, classRoute, comparisonSequenceLayouts, crossingPath, renderUml, sequenceLayout } from '../web/uml.mjs';
import { Diagram, bpmnLayout, connectorPoints, graphicsLayout, stateLayout, textMatches } from '../web/diagram.mjs';

function stateSymbols() {
  const node = (id,name,position)=>({id,nativeClass:'_Ent2_SDCompositeState',target:null,endpoints:[],
    fields:{Type:'SD::Composite State',Name:'SD::Composite State',Position:position,Width:'600',Height:'300',
      StateSymbolType:'0',ViewShowName:'true',UseThis:'false',HasShadow:'true',HasGradient:'true'},
    relations:[{role:'_Ent2_SDBasicState_To_State',item:{id:`state-${id}`,name,nativeClass:'_Ent2_State'}}]});
  return [
    {id:'parent',nativeClass:'_Ent2_SDParent',fields:{Type:'SD::Parent',Name:'SD::Parent',Position:'0 0',Width:'600',Height:'300'},
      target:null,endpoints:[],relations:[]},
    node('new','New','996 228'),node('submitted','Submitted','1008 597'),
    node('incomplete','Incomplete','1032 918'),node('completed','Completed','885 1209'),
    node('review','Review proposal with an intentionally long name','2187 906'),
  ];
}
const stateOwner = [{role:'_Ent2_StateDiagram_To_ParentSD',item:{id:'owner',name:'Submission',nativeClass:'_Ent2_Class'}}];
function stateTransition(id,start,end,fields={}) {
  return {id,nativeClass:'_Ent2_SDTransition',target:{id:`transition-${id}`,name:'Transition123'},
    fields:{Type:'SD::Transition',Name:'SD::Transition','Dictionary Item Name':'Transition123',ViewShowName:'true',...fields},
    endpoints:[{id:end},{id:start}],relations:[
      {role:'_Ent2_To_To_End',item:{id:end}},{role:'_Ent2_From_To_Start',item:{id:start}},
    ]};
}

test('concurrent state regions retain stored order, translate local children and keep backgrounds behind connections', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const parent = stateSymbols().find(s=>s.id==='new');
  parent.fields = {...parent.fields,Position:'477 285',StateSymbolType:'2'};
  parent.relations.push(...['first','second'].map(id=>({role:'_Ent2_ParentCompositeState_To_ChildConcurrentState',item:{id}})));
  const region = (id,name)=>({id,nativeClass:'_Ent2_SDConcurrentState',target:null,endpoints:[],
    fields:{Type:'SD::Concurrent State',Position:'0 0',Width:'600',Height:'150'},
    relations:[{role:'_Ent2_ChildConcurrentState_To_ParentCompositeState',item:{id:'new'}},
      {role:'_Ent2_SDBasicState_To_State',item:{id:`state-${id}`,name}}]});
  const children = ['submitted','completed'].map((id,i)=>{
    const node = stateSymbols().find(s=>s.id===id);
    return {...node,fields:{...node.fields,Position:i ? '144 39' : '126 57'},relations:[
      ...node.relations,{role:'_Ent2_SDCompositeState_To_ParentConcurrentState',item:{id:i ? 'second' : 'first'}},
    ]};
  });
  const input = [children[1],region('second','State2'),parent,children[0],region('first','State1')];
  const before = JSON.stringify(input), placed = stateLayout(input,stateOwner);
  const g = id=>placed.find(s=>s.id===id).geometry;
  assert.deepEqual([g('new').x,g('new').y,g('new').height],[477,285,360]);
  assert.deepEqual([g('submitted').x,g('submitted').y],[603,402]);
  assert.deepEqual([g('completed').x,g('completed').y],[621,534]);
  assert.equal(g('first').y,345);
  assert.equal(g('second').y,495);
  const loop = stateTransition('nested-loop','completed','submitted',{Waypoints:'258 519 258 375'});
  const loopRoute = connectorPoints(loop,placed);
  assert.deepEqual(loopRoute.slice(1,-1),[[258,579],[258,435]]);
  const bar = {id:'nested-bar',nativeClass:'_Ent2_SDSynchronizationBar',fields:{Position:'1242 327',Width:'15',Height:'90'},relations:[]};
  const join = stateTransition('join','submitted','nested-bar');
  join.relations[0].role = '_Ent2_To_To_SynchronizationBarEnd';
  const withBar = stateLayout([...input,bar,join],stateOwner);
  assert.equal(withBar.find(s=>s.id==='nested-bar').geometry.y,387);
  assert.equal(JSON.stringify(input),before);
  const view = {svg,notice:{textContent:''},container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  Diagram.prototype.render.call(view,{symbols:input,relations:stateOwner});
  const backgrounds = svg.children[0].children;
  assert.equal(backgrounds.length,3);
  assert.ok(backgrounds[0].children.some(n=>n.attrs.class==='graphics-divider'));
  const regions = backgrounds.filter(n=>n.attrs.class?.includes('state-region'));
  assert.equal(regions.filter(n=>n.children.some(s=>s.attrs['stroke-dasharray'])).length,1);
  assert.equal(stateLayout(input.filter(s=>s.id!=='new'),stateOwner).find(s=>s.id==='submitted').geometry,null);
});

test('synchronization transitions use explicit bar roles rather than endpoint enumeration order', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const bar = {id:'bar',nativeClass:'_Ent2_SDSynchronizationBar',target:null,endpoints:[],relations:[],
    fields:{Type:'Synchronization Bar',Position:'1500 597',Width:'15',Height:'90'}};
  const incoming = stateTransition('incoming','submitted','bar');
  incoming.relations[0].role = '_Ent2_To_To_SynchronizationBarEnd';
  const outgoing = stateTransition('outgoing','bar','review');
  outgoing.relations[1].role = '_Ent2_From_To_SynchronizationBarStart';
  const input = [...stateSymbols(),bar,incoming,outgoing],placed=stateLayout(input,stateOwner);
  const arriving = connectorPoints(incoming,placed),leaving=connectorPoints(outgoing,placed);
  assert.ok(Math.abs(arriving.at(-1)[0]-1500)<1e-8);
  assert.ok(Math.abs(leaving[0][0]-1515)<1e-8);
  assert.ok(leaving.at(-1)[0]>leaving[0][0]);
  const notice={textContent:''},view={svg,notice,container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  Diagram.prototype.render.call(view,{symbols:input,relations:stateOwner});
  const group=svg.children.find(n=>n.attrs.class==='symbol state-bar');
  assert.equal(group.children.length,1);
  assert.equal(group.children[0].attrs.class,'state-bar-shape');
  assert.equal(group.children[0].attrs.width,15);
  assert.equal(notice.textContent,'');
});

test('result states use semantic names and compact double circles with transitions ending on their border', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const result = {id:'result',nativeClass:'_Ent2_SDResultState',target:null,endpoints:[],
    fields:{Type:'SD::Result State',Position:'1500 1000',Width:'600',Height:'300',ViewShowName:'true',HasShadow:'true'},
    relations:[{role:'_Ent2_SDBasicState_To_State',item:{id:'error-state',name:'Chyba - 99'}}]};
  const edge = stateTransition('failure','submitted','result');
  const input = [...stateSymbols(),result,edge], placed = stateLayout(input,stateOwner);
  const symbol = placed.find(s=>s.id==='result');
  assert.deepEqual([symbol.geometry.x,symbol.geometry.y,symbol.geometry.width,symbol.geometry.height],[1477.5,977.5,45,45]);
  assert.equal(symbol.target.id,'error-state');
  const end = connectorPoints(edge,placed).at(-1);
  assert.ok(Math.abs(Math.hypot(end[0]-1500,end[1]-1000)-22.5)<1e-8);
  const notice = {textContent:''},view = {svg,notice,container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  Diagram.prototype.render.call(view,{symbols:input,relations:stateOwner});
  const group = svg.children.find(n=>n.attrs.class?.includes('state-result'));
  assert.equal(group.dataset.target,'error-state');
  assert.equal(group.children.filter(n=>n.tag==='circle'&&n.attrs.class!=='graphics-shadow').length,2);
  assert.equal(group.children.find(n=>n.tag==='text').children[0].textContent,'Chyba - 99');
  assert.equal(group.children.some(n=>n.tag==='rect'),false);
  result.fields.ViewShowName='false';
  Diagram.prototype.render.call(view,{symbols:input,relations:stateOwner});
  assert.equal(svg.children.find(n=>n.attrs.class?.includes('state-result')).children.some(n=>n.tag==='text'),false);
  assert.equal(notice.textContent,'');
});

test('state event/action blocks enrich transition captions without reading hidden blocks', async () => {
  const visible = stateTransition('visible','new','submitted');
  const hidden = stateTransition('hidden','new','submitted',{ViewShowEAB:'false'});
  const block = {id:'block',name:'Event Action Block1'}, calls = [];
  const result = await stateDiagramData([visible,hidden],async item=>{
    calls.push(item.id);
    return item.id === visible.target.id
      ? {attributes:{},relations:[{role:'_Ent2_Transition_To_EventActionBlock',item:block}],warnings:[]}
      : {attributes:{Text:'Complete application\nincluding attachments'},relations:[],warnings:['Text was decoded.']};
  });
  assert.deepEqual(calls,[visible.target.id,'block']);
  assert.equal(result.symbols[0].eventActionText,'Complete application\nincluding attachments');
  assert.equal(result.symbols[1].eventActionText,undefined);
  assert.equal(visible.eventActionText,undefined);
  assert.deepEqual(result.warnings,['Transition123: Text was decoded.']);
});

test('concept states render initial dots, background frames and full folded notes linked to transitions', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const start = {id:'start',nativeClass:'_Ent2_SDStartState',target:null,endpoints:[],
    fields:{Type:'SD::Start State',Position:'1121 100',Width:'600',Height:'300',ViewShowName:'true'},
    relations:[{role:'_Ent2_SDBasicState_To_State',item:{id:'initial-state',name:'Created'}}]};
  const frame = {id:'frame',nativeClass:'_Ent2_FrameBox',target:null,endpoints:[],relations:[],
    fields:{Type:'Frame Box',Name:'Frame Box',Position:'100 50',Width:'2600',Height:'2000'}};
  const text = 'Heading\n\n'+Array.from({length:8},(_,i)=>`Full note line ${i+1}`).join('\n');
  const note = {id:'note',nativeClass:'_Ent2_Note',target:null,endpoints:[],relations:[],
    fields:{Type:'Note',Name:'Note',Text:text,Position:'1500 100',Width:'900',Height:'600',
      ViewFrame:'true',HasGradient:'true',HasShadow:'true'}};
  const transition = {...stateTransition('initial','start','new'),eventActionText:'Application is complete'};
  const link = noteLink('attachment','initial','note');
  const input = [...stateSymbols(),start,note,transition,frame,link];
  const notice = {textContent:''}, view = {svg,notice,container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  Diagram.prototype.render.call(view,{symbols:input,relations:stateOwner});
  assert.equal(svg.children[0].children[0].attrs.class,'symbol state-frame');
  assert.equal(svg.children[0].children[0].children[0].attrs.class,'state-frame-box');
  const marker = svg.children.find(n=>n.attrs.class==='symbol state-start');
  assert.equal(marker.children[0].tag,'circle');
  assert.equal(marker.children[0].attrs.r,15);
  assert.equal(marker.dataset.target,'initial-state');
  const renderedNote = svg.children.find(n=>n.attrs.class==='symbol graphics-symbol state-note');
  assert.ok(renderedNote.children.some(n=>n.tag==='path'&&n.attrs.class==='graphics-shape'));
  const lines = renderedNote.children.find(n=>n.tag==='text').children.map(n=>n.textContent);
  assert.equal(lines.length,10);
  assert.equal(lines[1],'');
  assert.equal(lines.at(-1),'Full note line 8');
  assert.equal(svg.children[1].children.filter(n=>n.attrs.class==='edge note-link').length,1);
  assert.equal(svg.children.at(-1).children[0].children[0].textContent,'Application is complete');
  assert.equal(notice.textContent,'');
  const symbols = stateLayout(input,stateOwner), route = connectorPoints(transition,symbols);
  const points = connectorPoints(link,symbols);
  assert.equal(points[0][0],route[0][0]);
  assert.ok(points[0][1]>route[0][1]&&points[0][1]<route.at(-1)[1]);
  assert.equal(points.at(-1)[0],1500);
  link.fields.Waypoints='1400 300 1121 180';
  const saved = connectorPoints(link,symbols);
  assert.deepEqual(saved[0],[1121,180]);
  assert.ok(saved.some(p=>p[0]===1400&&p[1]===300));
  assert.equal(connectorPoints(link,symbols.filter(s=>s.id!=='start')),null);
});

test('state action caption offsets follow the transition direction rather than global diagram axes', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const transition = {...stateTransition('initial','new','submitted',{NamePositionData:'4 1 5000 0 120'}),eventActionText:'Submit'};
  const view = {svg,notice:{textContent:''},container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  Diagram.prototype.render.call(view,{symbols:[...stateSymbols(),transition],relations:stateOwner});
  const label = svg.children.at(-1).children[0];
  assert.ok(Math.abs(label.attrs.x-1029)<1e-8);
  assert.ok(Math.abs(label.attrs.y-440.5)<1e-8);
});

test('multi-segment state captions use the saved segment and its fractional distance rather than total route length', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const edge = {...stateTransition('outer','new','review',{
    Waypoints:'900 500 900 1700 1800 1700 1800 950',NamePositionData:'4 3 2500 0 -60',
  }),eventActionText:'Restore'};
  const view = {svg,notice:{textContent:''},container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  Diagram.prototype.render.call(view,{symbols:[...stateSymbols(),edge],relations:stateOwner});
  const caption = svg.children.at(-1).children[0];
  assert.equal(caption.attrs.x,1141);
  assert.equal(caption.attrs.y,1628);
  assert.equal(caption.attrs['data-connection'],'outer');
  edge.fields.NamePositionData='4 1 5000 0 -60';
  Diagram.prototype.render.call(view,{symbols:[...stateSymbols(),edge],relations:stateOwner});
  const first = svg.children.at(-1).children[0];
  assert.ok(first.attrs.y<600);
});

test('state layout resolves inherited semantic names, fits labels and keeps saved positions', t => {
  mockSvg(t);
  const input = stateSymbols(), before = JSON.stringify(input);
  const placed = stateLayout(input,stateOwner);
  const first = placed.find(s=>s.id==='new'), review = placed.find(s=>s.id==='review');
  assert.equal(first.target.id,'state-new');
  assert.equal(first.fields['Dictionary Item Name'],'New');
  assert.deepEqual([first.geometry.x,first.geometry.y,first.geometry.width,first.geometry.height],[996,228,250,80]);
  assert.ok(review.geometry.width>250 && review.geometry.width>review.target.name.length*8);
  assert.equal(placed[0].target.id,'owner');
  assert.equal(placed[0].fields['Dictionary Item Name'],'Submission');
  assert.equal(stateLayout(input)[0].geometry,null);
  assert.equal(JSON.stringify(input),before);
});

test('state transitions keep direction and global bends while separating reciprocal ports', t => {
  mockSvg(t);
  const down = stateTransition('down','incomplete','completed');
  const up = stateTransition('up','completed','incomplete');
  const bent = stateTransition('bent','incomplete','review',{Waypoints:'1191 1176 2352 1188'});
  const symbols = stateLayout([...stateSymbols(),down,up,bent],stateOwner);
  const downPoints = connectorPoints(down,symbols), upPoints = connectorPoints(up,symbols);
  assert.equal(downPoints[0][0],downPoints.at(-1)[0]);
  assert.equal(upPoints[0][0],upPoints.at(-1)[0]);
  assert.notEqual(downPoints[0][0],upPoints[0][0]);
  assert.ok(downPoints[0][1]<downPoints.at(-1)[1]);
  assert.ok(upPoints[0][1]>upPoints.at(-1)[1]);
  const points = connectorPoints(bent,symbols);
  assert.deepEqual(points.slice(1,-1),[[1191,1176],[2352,1188]]);
  assert.equal(points[0][0],1191);
  assert.equal(points.at(-1)[0],2352);
  const initial = connectorPoints(stateTransition('initial','new','submitted'),symbols);
  assert.ok(Math.abs(initial[0][1]-308)<1e-8);
  assert.ok(Math.abs(initial.at(-1)[1]-597)<1e-8);
});

test('state rendering shows the owning class, styled semantic states and open transition arrows', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const notice = {textContent:''};
  const view = {svg,notice,container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  const automatic = stateTransition('auto','new','submitted');
  const named = stateTransition('named','submitted','review',{'Dictionary Item Name':'Approve'});
  Diagram.prototype.render.call(view,{symbols:[...stateSymbols(),automatic,named],relations:stateOwner});
  const parent = svg.children.find(n=>n.dataset.target==='owner');
  assert.equal(parent.children[0].attrs.class,'state-title');
  assert.equal(parent.children[0].children[0].textContent,'Submission');
  const states = svg.children.filter(n=>n.attrs.class==='symbol graphics-symbol state-symbol');
  assert.equal(states.length,5);
  assert.ok(states.every(n=>n.children.some(s=>s.attrs.class==='graphics-shape' && s.attrs.rx===24)));
  assert.equal(states[0].dataset.target,'state-new');
  const edges = svg.children[0].children;
  assert.equal(edges.filter(n=>n.tag==='polyline' && n.attrs.class==='edge').length,2);
  assert.equal(edges.filter(n=>n.attrs.class==='connection-hit').length,2);
  const arrows = edges.filter(n=>n.tag==='path');
  assert.equal(arrows.length,2);
  assert.ok(arrows.every(n=>!n.attrs.d.endsWith('Z')));
  const labels = svg.children.at(-1).children;
  assert.equal(labels.length,1);
  assert.equal(labels[0].children[0].textContent,'Approve');
  assert.equal(labels[0].attrs['data-connection'],'named');
  assert.ok(arrows.every(n=>['auto','named'].includes(n.attrs['data-connection'])));
  assert.equal(notice.textContent,'');
});

test('Fit diagram keeps long states inside the visible area beside right and bottom inspectors', () => {
  for (const [dock,divider,visibleWidth,visibleHeight,inspector] of [
    ['right',{left:600,top:50,width:6,height:600},500,600],
    ['bottom',{left:100,top:450,width:800,height:6},800,400],
    ['right',{left:0,top:0,width:0,height:0},500,600,{left:600,top:50,width:36,height:600}],
  ]) {
    const view = {data:{symbols:[]},initial:[100,200,1000,800],
      container:{parentElement:{dataset:{dock}}},inspectorDivider:{getBoundingClientRect:()=>divider},
      inspector:inspector && {getBoundingClientRect:()=>inspector},
      svg:{getBoundingClientRect:()=>({left:100,top:50,width:800,height:600})},update(){}};
    Diagram.prototype.fit.call(view);
    const [x,y,w,h] = view.box, scale = Math.max(w/800,h/600);
    assert.ok((100-x)/scale>=0 && (200-y)/scale>=0);
    assert.ok((1100-x)/scale<=visibleWidth && (1000-y)/scale<=visibleHeight);
    assert.deepEqual(view.initial,[100,200,1000,800]);
  }
});

function graphicsSymbols() {
  const control = (id,position,width,height,text,fields={}) => ({
    id,nativeClass:'_Ent2_UserControl',target:null,endpoints:[],
    fields:{Type:'User Control',Name:'Button',Text:text,Position:position,Width:String(width),Height:String(height),
      UseThis:'false',HasGradient:'true',HasShadow:'true',UserControlType:'0',...fields},
    relations:[{role:'_Ent2_UserControl_To_Form',item:{id:'form'}}],
  });
  return [
    control('home','45 78',378,60,'Úvodná obrazovka',{UseThis:'true',Backcolor:'16728128',Textcolor:'16777215'}),
    control('button','537 480',414,111,'ŠaŠZ a zriaďovatelia'),
    {id:'form',nativeClass:'_Ent2_Form',target:null,endpoints:[],relations:[],
      fields:{Type:'Form',Name:'Page.html',Position:'576 228',Width:'1554',Height:'1338',
        UseThis:'false',HasGradient:'true',HasShadow:'true',ViewShowName:'true',FormType:'1'}},
  ];
}

test('General Graphics controls use form-local content positions below its additional title bar', () => {
  const input = graphicsSymbols(), before = JSON.stringify(input);
  const symbols = graphicsLayout(input);
  assert.deepEqual(symbols.map(s=>[s.id,s.geometry.x,s.geometry.y,s.geometry.width,s.geometry.height]),[
    ['home',621,366,378,60],['button',1113,768,414,111],['form',576,228,1554,1398],
  ]);
  assert.equal(JSON.stringify(input),before);
  assert.equal(graphicsLayout(input.slice(0,2))[0].geometry,null);
});

test('General Graphics draws the form behind styled controls with actual text, gradients and shadows', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const notice = {textContent:''};
  const view = {svg,notice,container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  const input = graphicsSymbols();
  Diagram.prototype.render.call(view,{symbols:input});
  const frame = svg.children[0].children[0], home = svg.children[2], button = svg.children[3];
  assert.equal(frame.attrs['aria-label'],'Page.html');
  const title = frame.children.find(n=>n.tag==='text');
  assert.equal(title.attrs['text-anchor'],'start');
  assert.equal(title.attrs.x,580);
  assert.ok(frame.children.some(n=>n.attrs.class==='graphics-divider' && n.attrs.d==='M 576 288 H 2130'));
  const texts = group=>group.children.filter(n=>n.tag==='text').flatMap(n=>n.children.map(span=>span.textContent)).join(' ');
  assert.equal(texts(home),'Úvodná obrazovka');
  assert.equal(texts(button),'ŠaŠZ a zriaďovatelia');
  assert.equal(button.dataset.copyText,'ŠaŠZ a zriaďovatelia');
  assert.equal(home.style['--graphics-base'],'#4040ff');
  assert.equal(home.style['--graphics-text'],'#ffffff');
  assert.equal(button.style['--graphics-base'],undefined);
  for (const group of [frame,home,button]) {
    assert.ok(group.children.some(n=>n.attrs.class==='graphics-shadow'));
    const shape = group.children.find(n=>n.attrs.class==='graphics-shape');
    assert.match(shape.attrs.fill,/^url\(#graphics-gradient-\d+\)$/);
    const gradient = group.children.find(n=>n.tag==='defs').children[0];
    assert.equal(gradient.children.length,2);
  }
  assert.equal(notice.textContent,'');
  input[0].fields.UseThis='false';
  input[0].fields.HasGradient='false';
  input[0].fields.HasShadow='false';
  Diagram.prototype.render.call(view,{symbols:input});
  assert.equal(svg.children[2].style['--graphics-base'],undefined);
  assert.equal(svg.children[2].children.some(n=>n.tag==='defs'||n.attrs.class==='graphics-shadow'),false);
  input[0].fields.UseThis='true';
  input[0].fields.Backcolor='not a color';
  assert.throws(()=>Diagram.prototype.render.call(view,{symbols:input}),/Unsupported diagram color/);
});

function bpmnSymbols() {
  const node = (id,kind,position,width,height,parent,fields={}) => ({
    id,nativeClass:`_Ent2_BPMN${kind}`,target:{id:`item-${id}`},
    fields:{Type:`BPMN::${kind}`,Name:`BPMN::${kind}`,Position:position,Width:String(width),Height:String(height),
      'Dictionary Item Name':id,ViewShowName:'true',...fields},
    endpoints:[],relations:parent ? [{role:kind === 'Lane' ? '_Ent2_BPMNLane_To_BPMNPool'
      : `_Ent2_BPMN${kind}_To_BPMNContainerNode`,item:{id:parent}}] : [],
  });
  return [
    node('task','Task','80 265',690,192,'lane'),
    node('event','StartEvent','360 23',600,300,'lane'),
    node('gateway','Gateway','425 1058',600,300,'lane'),
    node('document','Artefact','766 1979',600,300,'lane'),
    node('xml','Task','180 1287',486,201,'lane'),
    node('database','Task','367 89',400,201,'other-lane'),
    node('lane','Lane','40 94',881,2661,'pool',{IsHorizontal:'true'}),
    node('other-lane','Lane','89 104',2544,2206,'other-pool',{IsHorizontal:'true'}),
    node('pool','Pool','54 101',1032,2809,null,{IsHorizontal:'true'}),
    node('other-pool','Pool','1111 103',2703,2371,null,{IsHorizontal:'true'}),
    node('end','EndEvent','381 2490',600,300,'lane',{ViewShowName:'false'}),
  ];
}

function bpmnLink(id,kind,start,end,fields={}) {
  return {id,nativeClass:`_Ent2_BPMN${kind}`,fields:{Type:`BPMN ${kind}`,Name:`${kind}123`,
    'Dictionary Item Name':`${kind}123`,ViewShowName:'false',...fields},
    endpoints:[{id:end},{id:start}],relations:[
      {role:'_Ent2_EndLink_To_EndNode',item:{id:end}},
      {role:'_Ent2_StartLink_To_StartNode',item:{id:start}},
    ]};
}

function noteLink(id, target, note, fields={}) {
  return {id,nativeClass:'_Ent2_NoteLink',fields:{Type:'Note Link',Name:'Note Link',...fields},
    endpoints:[{id:note},{id:target}],relations:[
      {role:'_Ent2_NoteLink_To_Note',item:{id:note}},
      {role:'_Ent2_AttachedNoteLink_To_Symbol',item:{id:target}},
    ]};
}

test('BPMN renders both saved links to a shared note as dashed lines without arrows or captions', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const notice = {textContent:''};
  const view = {svg,notice,container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  const input = bpmnSymbols(), gateway = input.find(s=>s.id==='gateway');
  const note = {id:'note',nativeClass:'_Ent2_Note',
    fields:{Type:'Note',Name:'Note',Text:'Explain these decisions',Position:'800 1500',Width:'300',Height:'225'},
    endpoints:[],relations:[]};
  input.push({...gateway,id:'second-gateway',fields:{...gateway.fields,Position:'425 1458'}},note);
  const links = [noteLink('first','gateway','note'),noteLink('second','second-gateway','note')];
  Diagram.prototype.render.call(view,{symbols:[...input,...links]});
  const edges = svg.children[1];
  const lines = edges.children.filter(n=>n.attrs.class==='edge note-link');
  assert.equal(lines.length,2);
  assert.ok(lines.every(n=>n.tag==='polyline' && n.attrs['stroke-dasharray']==='10 6'));
  assert.equal(edges.children.filter(n=>n.attrs.class==='connection-hit').length,2);
  assert.deepEqual(lines.map(n=>n.attrs['data-connection']),['first','second']);
  assert.equal(svg.children.at(-1).children.length,0);
  assert.equal(notice.textContent,'');
  const symbols = bpmnLayout(input);
  for (const [index,link] of links.entries()) {
    const points = connectorPoints(link,symbols);
    const source = symbols.find(s=>s.id===['gateway','second-gateway'][index]).geometry;
    assert.ok(Math.abs(Math.abs((points[0][0]-source.x-60)/60)+Math.abs((points[0][1]-source.y-60)/60)-1)<1e-10);
    assert.equal(points.at(-1)[0],800);
  }
});

test('BPMN note links clip event endpoints, preserve global bends, and report missing targets', t => {
  const note = {id:'note',nativeClass:'_Ent2_Note',
    fields:{Type:'Note',Text:'Details',Position:'800 1500',Width:'300',Height:'225'},endpoints:[],relations:[]};
  const symbols = bpmnLayout([...bpmnSymbols(),note]);
  const link = noteLink('link','event','note',{Waypoints:'700 338 700 1600'});
  const points = connectorPoints(link,symbols);
  assert.deepEqual(points,[[559,338],[700,338],[700,1600],[800,1605]]);
  link.fields.Position = '514 338 700 338 700 1600 950 1612.5';
  const stored = connectorPoints(link,symbols);
  assert.deepEqual(stored.slice(1,-1),[[700,338],[700,1600]]);
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const notice = {textContent:''};
  const view = {svg,notice,container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  const missing = symbols.filter(s=>s.id!=='event');
  assert.equal(connectorPoints(link,missing),null);
  Diagram.prototype.render.call(view,{symbols:[...missing,link]});
  assert.match(notice.textContent,/1 symbols with unsupported geometry or connections/);
  assert.equal(svg.children[1].children.length,0);
});

test('BPMN resolves pool/lane-local positions and fixed-size markers independently of symbol order', () => {
  const input = bpmnSymbols(), before = JSON.stringify(input);
  const placed = new Map(bpmnLayout(input).map(s=>[s.id,s.geometry]));
  for (const [id,expected] of [
    ['lane',[94,195,881,2661]],['task',[174,520,690,192]],['event',[469,293,90,90]],
    ['gateway',[459,1253,120,120]],['document',[815,2174,90,120]],['database',[1567,356,400,201]],
  ]) {
    const g = placed.get(id);
    assert.deepEqual([g.x,g.y,g.width,g.height],expected,id);
  }
  assert.equal(JSON.stringify(input),before);
  const missing = bpmnSymbols().filter(s=>s.id !== 'pool');
  assert.equal(bpmnLayout(missing).find(s=>s.id === 'task').geometry,null);
});

test('BPMN uses directed boundary ports and preserves diagram-wide message bends across pools', () => {
  const symbols = bpmnLayout(bpmnSymbols());
  const message = bpmnLink('message','MessageFlow','xml','database',{Waypoints:'1222 1651 1222 379'});
  assert.deepEqual(connectorPoints(message,symbols),[[760,1711],[1222,1711],[1222,439],[1567,439]]);
  const sequence = bpmnLink('sequence','SequenceFlow','event','task');
  const points = connectorPoints(sequence,symbols);
  assert.equal(points[0][0],points[1][0]);
  assert.equal(points.at(-1)[1],520);
  const gateway = bpmnLink('branch','SequenceFlow','gateway','xml');
  const branch = connectorPoints(gateway,symbols);
  const g = symbols.find(s=>s.id==='gateway').geometry;
  assert.ok(Math.abs(Math.abs((branch[0][0]-g.x-60)/60)+Math.abs((branch[0][1]-g.y-60)/60)-1)<1e-10);
  assert.equal(branch.at(-1)[1],1542);
  assert.equal(connectorPoints({...message,fields:{...message.fields,Waypoints:'1 2 3'}},symbols),null);
});

test('BPMN renders containers behind flows, actual shapes, semantic labels and visibility flags', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const notice = {textContent:''};
  const view = {svg,notice,container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  const sequence = bpmnLink('sequence','SequenceFlow','event','task',{ViewShowName:'true',
    'Dictionary Item Name':'Chosen registration',NamePositionData:'4 1 1668 0 -10'});
  const message = bpmnLink('message','MessageFlow','xml','database',{Waypoints:'1222 1651 1222 379',
    ViewShowName:'true','Dictionary Item Name':'Save registration'});
  const association = bpmnLink('association','Association','xml','document');
  Diagram.prototype.render.call(view,{symbols:[...bpmnSymbols(),sequence,message,association]});
  const [backgrounds,edges] = svg.children;
  assert.equal(backgrounds.children.length,4);
  assert.ok(backgrounds.children.every(group=>group.children[0].attrs.class==='shape bpmn-container'));
  const paths = edges.children.filter(n=>n.tag==='polyline' && n.attrs.class==='edge');
  assert.deepEqual(paths.map(n=>n.attrs['stroke-dasharray']),[undefined,'10 6','2 4']);
  assert.ok(edges.children.some(n=>n.attrs.class==='edge bpmn-arrow'));
  assert.ok(edges.children.filter(n=>n.tag==='path'||n.tag==='circle').every(n=>n.attrs['data-connection']));
  const find = id => svg.children.find(group=>group.dataset.target===`item-${id}`);
  assert.equal(find('event').children[0].tag,'circle');
  assert.equal(find('gateway').children[0].tag,'polygon');
  assert.equal(find('document').children[0].tag,'path');
  assert.equal(find('task').children[0].attrs.rx,24);
  assert.equal(find('end').children.some(n=>n.tag==='text'),false);
  const text = svg.children.at(-1).children.filter(n=>n.tag==='text').flatMap(n=>n.children.map(s=>s.textContent)).join(' ');
  assert.equal(text,'Chosen registration Save registration');
  const geometries = bpmnLayout(bpmnSymbols()).filter(s=>!['Pool','Lane'].some(kind=>s.nativeClass.endsWith(kind))).map(s=>s.geometry);
  for (const caption of svg.children.at(-1).children) {
    const width = Math.max(...caption.children.map(span=>span.textContent.length*8));
    const x = caption.attrs.x-(caption.attrs['text-anchor']==='end' ? width : 0), y = caption.attrs.y-40;
    const height = caption.children.length*44;
    assert.ok(geometries.every(g=>x+width<=g.x || x>=g.x+g.width || y+height<=g.y || y>=g.y+g.height));
  }
  assert.equal(notice.textContent,'');
  Diagram.prototype.render.call(view,{symbols:bpmnSymbols().filter(s=>s.id!=='pool')});
  assert.match(notice.textContent,/symbols with unsupported geometry/);
});

function useCaseSymbols() {
  const nodes = [
    { id:'source', fields:{Type:'UCD::Use Case',Position:'0 0',Width:'100',Height:'60'} },
    { id:'target', fields:{Type:'UCD::Use Case',Position:'300 200',Width:'120',Height:'80'} },
  ];
  const flow = { id:'flow', nativeClass:'_Ent2_UCDUsesFlow',
    fields:{Type:'UCD Uses Flow',Name:'<<include>>',Waypoints:''},
    endpoints:[{id:'target'},{id:'source'}],
    relations:[
      {role:'_Ent2_IncludesFlowEnd_To_IncludedUseCaseSymbol',item:{id:'target'}},
      {role:'_Ent2_IncludesFlowStart_To_IncludingUseCaseSymbol',item:{id:'source'}},
    ] };
  return {nodes,flow};
}

test('use case connectors follow SA direction and stop on ellipse borders', () => {
  const {nodes,flow} = useCaseSymbols();
  for (const [position,waypoints] of [
    ['', ''],
    ['', '170 30 170 240'],
    ['50 30 60 30 170 30 170 240 350 240 360 240', ''],
  ]) {
    flow.fields.Position = position;
    flow.fields.Waypoints = waypoints;
    const points = connectorPoints(flow,nodes);
    for (const [point,node] of [[points[0],nodes[0]],[points.at(-1),nodes[1]]]) {
      const [x,y] = node.fields.Position.split(' ').map(Number);
      const rx = Number(node.fields.Width)/2, ry = Number(node.fields.Height)/2;
      assert.ok(Math.abs(((point[0]-x-rx)/rx)**2 + ((point[1]-y-ry)/ry)**2 - 1) < 1e-10);
    }
    if (position || waypoints) assert.deepEqual(points.slice(1,-1),[[170,30],[170,240]]);
    else {
      assert.ok(points[0][0] > 50 && points[0][0] < 100);
      assert.ok(points.at(-1)[0] > 300 && points.at(-1)[0] < 360);
    }
  }
});

test('stored boundary endpoints and non-UCD connector geometry stay intact', () => {
  const {nodes,flow} = useCaseSymbols();
  flow.fields.Position = '100 30 170 30 300 240';
  assert.deepEqual(connectorPoints(flow,nodes),[[100,30],[170,30],[300,240]]);
  flow.nativeClass = '_Ent2_OtherFlow';
  flow.fields.Position = '50 30 360 240';
  assert.deepEqual(connectorPoints(flow,nodes),[[50,30],[360,240]]);
});

test('use case dependencies render dashed directed arrows below nodes without an informational banner', t => {
  const svg = mockSvg(t);
  svg.replaceChildren = () => {svg.children = [];};
  svg.classList = {toggle(){}};
  const notice = {textContent:'Old diagram notice'};
  const view = {svg,notice,container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  const {nodes,flow} = useCaseSymbols();
  for (const nativeClass of ['_Ent2_UCDUsesFlow','_Ent2_UCDExtendsFlow','_Ent2_UCDInteractionFlow']) {
    flow.nativeClass = nativeClass;
    Diagram.prototype.render.call(view,{symbols:[...nodes,flow]});
    const layer = svg.children[0], line = layer.children.find(child=>child.tag==='polyline');
    const arrow = layer.children.find(child=>child.tag==='path');
    const dependency = nativeClass !== '_Ent2_UCDInteractionFlow';
    assert.equal(line.attrs['stroke-dasharray'],dependency ? '10 6' : undefined);
    assert.equal(Boolean(arrow),dependency);
    if (dependency) {
      const end = connectorPoints(flow,nodes).at(-1);
      assert.ok(arrow.attrs.d.includes(`L ${end[0]} ${end[1]} L`));
    }
    assert.equal(svg.children[1].attrs.class,'symbol');
    assert.equal(notice.textContent,'');
  }
  Diagram.prototype.render.call(view,{symbols:[...nodes,flow,{fields:{Type:'Unsupported'},endpoints:[]}]});
  assert.match(notice.textContent,/1 symbols with unsupported geometry/);
});

test('diagram search finds each visible occurrence case-insensitively and without accents', () => {
  assert.deepEqual(textMatches('Rozhodnutie a ROZHODNUTIE', 'rozhod'), [[0,5],[14,19]]);
  assert.deepEqual(textMatches('PÔŽIČKA pôžička', 'pozicka'), [[0,6],[8,14]]);
  assert.deepEqual(textMatches('😀 Rozhodnutie', 'rozhod'), [[3,8]]);
  assert.deepEqual(textMatches('abcd', '  '), []);
  assert.deepEqual(textMatches('ababa', 'aba'), [[0,2]]);
  for (const query of ['poradieprihlasok','PORADIE prihlášok'])
    assert.deepEqual(textMatches('Poradie prihlášok / PORADIEPRIHLÁŠOK',query), [[0,16],[20,35]]);
});

test('CLD corners can be centered beyond native bounds, including beside docked inspectors', () => {
  for (const [dock,divider,visibleWidth,visibleHeight] of [
    ['right',null,800,600],
    ['right',{left:500,top:0,width:6,height:600},500,600],
    ['bottom',{left:0,top:400,width:800,height:6},800,400],
  ]) {
    for (const [x,y] of [[100,200],[1100,200],[100,900],[1100,900]]) {
      const box=[x-visibleWidth/2,y-visibleHeight/2,800,600];
      let rendered;
      Diagram.prototype.update.call({
        data:{uml:{kind:'class'}},initial:[100,200,1000,700],box,
        container:{parentElement:{dataset:{dock}}},
        inspectorDivider:divider && {getBoundingClientRect:()=>divider},
        svg:{getBoundingClientRect:()=>({left:0,top:0,width:800,height:600}),
          setAttribute:(_,value)=>{rendered=value;}},
      });
      assert.equal(box[0]+visibleWidth/2,x);
      assert.equal(box[1]+visibleHeight/2,y);
      assert.equal(rendered,box.join(' '));
    }
  }
});

test('panning to the right reaches the whole rightmost sequence probe caption', t => {
  const svg = mockSvg(t), label = 'Pr2 Portál UI Rozhodnutie o pridelení prostriedkov';
  const {box:initial} = renderUml(svg,{kind:'sequence', participants:[{id:'p',name:'Portál',x:0}],
    rows:[{kind:'probe',id:'r',participant:'p',label}]},null);
  const line = svg.children.find(node => node.attrs.class === 'symbol uml-sequence-probe').children.find(node => node.tag === 'text');
  const right = line.attrs.x + document.createElement('canvas').getContext('2d').measureText(line.textContent).width;
  const view = {data:{uml:{kind:'sequence'}},initial, box:[100000,0,320,240],
    svg:{getBoundingClientRect:()=>({width:320,height:240}),setAttribute(){}}};
  Diagram.prototype.update.call(view);
  assert.ok(right <= view.box[0]+view.box[2], 'last character must be reachable within the canvas');
});

test('SQD display renumbers cached steps across else branches and skips block endings', () => {
  const depths=[0,1,2,2,3,2,1,0];
  const rows=depths.map((depth,i)=>({id:String(i),kind:'note',text:'step',stepId:String(i),depth,number:'old'}));
  const symbols=['1','3','0','4','0','5','2','0'].map((StepType,i)=>({id:String(i),fields:{StepType}}));
  const uml={participants:[],rows,unplaced:[{id:'unknown',kind:'note',text:'Unplaced'}]};
  for (const layout of [sequenceLayout(uml,{symbols}),...comparisonSequenceLayouts(uml,uml,[],[symbols,symbols])]) {
    assert.deepEqual(layout.rows.map(r=>r.number),['1','1.1','1.1.1','','1.1.2','','','2',undefined]);
    assert.deepEqual(layout.rows.slice(0,8).map(r=>r.depth),[0,1,2,1,2,1,0,0]);
  }
});

test('sequence diagram panning still stops at its document bounds', () => {
  const view={data:{uml:{kind:'sequence'}},initial:[100,200,1000,700],box:[-500,-500,800,600],
    svg:{getBoundingClientRect:()=>({left:0,top:0,width:800,height:600}),setAttribute(){}}};
  Diagram.prototype.update.call(view);
  assert.deepEqual(view.box,[100,200,800,600]);
  view.box=[2000,2000,800,600];
  Diagram.prototype.update.call(view);
  assert.deepEqual(view.box,[300,300,800,600]);
});

test('cached SQD note symbols render folded notes with blank lines and complete wrapped URLs inside pan bounds', t => {
  const svg = mockSvg(t);
  Object.assign(svg,{replaceChildren(){},classList:{toggle(){}},getBoundingClientRect:()=>({width:320,height:240})});
  const view = {svg,container:{dispatchEvent(){}},notice:{},traceAssociation(){},clearLabels(){},update(){}};
  const url = 'https://example.test/'+'abcdefgh'.repeat(12);
  Diagram.prototype.render.call(view,{uml:{kind:'sequence',participants:[],rows:[]},symbols:[
    {id:'standalone',nativeClass:'_Ent2_Note',fields:{Text:`New version:\n\n${url}`,Position:'4000 2000',Width:'320',Height:'100'}}
  ]});
  const group = svg.children.find(node=>node.dataset.symbolId==='standalone');
  assert.ok(group.children.some(node=>node.tag==='path' && node.attrs.class==='graphics-divider'));
  const lines = group.children.find(node=>node.tag==='text').children.map(span=>span.textContent);
  assert.deepEqual(lines.slice(0,2),['New version:','']);
  assert.ok(lines.length>3);
  assert.equal(lines.slice(2).join(''),url);
  assert.ok(view.initial[0]+view.initial[2]>=1296 && view.initial[1]+view.initial[3]>630);
});

const item = (id, name, nativeClass) => ({ id, name, nativeClass, nativeId: id });
const relation = (role, item) => ({ role, item });
const data = (attributes = {}, relations = []) => ({ attributes, relations });

function mockSvg(t) {
  const svgNode = tag => ({ tag, attrs: {}, children: [], dataset: {}, style:{setProperty(name,value){this[name]=value;}}, addEventListener() {},
    append(child) { this.children.push(child); }, setAttribute(k, v) { this.attrs[k] = v; } });
  t.after(() => { delete globalThis.document; });
  globalThis.document = { createElementNS: (_, tag) => svgNode(tag),
    createElement: () => ({ getContext: () => ({ measureText: s => ({ width: s.length * 8 }) }) }) };
  return svgNode('svg');
}

test('confirmation diagram places all relationship captions outside class boxes, lines and other captions', t => {
  const svg = mockSvg(t);
  const classes = ['VratenieUdajovPrePotvrdenieNastupu','Vstup','Vystup','SaSZ','Dieta'].map((name,i)=>({
    id:String(i),name,attributes:Array.from({length:[0,1,2,6,3][i]},()=>({name:'field'})),operations:[]}));
  const edges = [['0','1'],['0','2'],['2','3'],['2','4']].map(([a,b],i)=>({
    ends:[{classId:a,multiplicity:'0..1'},{classId:b,multiplicity:'1'}],label:String(i%2+1)}));
  for (const c of classes) c.target={id:c.id};
  renderUml(svg,{kind:'class',classes,edges,notes:[]},null);
  const obstacles=svg.children.filter(g=>g.attrs.class==='symbol uml-class').map(g=>{
    const {x,y,width,height}=g.children.find(c=>c.tag==='rect').attrs;
    return [x,y,x+width,y+height];
  });
  const groups=svg.children.filter(g=>g.attrs.class==='symbol uml-association');
  for (const group of groups) {
    const points=group.children.find(c=>c.tag==='path').attrs.d.matchAll(/([ML])([-\d.]+),([-\d.]+)/g);
    let x,y;
    for (const [,cmd,u,v] of points) {
      if (cmd==='L') obstacles.push([Math.min(x,+u),Math.min(y,+v),Math.max(x,+u),Math.max(y,+v)]);
      x=+u; y=+v;
    }
  }
  const captions=groups.flatMap(g=>g.children.filter(c=>c.tag==='text'));
  assert.equal(captions.length,12);
  for (const c of captions) {
    const {x,y}=c.attrs, right=x+8*c.textContent.length;
    assert.ok(obstacles.every(([l,t,r,b])=>r<=x || l>=right || b<=y-13 || t>=y+2),c.textContent);
    obstacles.push([x,y-13,right,y+2]);
  }
});

test('crowded repeated associations keep multiplicity captions separate', t => {
  const svg = mockSvg(t);
  const classes = ['A','B'].map(id => ({id,name:id,target:{id},attributes:[],operations:[]}));
  const edges = Array.from({length:8},(_,i) => ({
    type:'association',
    label:String(i),
    ends:[{classId:'A',multiplicity:'0..1'},{classId:'B',multiplicity:'1'}],
  }));
  renderUml(svg,{kind:'class',classes,edges,notes:[]},null);
  const captions = svg.children.filter(g=>g.attrs.class==='symbol uml-association')
    .flatMap(g=>g.children.filter(node=>node.tag==='text' && node.attrs.class==='association-caption'));
  for (let i=0;i<captions.length;i++) for (let j=i+1;j<captions.length;j++) {
    const a=captions[i], b=captions[j], right=node=>+node.attrs.x+8*node.textContent.length;
    assert.ok(right(a)<=+b.attrs.x || right(b)<=+a.attrs.x ||
      +a.attrs.y-15>=+b.attrs.y+4 || +b.attrs.y-15>=+a.attrs.y+4,
    `${a.textContent} overlaps ${b.textContent}`);
  }
});

test('a stored note link connects the note box to the referenced class symbol only', t => {
  const svg = mockSvg(t);
  const uml = { kind: 'class', classes: ['A', 'B'].map(id => ({ id, name: id, attributes: [], operations: [] })),
    edges: [], notes: [{ id: 'n', text: 'attached' }, { id: 'u', text: 'B' }] };
  const link = (note, target) => ({ nativeClass: '_Ent2_NoteLink', relations: [
    relation('_Ent2_NoteLink_To_Note', { id: note }), relation('_Ent2_AttachedNoteLink_To_Symbol', { id: target })] });
  renderUml(svg, uml, null, { symbols: [link('n', 'B'), link('u', 'absent')] });
  const connectors = svg.children.filter(n => n.tag === 'polyline' && n.attrs['stroke-dasharray']);
  assert.equal(connectors.length, 1);
  const points = connectors[0].attrs.points.split(' ').map(pair=>pair.split(',').map(Number));
  const cls = svg.children.find(n => n.attrs['aria-label'] === 'B').children[0].attrs;
  const [attached, unbound] = svg.children.filter(n => n.tag === 'rect').map(n => n.attrs);
  assert.deepEqual(points[0], [cls.x + cls.width, cls.y + cls.height / 2]);
  assert.deepEqual(points.at(-1), [attached.x, attached.y + attached.height / 2]);
  assert.ok(unbound.y > attached.y + attached.height);
});

test('an association class joins the referenced route, not either class endpoint', t => {
  const svg = mockSvg(t);
  const classes = ['A','B','History'].map(id=>({id,name:id,attributes:[],operations:[]}));
  const symbols = classes.map(({id},i)=>({id,fields:{Position:['0 0','1200 0','600 500'][i],Width:'600',Height:'300'}}));
  symbols.push({id:'link',nativeClass:'_Ent2_CDAssociationLink',relations:[
    relation('_Ent2_CDAssociationLink_To_CDAssociation',{id:'ab'}),relation('_Ent2_CDAssociationLink_To_CDClass',{id:'History'})]});
  renderUml(svg,{kind:'class',classes,edges:[{id:'ab',type:'association',symbolIds:['A','B']}],notes:[]},null,{symbols});
  const group = svg.children.find(g=>g.attrs.class==='symbol uml-association');
  const [main,branch] = group.children.filter(p=>p.attrs.class==='association-line');
  const coords = p=>p.attrs.d.match(/-?[\d.]+/g).map(Number);
  const [x,y,X,Y] = coords(main), [startX,startY,endX,endY] = coords(branch);
  const box = svg.children.find(g=>g.attrs['aria-label']==='History').children[0].attrs;
  assert.ok(branch.attrs['stroke-dasharray'] && y===Y && endY===y && x<endX && endX<X);
  assert.ok(startY===box.y && startX>=box.x && startX<=box.x+box.width);
});

test('class routes bypass intervening boxes and avoid a previously drawn crossing when possible', () => {
  const box = x => ({x,y:60,width:80,height:60});
  const a = box(20), b = box(340), obstacle = box(180);
  const clear = (path, rect) => path.slice(1).every(([x,y],i) => {
    const [u,v] = path[i];
    return (x===u || y===v) && (Math.max(x,u)<=rect.x || Math.min(x,u)>=rect.x+rect.width ||
      Math.max(y,v)<=rect.y || Math.min(y,v)>=rect.y+rect.height);
  });
  assert.ok(clear(classRoute(a,b,[a,obstacle,b]), obstacle));
  const crossing = [[220,70],[220,110]];
  const detour = classRoute(a,b,[a,b],[crossing]);
  assert.ok(clear(detour,{x:219,y:70,width:2,height:40}));
  assert.ok(classRoute(a,a,[a,b]).length>=4);
});

test('class routes use another outer track when the existing side gutters are occupied', () => {
  const a = {x:100,y:0,width:100,height:50};
  const b = {x:100,y:400,width:100,height:50};
  const obstacle = {x:80,y:100,width:140,height:250};
  const occupied = [[[64,50],[64,384]],[[236,50],[236,384]]];
  const used = occupied.map(segment => segment.map(point => [...point]));
  const preferred = [[150,50],[150,70],[64,70],[64,400],[150,400]];
  const path = classRoute(a,b,[a,b,obstacle],used,[64,236],preferred,true);
  const sharesTrack = path.slice(1).some((end,i) => {
    const start = path[i];
    return occupied.some(([p,q]) => start[0]===end[0] && p[0]===q[0] && start[0]===p[0] &&
      Math.min(Math.max(start[1],end[1]),Math.max(p[1],q[1])) >
      Math.max(Math.min(start[1],end[1]),Math.min(p[1],q[1])));
  });
  assert.equal(sharesTrack,false);
  assert.deepEqual([path[0],path.at(-1)],[preferred[0],preferred.at(-1)]);
  assert.ok(path.some(([x,y],i) => i>0 && path[i-1][0]===x && (x===52 || x===248)));
});

for (const fixture of [
  {name:'note connectors across several blocked gutters',start:[527,1077,180,58],end:[2573,1011,382,190],note:true,
    obstacles:[[439,759,336,262],[736,1037,280,247],[184,1380,504,1921],[1456,1243,400,499]]},
  {name:'association-class connectors ending at a point outside the obstacle list',
    start:[175,2208,180,178],end:[848,1333,0,0],
    obstacles:[[184,1191,504,961],[1904,1280,296,79],[736,1381,224,121]]},
]) test(`free-grid routing supports ${fixture.name}`, () => {
  const box=([x,y,width,height])=>({x,y,width,height});
  const a=box(fixture.start), b=box(fixture.end);
  const boxes=[a,...fixture.obstacles.map(box),...(fixture.note?[b]:[])];
  const path=classRoute(a,b,boxes);
  const onBoundary=([x,y],n)=>(x===n.x||x===n.x+n.width)&&y>=n.y&&y<=n.y+n.height ||
    (y===n.y||y===n.y+n.height)&&x>=n.x&&x<=n.x+n.width;
  assert.ok(onBoundary(path[0],a));
  assert.ok(onBoundary(path.at(-1),b));
  for (let i=1;i<path.length;i++) {
    const [x,y]=path[i-1], [X,Y]=path[i];
    assert.ok(x===X || y===Y,'Connector must stay orthogonal');
    for (const n of boxes)
      assert.ok(Math.max(x,X)<=n.x || Math.min(x,X)>=n.x+n.width ||
        Math.max(y,Y)<=n.y || Math.min(y,Y)>=n.y+n.height,'Connector must not cross a box');
  }
});

test('repeated class associations choose distinct ports instead of sharing a corridor', () => {
  const a = {x:100,y:0,width:120,height:60};
  const b = {x:100,y:300,width:120,height:60};
  const used = [];
  const first = classRoute(a,b,[a,b],used);
  const occupied = used.map(segment => segment.map(point => [...point]));
  const second = classRoute(a,b,[a,b],used);
  const overlap = second.slice(1).reduce((total,end,i) => {
    const start = second[i];
    return total + occupied.reduce((sum,[p,q]) => {
      if (start[0]===end[0] && p[0]===q[0] && start[0]===p[0])
        return sum + Math.max(0,Math.min(Math.max(start[1],end[1]),Math.max(p[1],q[1]))-
          Math.max(Math.min(start[1],end[1]),Math.min(p[1],q[1])));
      if (start[1]===end[1] && p[1]===q[1] && start[1]===p[1])
        return sum + Math.max(0,Math.min(Math.max(start[0],end[0]),Math.max(p[0],q[0]))-
          Math.max(Math.min(start[0],end[0]),Math.min(p[0],q[0])));
      return sum;
    },0);
  },0);
  assert.notDeepEqual(first,second);
  assert.equal(overlap,0);
});

test('crowded repeated associations spread beyond the nearest twelve ports', () => {
  const a = {x:100,y:0,width:200,height:60};
  const b = {x:100,y:300,width:200,height:60};
  const used = [], ports = [];
  for (let i=0;i<20;i++) ports.push(classRoute(a,b,[a,b],used)[0][0]);
  assert.ok(new Set(ports).size >= 16);
});

test('class UML reads members and both semantic association ends without a global association/role index', async () => {
  const a = item('class-a', 'Account', '_Ent2_Class'), b = item('class-b', 'Owner', '_Ent2_Class');
  const attribute = item('attribute', 'name', '_Ent2_Attribute'), operation = item('operation', 'change', '_Ent2_Operation');
  const p1 = item('param-a', 'first', '_Ent2_Parameter'), p2 = item('param-b', 'second', '_Ent2_Parameter');
  const type = item('string', 'String', '_Ent2_BasicType');
  const association = item('association', 'owned by', '_Ent2_Association');
  const start = item('start', 'accounts', '_Ent2_Role'), end = item('end', 'owner', '_Ent2_Role');
  const source = new Map([
    [a.id, data({}, [relation('_Ent2_Class_To_Attribute', attribute), relation('_Ent2_Class_To_Operation', operation)])],
    [b.id, data()],
    [attribute.id, data({ IsStatic: 'true' }, [relation('_Ent2_TypedAttribute_To_DataType', type)])],
    [operation.id, data({}, [relation('_Ent2_Operation_To_Parameter', p1), relation('_Ent2_Operation_To_Parameter', p2)])],
    [p1.id, data({}, [relation('_Ent2_TypedParameter_To_DataType', type)])],
    [p2.id, data({}, [relation('_Ent2_TypedParameter_To_DataType', type)])],
    [association.id, data({ StartMultiplicityUML: '*', EndMultiplicityUML: '1' },
      [relation('_Ent2_Association_To_Role', end), relation('_Ent2_Association_To_Role', start)])],
    [start.id, data({ AssociationEnd: '0' }, [relation('_Ent2_Role_To_Class', a)])],
    [end.id, data({ AssociationEnd: '1' }, [relation('_Ent2_Role_To_Class', b)])],
  ]);
  const result = await classDiagramData([
    { id: 'a', target: a, fields: { Type: 'CD::Class', ViewRoleAttributes: 'true' }, endpoints: [] },
    { id: 'b', target: b, fields: { Type: 'CD::Class' }, endpoints: [] },
    { id: 'ab', target: association, fields: { Type: 'CD::Association' }, endpoints: [{ id: 'a' }, { id: 'b' }] },
  ], async item => {
    assert.ok(source.has(item.id), `Unexpected global lookup ${item.id}`);
    return source.get(item.id);
  }, async () => [p2, p1]);
  assert.equal(result.classes.length, 2);
  assert.equal(result.classes[0].attributes[0].type, 'String');
  assert.equal(result.classes[0].attributes[0].target.id, 'attribute');
  assert.deepEqual(result.classes[0].attributes[1], {
    id: 'start', target: start, name: 'accounts', type: 'Owner', access: undefined, isAssociated: true,
  });
  assert.deepEqual(result.classes[1].attributes.map(attribute => attribute.name), ['owner']);
  assert.deepEqual(result.classes[0].operations[0].parameters, ['second: String', 'first: String']);
  assert.deepEqual(result.edges[0].ends.map(end => [end.classId, end.name, end.multiplicity]),
    [['class-a', 'accounts', '*'], ['class-b', 'owner', '1']]);
  const layout = classLayout(result);
  assert.ok(layout.nodes.every(node => node.height > 100 && node.width >= 300));
  assert.ok(layout.width >= Math.max(...layout.nodes.map(node => node.x + node.width)));
});

test('a long operation on a plain class does not stretch its children or their spacing', () => {
  const classes = ['parent','left','right'].map(id=>({id,name:id,attributes:[],operations:[]}));
  const edges = ['left','right'].map(id=>({symbolIds:['parent',id]}));
  const layout = () => classLayout({classes,edges}).nodes;
  const [before,first,last] = layout();
  classes[0].signature = true;
  classes[0].operations.push({name:'submit',parameters:['parameter'.repeat(35)]});
  const [parent,left,right] = layout();
  assert.ok(parent.width > before.width * 2);
  assert.equal(left.width,first.width);
  assert.equal(right.width,last.width);
  assert.equal(right.x-left.x,last.x-first.x);
  assert.equal(parent.x+parent.width/2,(left.x+right.x+right.width)/2);
});

test('wrapped members preserve the complete label and target, with indented continuations inside the box', t => {
  const svg = mockSvg(t), name = 'LongIdentifier'.repeat(20), parameters = Array(30).fill('Some parameter');
  const classes = [{id:'c',name:'C',signature:true, attributes:[{name,type:'string',optional:true,target:{id:'a'}},{name:'Short'}],
    operations:[{name:'submit',parameters,target:{id:'op'}}]}];
  const symbols = [{id:'c',fields:{Position:'100 100',Width:'600',Height:'300',
    ViewPublicAttributes:'false',ViewPrivateAttributes:'false',ViewProtectedAttributes:'false',ViewPackagedAttributes:'false',
    ViewPublicOperations:'false',ViewPrivateOperations:'false',ViewProtectedOperations:'false',ViewPackagedOperations:'false'}}];
  renderUml(svg,{kind:'class',classes,edges:[],notes:[]},null,{symbols});
  const group = svg.children.find(g=>g.attrs.class==='symbol uml-class');
  const box = group.children.find(c=>c.tag==='rect').attrs;
  for (const [id,expected] of [['a',`${name}: string {optional}`],['op',`submit(${parameters.join(', ')})`]]) {
    const label = group.children.find(c=>c.dataset.target===id);
    const spans = label.children;
    assert.ok(spans.length > 1);
    assert.equal(spans.map(s=>s.textContent).join(''),expected);
    assert.equal(label.dataset.copyText,expected);
    assert.equal(label.dataset.attributeName,id==='a'?name:undefined);
    for (const [i,s] of spans.entries()) {
      assert.ok(!i || s.attrs.x > spans[0].attrs.x && s.attrs.y > spans[i-1].attrs.y);
      assert.ok(s.attrs.x + s.textContent.length*8 < box.x+box.width && s.attrs.y < box.y+box.height);
    }
  }
  assert.ok(box.width < name.length*8 / 2);
  const short = group.children.find(c=>c.textContent==='Short').attrs;
  const first = group.children.find(c=>c.dataset.target==='a').children;
  assert.equal(short.x,first[0].attrs.x);
  assert.ok(short.y > first.at(-1).attrs.y);
});

test('toggling operations reflows the class and restores the full signature without reloading data', t => {
  const uml = {kind:'class',classes:[{id:'a',name:'A',signature:true,attributes:[{name:'field'}],
    operations:[{name:'submit',parameters:['text']}]}],edges:[],notes:[]};
  const draw = showOperations => {
    const svg = mockSvg(t);
    renderUml(svg,uml,null,{showOperations});
    return svg.children.find(c=>c.attrs.class==='symbol uml-class').children;
  };
  const visible = draw(true), hidden = draw(false);
  assert.ok(hidden.some(c=>c.textContent==='field') && !hidden.some(c=>c.textContent==='submit(text)'));
  assert.ok(hidden[0].attrs.height < visible[0].attrs.height || hidden.filter(c=>c.tag==='line').length < visible.filter(c=>c.tag==='line').length);
  assert.ok(draw(true).some(c=>c.textContent==='submit(text)'));
});

test('toggling associated attributes hides only role members, not ordinary attributes or operations', t => {
  const uml = {kind:'class',classes:[{id:'a',name:'A',signature:true,attributes:[
    {name:'field'}, {name:'related',type:'B',isAssociated:true}],
    operations:[{name:'submit',parameters:['text']}]}],edges:[],notes:[]};
  const draw = showAssociatedAttributes => {
    const svg = mockSvg(t);
    renderUml(svg,uml,null,{showAssociatedAttributes});
    return svg.children.find(c=>c.attrs.class==='symbol uml-class').children;
  };
  const visible = draw(true), hidden = draw(false);
  assert.ok(visible.some(c=>c.textContent==='field') && visible.some(c=>c.textContent==='related: B'));
  assert.ok(hidden.some(c=>c.textContent==='field') && !hidden.some(c=>c.textContent==='related: B'));
  assert.ok(hidden.some(c=>c.textContent==='submit(text)'));
});

test('the hidden-attribute toggle reveals attributes hidden by Select Architect', t => {
  const uml = {kind:'class',classes:[
    {id:'hidden',name:'Účel pobytu cudzinca',attributes:[{name:'Znenie pre DoPP',access:'3'}],operations:[]},
    {id:'shown',name:'Predloha žiadosti',attributes:[{name:'Povolanie',access:'3'}],operations:[]},
  ],edges:[],notes:[]};
  const symbols = [
    {id:'hidden',fields:{ViewPublicAttributes:'false',ViewPrivateAttributes:'false',
      ViewProtectedAttributes:'false',ViewPackagedAttributes:'false'}},
    {id:'shown',fields:{ViewPublicAttributes:'true',ViewPrivateAttributes:'true',
      ViewProtectedAttributes:'true',ViewPackagedAttributes:'true'}},
  ];
  const draw = showAssociatedAttributes => {
    const svg = mockSvg(t);
    renderUml(svg,uml,null,{symbols,showAssociatedAttributes});
    return svg.children;
  };
  const matched = draw(false), expanded = draw(true);
  const hidden = matched.find(c=>c.attrs['aria-label']==='Účel pobytu cudzinca');
  const shown = matched.find(c=>c.attrs['aria-label']==='Predloha žiadosti');
  const revealed = expanded.find(c=>c.attrs['aria-label']==='Účel pobytu cudzinca');
  assert.ok(!hidden.children.some(c=>c.textContent==='Znenie pre DoPP'));
  assert.ok(shown.children.some(c=>c.textContent==='Povolanie'));
  assert.ok(revealed.children.some(c=>c.textContent==='Znenie pre DoPP'));
});

test('a native CLD keeps a side branch horizontal and a lower branch vertical', t => {
  const svg = mockSvg(t);
  const classes = ['center','right','bottom'].map(id=>({id,name:id,attributes:[{name:'field',optional:true}],
    operations:[{name:'hidden',parameters:[]}]}));
  const symbols = classes.map(({id},i)=>({id,fields:{Position:['0 0','1000 40','0 800'][i],Width:'600',Height:'300',
    ViewPublicOperations:'false',ViewPrivateOperations:'false',ViewProtectedOperations:'false',ViewPackagedOperations:'false'}}));
  const edges = ['right','bottom'].map(id=>({symbolIds:['center',id]}));
  renderUml(svg,{kind:'class',classes,edges,notes:[]},null,{symbols});
  const paths = svg.children.filter(g=>g.attrs.class==='symbol uml-association')
    .map(g=>g.children.find(p=>p.attrs.class==='association-line').attrs.d.match(/-?[\d.]+/g).map(Number));
  const [[x,y,X,Y],[a,b,A,B]] = paths;
  assert.ok(paths.every(p=>p.length===4));
  assert.ok(X>x && y===Y && b<B && a===A);
  const labels = svg.children.filter(g=>g.attrs.class==='symbol uml-class').flatMap(g=>g.children.map(c=>c.textContent));
  assert.ok(labels.includes('field {optional}') && labels.includes('hidden()'));
});

test('a tall native class only displaces its neighbors, not the row spacing in another column', () => {
  const classes = ['a','b','tall','below'].map(id=>({id,name:id,attributes:[],operations:[]}));
  const symbols = classes.map(({id},i)=>({id,fields:{Position:['0 0','0 500','1800 0','1800 500'][i],Width:'600',Height:'300'}}));
  const layout = () => classLayout({classes},undefined,symbols);
  const compact = layout();
  classes[2].operations = Array.from({length:35},()=>({name:'long operation name '.repeat(12),parameters:[]}));
  const expanded = layout();
  assert.ok(expanded.project);
  const [a,b,tall,below] = expanded.nodes;
  assert.equal(b.y-a.y,compact.nodes[1].y-compact.nodes[0].y);
  assert.ok(tall.memberRows.operations.every(rows=>rows.length>1));
  assert.ok(below.y >= tall.y+tall.height && below.y < tall.y+tall.height+100);
  assert.ok(expanded.height < tall.height+300);
});

test('dense native CLDs retain SA placement when most associations have saved routes', () => {
  const classes = Array.from({length:9},(_,i)=>({id:`c${i}`,name:`C${i}`,attributes:[],operations:[]}));
  const edges = classes.slice(1).map((child,i)=>({id:`e${i}`,symbolIds:['c0',child.id]}));
  const symbols = classes.map(({id},i)=>({id,fields:{Position:`${i*1000} ${i*500}`,Width:'400',Height:'200'}}));
  symbols.push(...edges.slice(0,4).map(({id})=>({id,fields:{Waypoints:'100 100'}})));
  const layout=classLayout({classes,edges},undefined,symbols);
  assert.ok(layout.project);
  assert.equal(layout.fanRoutes.size,edges.length);
  assert.equal(new Set([...layout.fanRoutes.values()].map(path=>path[0][0])).size,edges.length);
});

test('saved routes in separate namespaces keep local coordinates without overlapping frames', () => {
  const classes = ['a1','a2','b1','b2'].map((id,i)=>({
    id,name:id,namespace:i<2?'first':'second',attributes:[],operations:[],
  }));
  const edges = [
    {id:'route-a',symbolIds:['a1','a2']},
    {id:'route-b',symbolIds:['b1','b2']},
    {id:'cross',symbolIds:['a1','b2']},
  ];
  const symbols = classes.map(({id},i)=>({id,fields:{
    Position:`${i%2*2000} 0`,Width:'400',Height:'200',
  }}));
  symbols.push({id:'route-a',fields:{Waypoints:'1000 500'}},{id:'route-b',fields:{Waypoints:'1000 500'}});
  const layout = classLayout({classes,edges},undefined,symbols);
  const byId = new Map(layout.nodes.map(node=>[node.id,node]));
  assert.equal(layout.groups.length,2);
  assert.ok(byId.get('b1').y > byId.get('a1').y);
  assert.ok(layout.project([1000,500],byId.get('a1'),byId.get('a2')));
  assert.equal(layout.project([1000,500],byId.get('a1'),byId.get('b2')),undefined);
});

test('high-fanout saved namespace diagrams avoid waypoint projection', () => {
  const classes = [{id:'source',name:'Source',namespace:'first',attributes:[],operations:[]}];
  classes.push(...Array.from({length:8},(_,i)=>({
    id:`target${i}`,name:`Target ${i}`,namespace:'second',attributes:[],operations:[],
  })));
  const edges = classes.slice(1).map((child,i)=>({id:`cross${i}`,symbolIds:['source',child.id]}));
  const symbols = classes.map(({id},i)=>({id,fields:{Position:`${i*500} 0`,Width:'400',Height:'200'}}));
  symbols.push(...edges.slice(0,4).map(({id})=>({id,fields:{Waypoints:'100 100'}})));
  const layout = classLayout({classes,edges},undefined,symbols);
  assert.equal(layout.project,undefined);
  assert.equal(layout.groups.length,2);
});

test('saved waypoints follow local class displacement caused by expanded content', () => {
  const classes = ['tall','below'].map((id,i)=>({id,name:id,attributes:i?[]:Array.from({length:20},()=>({name:'field'})),operations:[]}));
  const symbols = classes.map(({id},i)=>({id,fields:{Position:`0 ${i*500}`,Width:'600',Height:'300'}}));
  const {nodes,project} = classLayout({classes},undefined,symbols);
  assert.ok(nodes[1].y > 230);
  assert.deepEqual(project([0,250],nodes[0],nodes[1],.5),[30,130+(nodes[1].y-230)/2]);
});

test('distinct package presentations keep local classes beside the hub with separate horizontal links', t => {
  const svg=mockSvg(t);
  const classes=['hub','peer'].map(id=>({id,name:id,namespace:'Shared',
    attributes:id==='hub'?Array.from({length:36},()=>({name:'field'})):[],operations:[]}));
  const symbols=classes.flatMap(({id},i)=>[
    {id:`frame-${id}`,target:{name:'Shared'},fields:{Type:'CD::Package',
      Position:`${2000*i} ${700*i}`,Width:'900',Height:'600'}},
    {id,fields:{Type:'CD::Class',Position:'50 100',Width:'600',Height:'300'},
      relations:[relation('_Ent2_CDClass_To_CDPackage',{id:`frame-${id}`})]},
  ]);
  const edges=Array.from({length:3},(_,i)=>({id:`e${i}`,symbolIds:['peer','hub']}));
  renderUml(svg,{kind:'class',classes,edges,notes:[]},null,{symbols});
  const [a,b]=svg.children.filter(g=>g.attrs.class==='symbol uml-class')
    .map(g=>g.children.find(n=>n.tag==='rect').attrs);
  assert.ok(b.x>a.x+a.width && b.y>a.y && b.y+b.height<a.y+a.height);
  assert.equal(svg.children.filter(n=>n.tag==='text' && n.textContent==='Shared').length,2);
  const lanes=svg.children.filter(g=>g.attrs.class==='symbol uml-association').map(g=>{
    const path=g.children.find(n=>n.attrs.class==='association-line').attrs.d;
    const [,x,y,X,Y]=/^M([\d.]+),([\d.]+) L([\d.]+),([\d.]+)$/.exec(path).map(Number);
    assert.equal(x,b.x); assert.equal(X,a.x+a.width); assert.equal(y,Y);
    return y;
  });
  assert.equal(new Set(lanes).size,3);
});

test('multi-point SA routes connect off-axis bends orthogonally to native class frames', t => {
  const svg = mockSvg(t);
  const classes = ['A','B'].map(id=>({id,name:id,attributes:[],operations:[]}));
  const edge = {id:'route',symbolIds:['A','B']};
  const symbols = [
    {id:'A',fields:{Position:'0 0',Width:'400',Height:'200'}},
    {id:'B',fields:{Position:'2000 0',Width:'400',Height:'200'}},
    {id:'route',fields:{Waypoints:'1000 500 1200 1000'}},
  ];
  renderUml(svg,{kind:'class',classes,edges:[edge],notes:[]},null,{symbols});
  const path = svg.children.find(g=>g.attrs.class==='symbol uml-association')
    .children.find(p=>p.attrs.class==='association-line').attrs.d;
  const segments=[];
  let previous;
  for (const [,command,x,y] of path.matchAll(/([ML])(-?[\d.]+),(-?[\d.]+)/g)) {
    const point=[Number(x),Number(y)];
    if (command==='L') {
      assert.ok(previous[0]===point[0] || previous[1]===point[1]);
      segments.push([previous,point]);
    }
    previous=point;
  }
  const liesOnRoute=([x,y])=>segments.some(([[x1,y1],[x2,y2]])=>
    x1===x2 && x===x1 && y>=Math.min(y1,y2) && y<=Math.max(y1,y2) ||
    y1===y2 && y===y1 && x>=Math.min(x1,x2) && x<=Math.max(x1,x2));
  assert.ok(liesOnRoute([430,230]));
  assert.ok(liesOnRoute([510,430]));
});

test('numbered package associations preserve native columns and keep long captions separate', t => {
  const svg=mockSvg(t);
  const classes=[
    {id:'hub',name:'Decision',namespace:'Detail',attributes:Array.from({length:28},()=>({name:'field'})),operations:[]},
    {id:'peer',name:'Codelist',namespace:'Shared',attributes:Array.from({length:14},()=>({name:'field'})),operations:[]},
    {id:'school',name:'School',namespace:'Shared',attributes:[],operations:[]},
  ];
  for (const node of classes) node.target={id:node.id};
  const edges=Array.from({length:12},(_,i)=>({id:`e${i}`,type:'association',label:String(i+1),
    symbolIds:['hub','peer'],ends:[{classId:'hub',multiplicity:'1'},
      {classId:'peer',name:`RequiredLanguageOfEducation${i}`,multiplicity:'0..1'}]}));
  const symbols=[
    {id:'detail',target:{name:'Detail'},fields:{Type:'CD::Package',Position:'0 0',Width:'2400',Height:'3000'}},
    {id:'shared',target:{name:'Shared'},fields:{Type:'CD::Package',Position:'2500 0',Width:'1600',Height:'1500'}},
    ...classes.map(({id})=>({id,fields:{Type:'CD::Class',Position:id==='hub'?'1400 200':'100 500',Width:'600',Height:'300'},
      relations:[relation('_Ent2_CDClass_To_CDPackage',{id:id==='school'?'shared':'detail'})]})),
  ];
  const layout=classLayout({classes,edges},undefined,symbols);
  assert.equal(layout.framed,true);
  assert.equal(typeof layout.project,'function');
  const [detail,shared]=layout.groups;
  assert.ok(shared.x>=detail.x+detail.width);
  const hub=layout.nodes.find(n=>n.id==='hub'), peer=layout.nodes.find(n=>n.id==='peer');
  assert.ok(hub.x>peer.x+peer.width);
  assert.ok(peer.y<hub.y+hub.height && hub.y<peer.y+peer.height);
  const {box:[left,top,width,height]}=renderUml(svg,{kind:'class',classes,edges,notes:[]},null,{symbols});
  const boxes=svg.children.filter(g=>g.attrs.class==='symbol uml-class')
    .map(g=>g.children.find(n=>n.tag==='rect').attrs);
  const occupied=boxes.map(({x,y,width,height})=>[x,y,x+width,y+height]);
  const captions=svg.children.filter(g=>g.attrs.class==='symbol uml-association')
    .flatMap(g=>g.children.filter(n=>n.tag==='text'));
  assert.equal(captions.length,36);
  for (const caption of captions) {
    const {x,y}=caption.attrs, right=x+caption.textContent.length*8;
    assert.ok(occupied.every(([l,t,r,b])=>r<=x || l>=right || b<=y-13 || t>=y+2),
      `Overlapping caption: ${caption.textContent}`);
    assert.ok(x>=left && right<=left+width && y-13>=top && y+2<=top+height,
      `Clipped caption: ${caption.textContent}`);
    occupied.push([x,y-13,right,y+2]);
  }
});

test('SA draws the opposite stored multiplicity at each class without exchanging role names', t => {
  const svg = mockSvg(t);
  const classes = ['Príjemca platby','Podanie'].map(id=>({id,name:id,target:{id},attributes:[],operations:[]}));
  const symbols = classes.map(({id},i)=>({id,fields:{Position:`0 ${i*500}`,Width:'600',Height:'300'}}));
  const ends = classes.map(({id},i)=>({classId:id,end:i,name:['recipient','submission'][i],multiplicity:['*','1'][i]}));
  renderUml(svg,{kind:'class',classes,edges:[{type:'association',ends}],notes:[]},null,{symbols});
  const group = svg.children.find(g=>g.attrs.class==='symbol uml-association');
  const labels = group.children.filter(n=>n.tag==='text').sort((a,b)=>a.attrs.y-b.attrs.y);
  assert.deepEqual(labels.map(n=>n.textContent),['recipient 1','submission *']);
  assert.match(group.children.find(n=>n.tag==='title').textContent,/Príjemca platby \(recipient 1\) → Podanie \(submission \*\)/);
});

test('stored CLD positions preserve the input/output branches and place SaSZ below the input', () => {
  const positions = { AktualizaciaNadPrihlaskou: '855 48', SaSZ: '9 711', Vstup: '129 246', Vystup: '1623 240' };
  const classes = Object.keys(positions).map(id => ({ id, name: id, attributes: [], operations: [] }));
  const symbols = classes.map(({id}) => ({ id, fields: { Position: positions[id] } }));
  const { nodes } = classLayout({classes}, undefined, symbols);
  const [root, child, input, output] = classes.map(c => nodes.find(node => node.id === c.id));
  assert.ok(root.y + root.height < input.y);
  assert.equal(input.y, output.y);
  assert.ok(input.x < root.x && root.x < output.x);
  assert.ok(input.x + input.width < output.x);
  assert.ok(child.y > input.y + input.height && child.x + child.width / 2 > input.x &&
    child.x + child.width / 2 < input.x + input.width);
});

test('sparse native coordinates do not leave whole empty columns or rows between siblings', () => {
  const classes = ['root','left','right'].map(id => ({id, name:id, attributes:[], operations:[]}));
  const symbols = classes.map(({id}, i) => ({id, fields:{Position:['50000 0','0 600','100000 665'][i]}}));
  const { nodes: [root,left,right] } = classLayout({classes}, undefined, symbols);
  const gap = right.x - (left.x + left.width);
  assert.equal(left.y, right.y);
  assert.ok(gap > 0 && gap < left.width / 4);
  assert.ok(left.y > root.y + root.height && left.y - root.y - root.height < root.height / 2);
  assert.ok(root.x > left.x && root.x < right.x);
});

test('a tall chain folds across several columns without breaking the opening or overlapping classes', () => {
  const classes = Array.from({length:32}, (_,i) => ({id:`n${i}`, name:`class${i}`, attributes:[], operations:[]}));
  const symbols = classes.map(({id},i) => ({id, fields:{Position:`0 ${300*i}`}}));
  const {nodes,height,width} = classLayout({classes}, undefined, symbols);
  const byId = new Map(nodes.map(n => [n.id,n]));
  assert.equal(byId.size,classes.length);
  assert.ok(byId.get('n0').y < byId.get('n1').y);
  const horizontal = classes.slice(1).filter((c,i) => byId.get(c.id).y === byId.get(classes[i].id).y);
  assert.ok(horizontal.length > classes.length / 2);
  assert.ok(height < 2 * width);
  for (const a of nodes) for (const b of nodes.filter(b => b !== a && b.y === a.y))
    assert.ok(a.x + a.width < b.x || b.x + b.width < a.x);
});

test('a branch keeps its three children side by side even with staggered source positions and a shared target', () => {
  const classes = ['root','A','B','C','grandchild'].map(id => ({id,name:id,target:{id},attributes:[],operations:[]}));
  const edges = [['root','A'],['root','B'],['root','C'],['B','grandchild'],['C','grandchild']]
    .map(ids => ({type:'association', symbolIds:ids, ends:ids.map(classId => ({classId}))}));
  const symbols = classes.map(({id},i) => ({id,fields:{Position:`0 ${i*300}`}}));
  const {nodes} = classLayout({classes,edges},undefined,symbols);
  const [root,a,b,c,g] = classes.map(m => nodes.find(n => n.id === m.id));
  assert.equal(nodes.length,5);
  assert.equal(a.y,b.y); assert.equal(b.y,c.y);
  assert.ok(a.x+a.width < b.x && b.x+b.width < c.x);
  assert.equal(root.x,(a.x+c.x)/2);
  assert.ok(root.y+root.height < a.y && b.y+b.height < g.y);
});

test('dense fan-out leaves readable tracks and separate ports even for repeated links to one child', () => {
  const classes = ['Prihlaska','A','B','C','D','E'].map(id=>({id,name:id,attributes:[],operations:[]}));
  const edges = ['A','B','B','C','D','E'].map(id=>({symbolIds:['Prihlaska',id]}));
  const {nodes,fanRoutes} = classLayout({classes,edges});
  const p = nodes.find(n=>n.id==='Prihlaska'), used = [];
  const paths = [...fanRoutes].map(([e,preferred]) =>
    classRoute(p,nodes.find(n=>n.id===e.symbolIds[1]),nodes,used,[],preferred));
  assert.equal(paths.length,6);
  assert.equal(new Set(paths.map(path=>path[0][0])).size,6);
  assert.equal(new Set(paths.map(path=>path.at(-1)[0])).size,6);
  const lanes = paths.map(path=>path[1][1]).sort((a,b)=>a-b);
  assert.ok(lanes.every((lane,i)=>i===0 || lane-lanes[i-1]>=20));
});

test('sibling boxes and parallel tracks follow numeric association names before unnumbered links', () => {
  const classes = ['parent','A','B','C','D'].map(id=>({id,name:id,attributes:[],operations:[]}));
  const edges = [['A','Aggregates'],['B','10'],['C','03'],['D','01'],['C','2']]
    .map(([id,label])=>({symbolIds:['parent',id],label}));
  const {nodes,fanRoutes} = classLayout({classes,edges});
  assert.deepEqual(nodes.slice(1).sort((a,b)=>a.x-b.x).map(n=>n.id),['D','C','B','A']);
  assert.deepEqual([...fanRoutes].sort((a,b)=>a[1][0][0]-b[1][0][0]).map(([e])=>e.label),
    ['01','2','03','10','Aggregates']);
});

test('decision export draws the six numbered Vstup exits in order below its native frame', t => {
  const svg = mockSvg(t);
  const children = ['Stav','Oznacenie','SuladVociRFO','SposobPodania','NemaMatOznacenie','Prihlasky'];
  const classes = ['ExportRozhodnuti','Vstup','Vystup','Udaje',...children].map(id=>({id,name:id,attributes:[],operations:[]}));
  const positions = ['800 0','600 400','1800 400','1800 800','0 1000','150 1400','400 1750','600 2100','1300 2100','1800 1200'];
  const symbols = classes.map(({id},i)=>({id,fields:{Position:positions[i],Width:'500',Height:'260'}}));
  const edge = (from,to,label) => ({symbolIds:[from,to],label});
  const edges = [edge('ExportRozhodnuti','Vstup','1'),edge('ExportRozhodnuti','Vystup','2'),edge('Vystup','Udaje',''),
    ...[1,3,4,2,6,5].map(n=>edge('Vstup',children[n-1],String(n)))];
  renderUml(svg,{kind:'class',classes,edges,notes:[]},null,{symbols});
  const box = svg.children.find(g=>g.attrs['aria-label']==='Vstup').children[0].attrs;
  let previousX = box.x;
  let previousChild;
  children.forEach((child,i)=>{
    const frame = svg.children.find(g=>g.attrs['aria-label']===child).children[0].attrs;
    if (previousChild) {
      const gap = frame.x-previousChild.x-previousChild.width;
      assert.ok(gap>0 && gap<frame.width/2);
    }
    previousChild=frame;
    const group = svg.children.find(g=>g.attrs['aria-label']===`Vstup → ${i+1} → ${child}`);
    const [x,y,nextX,nextY] = group.children.find(p=>p.attrs.class==='association-hit').attrs.d.match(/-?[\d.]+/g).map(Number);
    assert.ok(previousX < x && x < box.x+box.width);
    assert.equal(y,box.y+box.height);
    assert.ok(nextX===x && nextY>y);
    previousX=x;
  });
});

test('ten unlabeled child links widen only the parent and use distinct exits', () => {
  const classes = Array.from({length:11},(_,i)=>({id:String(i),name:`C${i}`,attributes:[],operations:[]}));
  const edges = classes.slice(1).map(child=>({symbolIds:['0',child.id]}));
  const {nodes,fanRoutes} = classLayout({classes,edges});
  const [parent,...children] = nodes;
  const plainWidth = classLayout({classes:[classes[0]]}).nodes[0].width;
  assert.ok(parent.width > plainWidth);
  assert.ok(children.every(child=>child.width === plainWidth));
  assert.equal(new Set(edges.map(edge=>fanRoutes.get(edge)[0][0])).size,10);
});

test('wide branches leave enough space for each actual source multiplicity', () => {
  const classes = Array.from({length:20},(_,i)=>({id:String(i),name:`C${i}`,target:{id:String(i)},attributes:[],operations:[]}));
  const edges = classes.slice(1).map(c=>({ends:[{classId:'0',multiplicity:'0..10'},{classId:c.id,multiplicity:'1'}]}));
  const {nodes,fanRoutes} = classLayout({classes,edges},s=>s.length*8);
  assert.ok(nodes[0].width > nodes[1].width);
  const ports = [...fanRoutes.values()].map(path=>path[0][0]).sort((a,b)=>a-b);
  assert.equal(ports.length,19);
  assert.ok(ports.slice(1).every((x,i)=>x-ports[i] > '0..10'.length*8));
});

test('converging links to Adresa have separate arrivals beside the direct SaSZ–Odbor link', () => {
  const classes = ['Prihlaska','Dieta','SaSZ','ZZ','Adresa','Odbor'].map(id=>({id,name:id,attributes:[],operations:[]}));
  const edges = [['Prihlaska','Dieta'],['Prihlaska','SaSZ'],['Prihlaska','ZZ'],['Dieta','Adresa'],
    ['Dieta','Adresa'],['SaSZ','Odbor'],['ZZ','Adresa']].map((symbolIds,i)=>({symbolIds,label:String(i)}));
  const {nodes,fanRoutes} = classLayout({classes,edges});
  const used = [], paths = new Map();
  for (const [edge,preferred] of fanRoutes) {
    const [a,b] = edge.symbolIds.map(id=>nodes.find(n=>n.id===id));
    paths.set(edge,classRoute(a,b,nodes,used,[],preferred));
  }
  assert.equal(new Set(edges.filter(e=>e.symbolIds[1]==='Adresa').map(e=>paths.get(e).at(-1)[0])).size,3);
  const direct = paths.get(edges[5]);
  assert.equal(direct.length,2);
  assert.equal(direct[0][0],direct[1][0]);
  assert.equal(crossingPath([[10,0],[10,60]],[[[0,30],[50,30]]]),'M10,0 L10,26 M10,34 L10,60');
});

test('the output-to-automat branch clears the bottom of the taller adjacent input', () => {
  const classes = ['root','Vstup','Vystup','Automat','Prihlaska','A','B','C'].map(id=>({id,name:id,
    attributes:id==='Vstup'?[{name:'a'},{name:'b'},{name:'c'}]:[], operations:[]}));
  const edges = [['root','Vstup'],['root','Vystup'],['Vystup','Automat'],['Vystup','Prihlaska'],
    ['Prihlaska','A'],['Prihlaska','B'],['Prihlaska','C']]
    .map((symbolIds,i)=>({symbolIds,label:String(i)}));
  const {nodes,fanRoutes} = classLayout({classes,edges});
  const used = [], input = nodes.find(n=>n.id==='Vstup');
  for (const [edge,preferred] of fanRoutes) {
    const [a,b] = edge.symbolIds.map(id=>nodes.find(n=>n.id===id));
    const path = classRoute(a,b,nodes,used,[],preferred);
    if (edge === edges[2]) {
      const underInput = path.slice(1).filter(([x,y],i)=>y===path[i][1] &&
        Math.min(x,path[i][0])<input.x+input.width && Math.max(x,path[i][0])>input.x);
      assert.ok(underInput.length && underInput.every(([,y])=>y-input.y-input.height>=24));
    }
  }
  assert.ok(fanRoutes.has(edges[2]));
});

test('a repeated class costs no additional semantic reads and retains its local symbol', async () => {
  const cache = new Map(), target = item('class', 'Account', '_Ent2_Class');
  const first = { id: 'one', target, fields: { Type: 'CD::Class' } };
  const second = { ...first, id: 'two', fields: { ...first.fields, ViewShowSignature: 'false' } };
  const read = async () => data({ Description: 'Shared definition' });
  await classDiagramData([first], read, null, cache);
  const expected = await classDiagramData([second], read, null);
  assert.deepEqual(await classDiagramData([second], assert.fail, null, cache), expected);
});

function sequence() {
  const left = item('left', 'Sender', '_Ent2_OSDInstance'), right = item('right', 'Receiver', '_Ent2_OSDInstance');
  const root = item('root', 'root', '_Ent2_OSDStep'), first = item('z-first', 'first', '_Ent2_OSDStep'), second = item('a-second', 'second', '_Ent2_OSDStep');
  const symbols = [
    { ...right, fields: { Type: 'OSD Instance', Position: '2000 0' }, target: right, relations: [] },
    { ...left, fields: { Type: 'OSD Instance', Position: '300 0' }, target: left, relations: [] },
    { ...root, fields: { Type: 'OSD Step', Text: 'Condition from model' }, relations: [
      relation('_Ent2_ParentStep_To_ChildStep', second), relation('_Ent2_ParentStep_To_ChildStep', first),
    ] },
    ...[first, second].map(step => ({ ...step, fields: { Type: 'OSD Step' }, relations: [] })),
    ...[first, second].map((step, index) => ({
      id: `m${index}`, fields: { Type: 'OSD Operation Message', ActualParameters: `${index}` },
      target: item(`operation${index}`, `Call${index}`, '_Ent2_Operation'),
      relations: [relation('_Ent2_OSDOperationMessage_To_OSDStep', step),
        relation('_Ent2_MessageSymbolStart_To_SendingObjectLine', index ? right : left),
        relation('_Ent2_MessageSymbolEnd_To_ReceivingObjectLine', index ? left : right)],
    })),
  ];
  return { symbols, first, second };
}

test('sequence UML uses stored child order, actual senders and receivers, never GUID sorting or placeholder positions', async () => {
  const { symbols, first, second } = sequence();
  const result = await sequenceDiagramData(symbols, async () => [first, second]);
  assert.deepEqual(result.participants.map(participant => participant.id), ['left', 'right']);
  assert.deepEqual(result.rows.filter(row => row.kind === 'message').map(row => [row.label, row.source, row.destination]),
    [['Call0(0)', 'left', 'right'], ['Call1(1)', 'right', 'left']]);
  assert.equal(result.stepCount, 3);
  assert.equal(result.messageCount, 2);
  const layout = sequenceLayout(result);
  assert.ok(layout.rows.every((row, index) => !index || row.y >= layout.rows[index - 1].y));
  assert.ok(layout.height > layout.rows.at(-1).y);
});

test('sequence UML reads top-level steps in the order stored on the description heading', async () => {
  const { symbols, first, second } = sequence();
  const heading = symbols[2], role = '_Ent2_OSDStructuredDescriptionHeading_To_OSDStep';
  Object.assign(heading, { nativeClass: '_Ent2_OSDStructuredDescriptionHeading', fields: { Type: 'Heading' },
    relations: [relation(role, first), relation(role, second)] });
  const result = await sequenceDiagramData(symbols, async (owner, members, orderingRole) => {
    assert.equal(owner, heading);
    assert.equal(orderingRole, role);
    assert.deepEqual(members, [first, second]);
    return [second, first];
  });
  assert.deepEqual(result.rows.filter(row => row.kind === 'message').map(row => row.id), ['m1', 'm0']);
  assert.deepEqual(result.rows.filter(row => row.kind === 'note').map(row => row.number), ['1', '2']);
  const layout = sequenceLayout(result);
  assert.equal(layout.rows[0].y, layout.rows[1].y);
  assert.equal(layout.rows[2].y, layout.rows[3].y);
  await assert.rejects(sequenceDiagramData(symbols, async () => [second, second]), /root ordering/);
});

test('sequence UML rejects ambiguous hierarchy or missing endpoints instead of inventing an order', async () => {
  const { symbols, first } = sequence();
  await assert.rejects(sequenceDiagramData(symbols, async () => [first, first]), /ordering/);
  const missingSender = structuredClone(symbols);
  missingSender.find(symbol => symbol.id === 'm0').relations = missingSender.find(symbol => symbol.id === 'm0').relations.slice(0, 1);
  await assert.rejects(sequenceDiagramData(missingSender, async () => symbols[2].relations.map(relation => relation.item)), /sender/);
});

test('only export preserves disconnected steps separately without inventing their order',async()=>{
  const {symbols,first,second}=sequence();
  const detached={id:'detached',fields:{Type:'OSD Step',Text:'Unplaced'},relations:[]};
  detached.relations.push(relation('_Ent2_ParentStep_To_ChildStep',{id:detached.id}));
  symbols.push(detached);
  const order=async()=>[first,second];
  await assert.rejects(sequenceDiagramData(symbols,order),{code:'SQD_INCOMPLETE_ORDER'});
  const u=await sequenceDiagramData(symbols,order,{allowUnplaced:true});
  assert.equal(u.unplacedCount,1);
  assert.deepEqual(u.unplaced.map(r=>r.text),['Unplaced']);
  assert.ok(!u.rows.some(r=>r.id===detached.id));
  const layout=sequenceLayout(u);
  assert.equal(layout.rows.at(-1).id,detached.id);
  assert.equal(layout.rows.at(-1).startsUnplaced,true);
  assert.equal(layout.rows.at(-1).number,undefined);
  assert.equal(layout.rows.filter(row=>row.startsUnplaced).length,1);
});

test('inheritance points from the stored subclass to superclass, not from link start to end', async () => {
  const sub = item('sub', 'Child', '_Ent2_Class'), base = item('base', 'Base', '_Ent2_Class');
  const symbols = [
    { id: 'sub-symbol', fields: { Type: 'CD::Class' }, target: sub, endpoints: [] },
    { id: 'base-symbol', fields: { Type: 'CD::Class' }, target: base, endpoints: [] },
    { id: 'inheritance', fields: { Type: 'CD::Generalization' }, endpoints: [], relations: [
      relation('_Ent2_GeneralizationSymbolStart_To_SuperClassSymbol', { id: 'base-symbol' }),
      relation('_Ent2_GeneralizationSymbolEnd_To_SubClassSymbol', { id: 'sub-symbol' }),
    ] },
  ];
  const result = await classDiagramData(symbols, async () => data());
  assert.equal(result.edges[0].type, 'generalization');
  assert.deepEqual(result.edges[0].symbolIds, ['sub-symbol', 'base-symbol']);
});

test('sequence connections own their line and captions, with hit targets for calls, events, probes and self calls', t => {
  const svg = mockSvg(t);
  renderUml(svg,{kind:'sequence',participants:[{id:'a',name:'A'},{id:'b',name:'B'}],rows:[
    {id:'call',kind:'message',source:'a',destination:'b',label:'Call',target:{id:'call-target'}},
    {id:'self',kind:'message',source:'b',destination:'b',label:'Self call',target:{id:'self-target'}},
    {id:'event',kind:'message',source:'b',destination:'a',label:'Event',event:true,target:{id:'event-target'}},
    {id:'probe',kind:'probe',participant:'a',label:'Probe',target:{id:'probe-target'}},
    {id:'note',kind:'note',text:'Description'},
  ]},()=>{});
  const connections = svg.children.filter(n=>n.attrs['data-connection']);
  assert.deepEqual(connections.map(n=>n.attrs['data-connection']),['sequence-call','sequence-self','sequence-event','sequence-probe']);
  for (const group of connections) {
    assert.equal(group.attrs.role,'button');
    assert.equal(group.attrs.tabindex,'0');
    assert.ok(group.children.some(n=>n.attrs.class==='connection-hit'));
    assert.ok(group.children.some(n=>n.tag==='text'));
  }
  const self = connections.find(n=>n.attrs['data-connection']==='sequence-self');
  for (const group of [connections[0],connections[2]]) {
    const shaft=group.children.find(n=>n.attrs.class==='connection-hit');
    const caption=group.children.find(n=>n.tag==='text');
    assert.equal(caption.attrs['text-anchor'],'start');
    assert.equal(+caption.attrs.x,(+shaft.attrs.x1 + +shaft.attrs.x2)/2);
  }
  assert.equal(self.children.find(n=>n.attrs.class==='connection-hit').tag,'polyline');
  const event = connections.find(n=>n.attrs['data-connection']==='sequence-event');
  assert.ok(event.children.some(n=>n.attrs.class==='sequence-message-line sequence-event-line'));
  const defs = svg.children.find(n=>n.tag==='defs');
  assert.ok(defs.children.some(n=>n.attrs.id==='uml-message-arrow-traced'));
  assert.ok(defs.children.some(n=>n.attrs.id==='uml-event-arrow-traced'));
});

test('a sequence step traces all its attachments, but a selected attachment traces only its own guide', t => {
  const svg=mockSvg(t);
  const {stepGuides}=renderUml(svg,{kind:'sequence',participants:[{id:'a',name:'A'},{id:'b',name:'B'}],rows:[
    {kind:'note',id:'s',stepId:'s',text:'Choose item'},
    {kind:'probe',id:'p',stepId:'s',participant:'b',label:'Open diagram'},
    {kind:'message',id:'m',stepId:'s',source:'b',destination:'a',label:'Send'},
    {kind:'note',id:'empty',stepId:'empty',text:'Done'},
  ]},null);
  const byId=id=>svg.children.find(n=>n.dataset.symbolId===id);
  const [probe,message]=stepGuides.get(byId('s'));
  assert.deepEqual(stepGuides.get(byId('p')),[probe]);
  assert.deepEqual(stepGuides.get(byId('m')),[message]);
  assert.ok(!stepGuides.has(byId('empty')));
  const shaft=id=>byId(id).children.find(n=>n.tag==='line').attrs;
  assert.deepEqual([probe.attrs.x2,probe.attrs.y2],[shaft('p').x1,shaft('p').y1]);
  assert.deepEqual([message.attrs.x2,message.attrs.y2],[shaft('m').x2,shaft('m').y1]);
  assert.equal(probe.attrs.y1,message.attrs.y1);
  assert.ok(message.attrs.y2>probe.attrs.y2);
});

test('sequence branch guides span only descendants and stay outside the clickable row', t => {
  const svg=mockSvg(t), content='Complete step description '.repeat(20);
  renderUml(svg,{kind:'sequence',title:'Sequence',participants:[{id:'actor',name:'Actor'}],rows:[
    {id:'first',kind:'note',number:'3.1',depth:1,text:content},
    {id:'child',kind:'note',number:'3.1.1',depth:2,text:'Nested step'},
    {id:'nested',kind:'note',number:'3.1.1.1',depth:3,text:'Last step\ncontinued'},
    {id:'second',kind:'note',number:'3.2',depth:1,text:'Next row'},
  ]},null,{detailedSteps:true});
  const rows=svg.children.filter(node=>node.attrs.class==='symbol uml-sequence-note');
  assert.equal(rows[0].dataset.copyText,content);
  assert.equal(rows[0].attrs['aria-label'],content);
  assert.ok(!rows[0].children.some(node=>node.tag==='title'));
  assert.ok(rows.every(row=>!row.children.some(node=>node.tag==='line')));
  const guides=svg.children.filter(node=>node.attrs.class==='sequence-branch-guide');
  assert.equal(guides.length,2);
  for (const [i,guide] of guides.entries()) {
    assert.equal(svg.children[svg.children.indexOf(guide)-1],rows[i]);
    assert.equal(guide.attrs.x1,rows[i+1].children.at(-1).attrs.x-10);
    assert.equal(guide.attrs.y1,rows[i+1].children.find(n=>n.tag==='text').attrs.y-12);
    assert.equal(guide.attrs.y2,rows[2].children.at(-1).attrs.y+2);
  }
});

test('sequence comparison leaves opposite gaps for inserted and deleted steps with wrapped text and attached messages', () => {
  const note=(id,text=id)=>({id,stepId:id,kind:'note',text});
  const data=rows=>({kind:'sequence',participants:[],rows});
  const old=data([note('first'),note('removed','one\ntwo'),note('anchor-old'),note('last')]);
  const latest=data([note('first'),note('anchor-new'),note('added','a\nb\nc'),
    {kind:'message',id:'msg',stepId:'added',label:'Call'},note('last','changed\ntext')]);
  const [a,b]=comparisonSequenceLayouts(old,latest,[['anchor-old','anchor-new']]);
  const [first,removed,anchor,last]=a.rows;
  const [otherFirst,otherAnchor,added,message,otherLast]=b.rows;
  assert.equal(first.y,otherFirst.y);
  assert.equal(anchor.y,otherAnchor.y);
  assert.equal(otherAnchor.y-(otherFirst.y+otherFirst.height),removed.height);
  assert.equal(last.y,otherLast.y);
  assert.equal(last.y-(anchor.y+anchor.height),added.height);
  assert.equal(message.y,added.y);
  assert.equal(a.height,b.height);
});

test('sequence layout reserves separate space for deep numbering and long descriptions before lifelines', () => {
  const participants=[{id:'p',x:0}], number='5.2.3.4.2.1.3.1.1.2.1';
  const short=sequenceLayout({participants,rows:[{kind:'note',text:'Short'}]});
  const token='x'.repeat(240);
  const wide=sequenceLayout({participants,rows:[{kind:'note',number,depth:8,text:token}]},{detailedSteps:true});
  assert.ok(wide.descriptionX>12+number.length*7);
  assert.ok(wide.participants[0].x>short.participants[0].x);
  assert.equal(wide.rows[0].lines.join(''),token);
  for(const line of wide.rows[0].lines)
    assert.ok(wide.descriptionX+wide.rows[0].indent+line.length*6.4<wide.participants[0].x);
});

test('resizing the sequence divider reflows steps and moves lifelines, boundaries and messages together', t => {
  const source={kind:'sequence',participants:[{id:'a',x:100,systemBoundary:true},{id:'b',x:800,name:'B'}],
    boundaries:[400], rows:[
      {id:'s',kind:'note',stepId:'s',depth:10,text:'x'.repeat(80)},
      {id:'m',kind:'message',stepId:'s',source:'a',destination:'b',label:'Call'},
      {id:'n',kind:'note',text:'Next'}
    ]};
  const svg=mockSvg(t);
  const {layout,stepGuides}=renderUml(svg,source,null,{stepWidth:-100,detailedSteps:true});
  const wider=sequenceLayout(source,{stepWidth:800,detailedSteps:true});
  const divider=svg.children.find(node=>node.attrs.class==='sequence-divider');
  assert.equal(divider.attrs.x1,layout.participants[0].x);
  const separators=svg.children.filter(node=>node.attrs.class==='sequence-step-separator');
  assert.equal(separators.length,1);
  const separator=separators[0].attrs;
  const lines=svg.children.find(node=>node.dataset.symbolId==='s').children.filter(node=>node.tag==='text');
  assert.equal(lines.at(-1).attrs.y-lines.at(-2).attrs.y,16);
  assert.equal(separator.y1-lines.at(-1).attrs.y,7);
  assert.equal(layout.rows[2].y-separator.y1,14);
  assert.ok(separator.y1<layout.rows[2].y && separator.x2<divider.attrs.x1);
  assert.equal(layout.rows[0].lines.join(''),source.rows[0].text);
  assert.ok(layout.rows[2].y>wider.rows[2].y);
  assert.equal(layout.rows[0].y,layout.rows[1].y);
  const delta=wider.descriptionWidth-layout.descriptionWidth;
  assert.equal(wider.participants[1].x-layout.participants[1].x,delta);
  assert.equal(wider.boundaries[0]-layout.boundaries[0],delta);
  const message=svg.children.find(node=>node.dataset.symbolId==='m');
  assert.equal(stepGuides.get(message)[0].attrs.x2,divider.attrs.x1);
  assert.equal(message.children[0].attrs.x2,layout.participants[1].x);
});

test('long sequence descriptions can be expanded without dropping stored text or message order', () => {
  const source = { participants: [{ id: 'a', name: 'A' }], rows: [
    { kind: 'note', text: 'Complete model description '.repeat(60) },
    { kind: 'message', label: 'Call', source: 'a', destination: 'a' },
  ] };
  const compact = sequenceLayout(source), expanded = sequenceLayout(source, { detailedSteps: true });
  assert.equal(compact.rows[0].text, source.rows[0].text);
  assert.ok(expanded.rows[0].lines.length > compact.rows[0].lines.length);
  assert.ok(expanded.rows[1].y > compact.rows[1].y);
});
