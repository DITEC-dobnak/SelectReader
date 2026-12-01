import test from 'node:test';
import assert from 'node:assert/strict';
import { tableDiagramData } from '../uml-data.mjs';
import { Diagram, connectorPoints, tableLayout } from '../web/diagram.mjs';
import { Reader } from '../server.mjs';

const item = (id,name,nativeClass) => ({id,name,nativeClass});
const relation = (role,item) => ({role,item});
const table = (id,name,position,fields={}) => ({
  id,nativeClass:'_Ent2_TRDTable',target:item(`table-${id}`,name,'_Ent2_Table'),endpoints:[],relations:[],
  fields:{Type:'TRD::Table',Name:'TRD::Table',Position:position,Width:'600',Height:'300',
    ViewShowColumns:'true',ViewShowColumnKeys:'true',HasGradient:'true',HasShadow:'true',...fields},
});
const relationship = (id,master,detail,fields={}) => ({
  id,nativeClass:'_Ent2_TRDRelationship',target:item(`rel-${id}`,id,'_Ent2_Relationship'),
  fields:{Type:'TRD::Relationship',Name:'TRD::Relationship','Dictionary Item Name':id,...fields},
  endpoints:[{id:detail},{id:master}],
  relations:[relation('_Ent2_EndRelationship_To_Detail',{id:detail}),relation('_Ent2_StartRelationship_To_Master',{id:master})],
});

function mockSvg(t) {
  const node = tag => ({tag,attrs:{},children:[],dataset:{},style:{setProperty(k,v){this[k]=v;}},
    addEventListener(){},setAttribute(k,v){this.attrs[k]=v;},append(...children){this.children.push(...children);},
    replaceChildren(){this.children=[];},classList:{toggle(){}}});
  t.after(()=>{delete globalThis.document;});
  globalThis.document = {createElementNS:(_,tag)=>node(tag),
    createElement:()=>({getContext:()=>({measureText:value=>({width:value.length*22})})})};
  return node('svg');
}

test('table semantics preserve ordered columns, verified keys, qualified names and master/detail cardinalities', async () => {
  const a = table('a','ADDRESS','1593 690'), lookup = table('lookup','COUNTRY','341 1015',{ViewShowColumns:'false'});
  const short = table('short','ADDRESS','2700 690',{ViewShortNameAlways:'true',ViewShowColumns:'false'});
  const edge = relationship('COUNTRY_ADDRESS_FK','lookup','a');
  const pk = item('pk','ADDRESS_ID','_Ent2_Column'), fk = item('fk','COUNTRY_ID','_Ent2_Column');
  const values = new Map([
    [a.target.id,{attributes:{},relations:[relation('_Ent2_Table_To_Column',fk),relation('_Ent2_Table_To_Column',pk),
      relation('_Ent2_Table_To_Container',item('db','APP','_Ent2_Database'))]}],
    [lookup.target.id,{attributes:{},relations:[relation('_Ent2_Table_To_Column',item('hidden','HIDDEN','_Ent2_Column')),
      relation('_Ent2_Table_To_Container',item('model','Model','_Ent2_Model'))]}],
    [short.target.id,{attributes:{},relations:[relation('_Ent2_Table_To_Container',item('db','APP','_Ent2_Database'))]}],
    [pk.id,{attributes:{IsPrime:'true',PhysicalDataType:'UUID',PhysicalPrecision:','},relations:[]}],
    [fk.id,{attributes:{IsPrime:'false',PhysicalDataType:'DECIMAL',PhysicalPrecision:'10,2'},
      relations:[relation('_Ent2_ForeignColumn_To_JoinColumn',item('join','Join','_Ent2_JoinColumn'))]}],
    [edge.target.id,{attributes:{MasterMultiplicityUML:'0..1',DetailMultiplicityUML:'*'},relations:[]}],
  ]);
  const read = async target => {
    assert.ok(values.has(target.id),`Unexpected read of ${target.id}`);
    return values.get(target.id);
  };
  const ordered = async (target,role,cls) => {
    assert.equal(target.id,a.target.id);
    assert.equal(role,'_Ent2_Table_To_Column');
    assert.equal(cls,'_Ent2_Column');
    return [pk,fk];
  };
  const data = await tableDiagramData([a,lookup,short,edge],read,ordered);
  assert.deepEqual(data.tables.map(t=>t.name),['APP.ADDRESS','COUNTRY','ADDRESS']);
  assert.deepEqual(data.tables[0].columns.map(c=>[c.name,c.primary,c.foreign,c.type]),
    [['ADDRESS_ID',true,false,'UUID'],['COUNTRY_ID',false,true,'DECIMAL(10,2)']]);
  assert.equal(data.tables[1].columns.length,0);
  assert.deepEqual(data.relationships,[{id:edge.id,master:'lookup',detail:'a',masterMultiplicity:'0..1',detailMultiplicity:'*'}]);
  await assert.rejects(tableDiagramData([a],read,async()=>[pk,pk]),/column ordering/);
  values.get(edge.target.id).attributes.MasterMultiplicityUML = '';
  await assert.rejects(tableDiagramData([edge],read,ordered),/verified endpoints or multiplicities/);
});

