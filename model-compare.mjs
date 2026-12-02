import { isDiagram } from './reader.mjs';

// Prefer stable identities; independently copied models can have different IDs.
// Only use a name match when it is unambiguous on both sides.
function pairs(a, b, key) {
  const byId = new Map(b.map(item => [item.id,item]));
  const used = new Set(), matches = new Map();
  for (const item of a) if (byId.has(item.id)) {
    matches.set(item,byId.get(item.id)); used.add(byId.get(item.id));
  }
  const remaining = Map.groupBy(b.filter(item => !used.has(item)),key);
  for (const [k,left] of Map.groupBy(a.filter(item=>!matches.has(item)),key)) {
    const right = remaining.get(k);
    if (left.length === 1 && right?.length === 1) {
      matches.set(left[0],right[0]); used.add(right[0]);
    }
  }
  return [...a.map(item=>[item,matches.get(item)]), ...b.filter(item=>!used.has(item)).map(item=>[undefined,item])];
}

const symbolName = s => s.target?.name || s.fields['Dictionary Item Name'] || s.fields.Name || s.fields.Type || s.id;
const symbolKey = s => JSON.stringify([s.nativeClass ?? s.fields.Type,symbolName(s)]);
function sequenceSymbolKeys(left,right) {
  const keys=new Map();
  for(const section of ['rows','unplaced']) {
    const sides=[left,right].map(d=>{
      const symbols=new Map(d.symbols.map(s=>[s.id,s]));
      return (d.uml[section]??[]).map(r=>({symbol:symbols.get(r.id),id:r.id,
        key:JSON.stringify([r.kind,r.text??r.label])})).filter(r=>r.symbol);
    });
    const ids=sides.map(rows=>new Set(rows.map(r=>r.id)));
    const counts=sides.map(rows=>Map.groupBy(rows,r=>r.key));
    for(const rows of sides) {
      let anchor='start';
      const occurrences=new Map();
      for(const row of rows) {
        const sharedId=ids.every(side=>side.has(row.id));
        const unique=counts.every(side=>side.get(row.key)?.length===1);
        if(sharedId || unique) {
          anchor=JSON.stringify(sharedId?['id',row.id]:['text',row.key]);
          occurrences.clear();
          keys.set(row.symbol,JSON.stringify([section,anchor]));
        } else {
          const n=(occurrences.get(row.key)??0)+1;
          occurrences.set(row.key,n);
          keys.set(row.symbol,JSON.stringify([section,anchor,row.key,n]));
        }
      }
    }
  }
  return keys;
}
const visual = /position|waypoint|coordinate|colour|color|font|^view|^(width|height|points|bounds|zoom|ishorizontal|hasgradient|hasshadow|usethis|zorder|size)$/i;
const stable = value => JSON.stringify(value, (_,v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);

function symbolRows(symbol, diagram, names) {
  const rows = new Map();
  const add = (label,value) => {
    if (value !== undefined && value !== null) rows.set(label,typeof value==='string'?value:stable(value));
  };
  add('Element',symbolName(symbol));
  for (const [key,value] of Object.entries(symbol.fields)) if (!visual.test(key)) add(key,value);
  add('State actions',symbol.eventActionText);
  const linked = item => names.get(item.id) ?? `${item.type ?? item.nativeClass ?? ''}: ${item.name}`;
  const links = (symbol.relations ?? []).map(r=>`${r.role}: ${linked(r.item)}`).sort();
  if (links.length) add('Links',links);
  if (symbol.endpoints?.length) add('Endpoints',symbol.endpoints.map(linked));
  const fields = (data,exclude) => Object.fromEntries(Object.entries(data).filter(([k])=>!exclude.includes(k)));
  const members = (label,list=[]) => {
    const counts=new Map();
    for (const member of list) {
      const n=(counts.get(member.name) ?? 0)+1; counts.set(member.name,n);
      const prefix=`${label}: ${member.name}${n>1?` (${n})`:''}`;
      add(prefix,member.name);
      for (const [k,v] of Object.entries(fields(member,['target','id','name']))) add(`${prefix} · ${k}`,v);
    }
  };
  const c=diagram.uml?.classes?.find(x=>x.id===symbol.id);
  if (c) {
    add('Class',fields(c,['id','target','name','attributes','operations','signature','home']));
    members('Attribute',c.attributes); members('Operation',c.operations);
  }
  const table=diagram.tableData?.tables?.find(x=>x.id===symbol.id);
  if (table) members('Column',table.columns);
  const edge=diagram.uml?.edges?.find(x=>x.id===symbol.id);
  if (edge?.ends) add('Association ends',edge.ends.map(e=>({...fields(e,['classId','target']),class:e.target?.name})));
  const participant=diagram.uml?.participants?.find(p=>p.id===symbol.id);
  if (participant) add('Participant',participant.name);
  const messages=diagram.uml?.rows?.filter(r=>r.id===symbol.id).concat(diagram.uml.unplaced?.filter(r=>r.id===symbol.id)??[]);
  if (messages?.length===1 && messages[0].kind==='note') add('Step number',messages[0].number);
  if (messages?.length) add('Sequence',messages.map(r=>({...fields(r,['id','stepId','source','destination','participant','target','number','depth']),
    source:names.get(r.source),destination:names.get(r.destination),participant:names.get(r.participant),target:r.target?.name})));
  const relationship=diagram.tableData?.relationships?.find(r=>r.id===symbol.id);
  if (relationship) add('Relationship',{...fields(relationship,['id','master','detail']),master:names.get(relationship.master),detail:names.get(relationship.detail)});
  return rows;
}

export function compareCopies(a,b) {
  const details=[new Map(a.details),new Map(b.details)];
  const diagrams=pairs(a.entries.filter(e=>isDiagram(e.type)),b.entries.filter(e=>isDiagram(e.type)),e=>JSON.stringify([e.type,e.name]));
  const result=[];
  for (const [left,right] of diagrams) {
    const rows=[];
    const diff=(label,x,y)=>{ if(x!==y) rows.push({label,left:x??null,right:y??null}); };
    diff('Diagram',left?.name,right?.name);
    diff('Type',left?.type,right?.type);
    const dl=details[0].get(left?.id), dr=details[1].get(right?.id);
    const diagramLinks=d=>(d?.relations??[]).filter(r=>r.role!=='_Ent2_Diagram_To_Symbol')
      .map(r=>`${r.role}: ${r.item.type} · ${r.item.name}`).sort();
    const oldLinks=diagramLinks(dl), newLinks=diagramLinks(dr);
    if(oldLinks.length!==newLinks.length || oldLinks.some((v,i)=>v!==newLinks[i])) {
      const lines=[];
      let removed=[], added=[];
      const flush=()=>{
        for(let i=0;i<Math.max(removed.length,added.length);i++)
          lines.push({left:removed[i]??null,right:added[i]??null});
        removed=[]; added=[];
      };
      for(let i=0,j=0;i<oldLinks.length || j<newLinks.length;) {
        const x=oldLinks[i], y=newLinks[j];
        if(x===y){flush();i++;j++;}
        else if(y===undefined || (x!==undefined && x<y)){removed.push(x);i++;}
        else {added.push(y);j++;}
      }
      flush();
      rows.push({label:'Diagram links',lines});
    }
    for(const k of new Set([...Object.keys(dl?.attributes??{}),...Object.keys(dr?.attributes??{})]))
      if(!visual.test(k)) diff(k,dl?.attributes[k],dr?.attributes[k]);
    const sequenceKeys=dl?.diagram.uml?.kind==='sequence' && dr?.diagram.uml?.kind==='sequence'
      ? sequenceSymbolKeys(dl.diagram,dr.diagram) : null;
    const symbols=pairs(dl?.diagram.symbols??[],dr?.diagram.symbols??[],s=>sequenceKeys?.get(s)??symbolKey(s));
    const refs=[new Map(),new Map()];
    const labels=symbols.map(([x,y])=>symbolName(y??x));
    const counts=Map.groupBy(labels,label=>label), used=new Map();
    symbols.forEach(([x,y],i)=>{
      const name=labels[i], n=(used.get(name)??0)+1; used.set(name,n);
      if(counts.get(name).length>1) labels[i]=`${name} (${n})`;
      if(x) refs[0].set(x.id,labels[i]); if(y) refs[1].set(y.id,labels[i]);
    });
    const marks=[[],[]];
    for(const [i,[x,y]] of symbols.entries()) {
      const l=x?symbolRows(x,dl.diagram,refs[0]):new Map(), r=y?symbolRows(y,dr.diagram,refs[1]):new Map();
      const changed=[...new Set([...l.keys(),...r.keys()])].filter(key=>l.get(key)!==r.get(key));
      for(const key of changed) diff(`${labels[i]} · ${key}`,l.get(key),r.get(key));
      // SQD back-links also change on unchanged parents and lifelines. Keep
      // those in Text differences; paint only changes to the rendered item.
      if(x && y && [l,r].some(rows=>rows.has('Sequence')||rows.has('Participant')) &&
        !changed.some(k=>k==='Sequence'||k==='Participant'||k==='Type')) {
        if(changed.includes('Step number')) {
          for(const [side,s] of [[0,x],[1,y]]) marks[side].push({id:s.id,numberOnly:true});
        }
        continue;
      }
      if(changed.length) for(const [side,s,d] of [[0,x,dl],[1,y,dr]]) {
        if(!s)continue;
        const c=d.diagram.uml?.classes?.find(v=>v.id===s.id), table=d.diagram.tableData?.tables?.find(v=>v.id===s.id);
        const members=[];
        for(const [prefix,list] of [['Attribute',c?.attributes],['Operation',c?.operations],['Column',table?.columns]]) {
          const counts=new Map();
          for(const m of list??[]) {
            const n=(counts.get(m.name)??0)+1;counts.set(m.name,n);
            const k=`${prefix}: ${m.name}${n>1?` (${n})`:''}`;
            if(changed.some(key=>key===k||key.startsWith(`${k} · `)))members.push(m.target?.id??m.id);
          }
        }
        marks[side].push({id:s.id,whole:!x||!y||changed.some(k=>! /^(Attribute|Operation|Column): /.test(k)),members});
      }
    }
    if(rows.length) result.push({name:right?.name??left.name,type:right?.type??left.type,status:!left?'Added':!right?'Removed':'Changed',rows,
      ids:[left?.id??null,right?.id??null],marks,
      ...(dl?.diagram.uml?.kind==='sequence' && dr?.diagram.uml?.kind==='sequence' ?
        {sequenceAliases:symbols.filter(([x,y])=>x && y && x.id!==y.id).map(([x,y])=>[x.id,y.id])}:{})});
  }
  return result.sort((l,r)=>l.name.localeCompare(r.name));
}