test('table routes preserve saved bends and clip to content-sized borders using semantic endpoint order', t => {
  mockSvg(t);
  const a = table('a','ADDRESS','1593 690');
  const lookup = table('lookup','COUNTRY','341 1015',{ViewShowColumns:'false'});
  const data = {tables:[{id:'a',name:'APP.ADDRESS',columns:Array.from({length:14},(_,i)=>({name:`COLUMN_${i}`}))},
    {id:'lookup',name:'CC.COUNTRY',columns:[]}],relationships:[]};
  const straight = relationship('straight','lookup','a');
  const bent = relationship('bent','lookup','a',{Waypoints:'1005 1068'});
  const symbols = tableLayout([a,lookup],data);
  assert.deepEqual([symbols[0].geometry.x,symbols[0].geometry.y],[1593,690]);
  assert.ok(symbols[0].geometry.height>800);
  assert.equal(symbols[1].geometry.height,120);
  const closePoints = (actual,expected) => {
    assert.equal(actual.length,expected.length);
    actual.forEach((point,i)=>point.forEach((value,j)=>assert.ok(Math.abs(value-expected[i][j])<1e-8)));
  };
  closePoints(connectorPoints(straight,symbols),[[591,1075],[1593,1075]]);
  closePoints(connectorPoints(bent,symbols),[[591,1068],[1005,1068],[1593,1068]]);
  const loop = connectorPoints(relationship('self','a','a'),symbols);
  assert.equal(loop.length,4);
  assert.ok(loop[1][0]>symbols[0].geometry.x+symbols[0].geometry.width);
  assert.equal(connectorPoints({...bent,fields:{...bent.fields,Waypoints:'1 2 3'}},symbols),null);
  assert.throws(()=>tableLayout([a],{tables:[]}),/missing table details/);
});

test('CC CC keeps both DRUH_SASZ relationships on their master instead of routing through TYP_SASZ', t => {
  mockSvg(t);
  const symbols = [
    table('type','C_TYP_SASZ','1427 182'),
    table('kind','C_DRUH_SASZ','2129 191'),
    table('type-detail','C_TYP_SASZ_D','1265 692'),
    table('kind-detail','C_DRUH_SASZ_D','2651 653'),
  ];
  const data = {tables:symbols.map((symbol,i)=>({
    id:symbol.id,name:symbol.target.name,
    columns:Array.from({length:[1,1,22,21][i]},()=>({name:i<2 ? 'INTERNY_KOD' : 'DOPLNKOVA_INFORMACIA_SKRATENA'})),
  }))};
  const placed = tableLayout(symbols,data);
  const [type,kind,typeDetail,kindDetail] = placed.map(s=>s.geometry);
  const links = [
    relationship('TYP_SASZ_D_FK','type','type-detail'),
    relationship('DRUH_SASZ_TYP_SASZ_FK','kind','type-detail'),
    relationship('DRUH_SASZ_D_FK','kind','kind-detail'),
  ];
  const routes = links.map(link=>connectorPoints(link,placed));
  assert.ok(routes.every(route=>route?.length===2));
  const diagonal = routes[1];
  assert.ok(diagonal.every(point=>point[1]>type.y+type.height));
  assert.ok(diagonal[0][0]>=kind.x && diagonal[0][0]<=kind.x+30);
  assert.ok(diagonal[0][1]>=kind.y+kind.height-30);
  assert.ok(diagonal[1][0]>=typeDetail.x+typeDetail.width-60);
  assert.ok(diagonal[1][1]<=typeDetail.y+30);
  assert.ok(routes[2][0][0]>kind.x+kind.width*.75);
  assert.ok(Math.abs(routes[2][0][1]-kind.y-kind.height)<1e-8);
  assert.ok(routes[2][1][0]>=kindDetail.x-1e-8);
  assert.ok(routes[0][0][0]>=type.x && routes[0][0][0]<=type.x+type.width);
});

test('table rendering shows column keys, signatures, shadows and correctly oriented crow-foot markers', t => {
  const svg = mockSvg(t), notice = {textContent:''};
  const a = table('a','ADDRESS','1500 500',{ViewShowColumnSignature:'true'});
  const lookup = table('lookup','COUNTRY','100 600',{ViewShowColumns:'false'});
  const edge = relationship('COUNTRY_ADDRESS_FK','lookup','a');
  const data = {symbols:[a,lookup,edge],tableData:{tables:[
    {id:'a',name:'APP.ADDRESS',columns:[
      {name:'ADDRESS_ID',primary:true,type:'UUID',target:{id:'column-pk'}},
      {name:'COUNTRY_ID',foreign:true,type:'NUMBER'},
    ]},{id:'lookup',name:'CC.COUNTRY',columns:[]},
  ],relationships:[{id:edge.id,master:'lookup',detail:'a',masterMultiplicity:'0..1',detailMultiplicity:'*'}]}};
  const view = {svg,notice,container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  Diagram.prototype.render.call(view,data);
  const nodes = svg.children.filter(n=>n.attrs.class==='symbol graphics-symbol table-symbol');
  assert.equal(nodes.length,2);
  const rows = nodes[0].children.filter(n=>n.attrs.class==='table-column');
  assert.equal(rows[0].dataset.target,'column-pk');
  assert.equal(rows[0].children[0].textContent,'pk ');
  assert.equal(rows[0].children[1].textContent,'ADDRESS_ID: UUID');
  assert.equal(rows[0].children[1].attrs['text-decoration'],'underline');
  assert.equal(rows[1].children[0].textContent,'fk ');
  assert.ok(nodes[0].children.some(n=>n.attrs.class==='graphics-divider'));
  assert.ok(nodes[0].children.some(n=>n.attrs.class==='graphics-shadow'));
  assert.ok(nodes[0].children.some(n=>n.tag==='defs'));
  assert.equal(nodes[1].children.some(n=>n.attrs.class==='graphics-divider'),false);
  const edges = svg.children[0].children;
  assert.equal(edges.filter(n=>n.tag==='polyline' && n.attrs.class==='edge').length,1);
  assert.equal(edges.filter(n=>n.attrs.class==='connection-hit').length,1);
  const circles = edges.filter(n=>n.attrs.class==='edge table-optionality');
  assert.equal(circles.length,2);
  assert.ok(circles.every(n=>n.attrs['data-connection']===edge.id));
  assert.ok(Math.abs(circles[0].attrs.cx-398)<1e-8);
  assert.ok(Math.abs(circles[1].attrs.cx-1452)<1e-8);
  const crow = edges.find(n=>n.attrs.class==='edge table-cardinality' && n.attrs.d.split('L').length===4);
  assert.ok(crow);
  assert.ok(Math.abs(Number(crow.attrs.d.match(/L (\S+)/)[1])-1470)<1e-8);
  assert.equal(svg.children.at(-1).children[0].children[0].textContent,edge.target.name);
  assert.equal(svg.children.at(-1).children[0].attrs['data-connection'],edge.id);
  assert.equal(notice.textContent,'');
  a.fields.ViewShowColumnKeys = 'false';
  a.fields.ViewShowColumnSignature = 'false';
  edge.fields.ViewShowName = 'false';
  Diagram.prototype.render.call(view,data);
  const row = svg.children[1].children.find(n=>n.attrs.class==='table-column');
  assert.equal(row.children.length,1);
  assert.equal(row.children[0].textContent,'ADDRESS_ID');
  assert.equal(svg.children.at(-1).children.length,0);
});

test('CC CC vertical relationship captions use line-local offsets and stay in the gap above their detail tables', t => {
  const svg = mockSvg(t);
  const cases = [
    ['HL_SKUPINA_ODB_VZDEL_SKOV','1218 5344','1147 5777',19,'4 1 3183 0 354'],
    ['SKUPINA_ODB_VZDEL_SKOV','2459 5308','2347 5846',20,'4 1 2134 0 350'],
    ['ODBOR_VZDELANIA_SKOV','3655 5218','3570 5868',20,'4 1 2006 0 318'],
  ];
  const symbols = [], tables = [], relationships = [];
  for (const [name,masterPosition,detailPosition,count,placement] of cases) {
    const master = table(name,`C_${name}`,masterPosition);
    const detail = table(`${name}_D`,`C_${name}_D`,detailPosition);
    const edge = relationship(`${name}_D_FK`,master.id,detail.id,{NamePositionData:placement});
    symbols.push(master,detail,edge);
    tables.push({id:master.id,name:master.target.name,columns:[{name:'INTERNY_KOD',primary:true}]},
      {id:detail.id,name:`CC.${detail.target.name}`,columns:Array.from({length:count},()=>({name:'INTERNY_KOD'}))});
    relationships.push({id:edge.id,master:master.id,detail:detail.id,masterMultiplicity:'1',detailMultiplicity:'*'});
  }
  const tableData = {tables,relationships}, placed = tableLayout(symbols,tableData);
  const view = {svg,notice:{textContent:''},container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  Diagram.prototype.render.call(view,{symbols,tableData});
  const captions = svg.children.at(-1).children;
  assert.equal(captions.length,3);
  for (const [index,[name]] of cases.entries()) {
    const caption = captions[index], master = placed.find(s=>s.id===name).geometry;
    const detail = placed.find(s=>s.id===`${name}_D`).geometry;
    const points = connectorPoints(symbols.find(s=>s.id===`${name}_D_FK`),placed);
    const width = caption.children[0].textContent.length*22;
    const left = caption.attrs.x-(caption.attrs['text-anchor']==='end' ? width : 0);
    assert.ok(caption.attrs.y-40>master.y+master.height,name);
    assert.ok(caption.attrs.y+4<detail.y,name);
    assert.ok(left<points[0][0] && left+width>points[0][0],name);
  }
});

test('database views load their own ordered columns and render quoted names in full-height view boxes', async t => {
  const svg = mockSvg(t);
  const symbol = {...table('view','C_RFO_KRAJ_D','464 6972'),nativeClass:'_Ent2_TRDView',
    target:item('view-target','C_RFO_KRAJ_D','_Ent2_View')};
  const alias = item('alias','RFO_KRAJ_D_ID','_Ent2_ViewColumn');
  const quoted = item('quoted','"INTERNY_KOD"','_Ent2_ViewColumn');
  const values = new Map([
    [symbol.target.id,{attributes:{},relations:[
      relation('_Ent2_View_To_ViewColumn',quoted),relation('_Ent2_View_To_ViewColumn',alias),
      relation('_Ent2_View_To_Container',item('database','RIS2','_Ent2_Database')),
    ]}],
    [alias.id,{attributes:{Expression:'"RFO_UZEMNY_CELOK_D_ID"'},relations:[]}],
    [quoted.id,{attributes:{Expression:''},relations:[]}],
  ]);
  const read = async target=>{assert.ok(values.has(target.id));return values.get(target.id);};
  const ordered = async (target,role,cls)=>{
    assert.equal(target,symbol.target);
    assert.equal(role,'_Ent2_View_To_ViewColumn');
    assert.equal(cls,'_Ent2_ViewColumn');
    return [alias,quoted];
  };
  const tableData = await tableDiagramData([symbol],read,ordered);
  assert.equal(tableData.tables[0].name,'RIS2.C_RFO_KRAJ_D');
  assert.deepEqual(tableData.tables[0].columns.map(c=>[c.name,c.primary,c.foreign]),
    [['RFO_KRAJ_D_ID',false,false],['"INTERNY_KOD"',false,false]]);
  await assert.rejects(tableDiagramData([symbol],read,async()=>[alias,alias]),/view column ordering/);
  const view = {svg,notice:{textContent:''},container:{dispatchEvent(){}},traceAssociation(){},clearLabels(){},fit(){}};
  Diagram.prototype.render.call(view,{symbols:[symbol],tableData});
  const group = svg.children.find(n=>n.attrs.class==='symbol graphics-symbol table-symbol table-view');
  assert.ok(group);
  assert.equal(group.attrs['aria-label'],'RIS2.C_RFO_KRAJ_D');
  const rows = group.children.filter(n=>n.attrs.class==='table-column');
  assert.deepEqual(rows.map(row=>row.children[0].textContent),['RFO_KRAJ_D_ID','"INTERNY_KOD"']);
  assert.equal(rows[1].dataset.target,quoted.id);
  assert.ok(rows.every(row=>row.children.length===1 && !row.children[0].attrs['text-decoration']));
  assert.equal(group.children.find(n=>n.attrs.class==='graphics-shape').attrs.height,252);
  assert.equal(view.notice.textContent,'');
  symbol.fields.ViewShowColumnSignature='true';
  Diagram.prototype.render.call(view,{symbols:[symbol],tableData});
  assert.equal(svg.children[1].children.find(n=>n.attrs.class==='table-column').children[0].textContent,
    'RFO_KRAJ_D_ID = "RFO_UZEMNY_CELOK_D_ID"');
  symbol.fields.ViewShowColumns='false';
  const hidden = await tableDiagramData([symbol],read,assert.fail);
  assert.deepEqual(hidden.tables[0].columns,[]);
  Diagram.prototype.render.call(view,{symbols:[symbol],tableData:{tables:[],relationships:[]}});
  assert.match(view.notice.textContent,/lacks database view columns/);
});

test('online table caches upgrade once, persist semantic data and index navigable columns', async () => {
  let saved, calls = 0;
  const reader = new Reader({save:async snapshot=>{saved=snapshot;}});
  const entry = item('diagram','Tables','_Ent2_TableRelationshipsDiagram');
  const old = {id:entry.id,attributes:{},relations:[],diagram:{symbols:[]}};
  reader.entries.set(entry.id,entry);
  reader.details.set(entry.id,old);
  reader.offline = false;
  const column = item('column','ID','_Ent2_Column');
  reader.detailLoader = async () => {
    calls++;
    return {...old,diagram:{symbols:[],tableData:{tables:[{id:'table',columns:[{target:column}]}],relationships:[]}}};
  };
  const loaded = await reader.detail(entry.id);
  assert.ok(loaded.diagram.tableData);
  assert.equal(reader.entries.get(column.id),column);
  assert.ok(new Map(saved.details).get(entry.id).diagram.tableData);
  assert.equal((await reader.detail(entry.id)).cached,true);
  assert.equal(calls,1);
  reader.details.set(entry.id,old);
  reader.offline = true;
  assert.equal((await reader.detail(entry.id)).cached,true);
  assert.equal(calls,1);
});

test('old table caches missing database views refresh online while remaining readable offline', async () => {
  let calls=0;
  const reader = new Reader({save:async()=>{}});
  const entry=item('diagram','CC RFO','_Ent2_TableRelationshipsDiagram');
  const symbol={...table('view','C_RFO_KRAJ_D','464 6972'),nativeClass:'_Ent2_TRDView'};
  const old={id:entry.id,attributes:{},relations:[],diagram:{symbols:[symbol],tableData:{tables:[],relationships:[]}}};
  reader.entries.set(entry.id,entry);
  reader.details.set(entry.id,old);
  reader.detailLoader=async()=>{
    calls++;
    return {...old,diagram:{...old.diagram,tableData:{tables:[{id:symbol.id,columns:[]}],relationships:[]}}};
  };
  assert.equal((await reader.detail(entry.id)).cached,true);
  assert.equal(calls,0);
  reader.offline=false;
  assert.equal((await reader.detail(entry.id)).diagram.tableData.tables.length,1);
  assert.equal((await reader.detail(entry.id)).cached,true);
  assert.equal(calls,1);
});
