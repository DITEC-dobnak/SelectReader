import { descriptionText, renderUml, sequenceLayout, sequenceWidth } from './uml.mjs';

const NS = 'http://www.w3.org/2000/svg';
const normalized = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function textMatches(text, query) {
  const needle = normalized(query).replace(/\s+/g, '');
  if (!needle) return [];
  let value = '', offsets = [], ends = [], index = 0;
  for (const character of text) {
    const part = /\s/u.test(character) ? '' : normalized(character);
    value += part;
    for (let i = 0; i < part.length; i++) {
      offsets.push(index);
      ends.push(index + character.length - 1);
    }
    index += character.length;
  }
  const matches = [];
  for (let from = 0, index; (index = value.indexOf(needle, from)) !== -1; from = index + needle.length)
    matches.push([offsets[index], ends[index + needle.length - 1]]);
  return matches;
}

export function numbers(value) {
  return (String(value ?? '').match(/[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number).filter(Number.isFinite);
}

export function geometry(symbol) {
  const position = numbers(symbol.fields.Position);
  const width = numbers(symbol.fields.Width)[0];
  const height = numbers(symbol.fields.Height)[0];
  if (position.length < 2) return null;
  const points = [];
  for (let index = 0; index + 1 < position.length; index += 2) points.push([position[index], position[index + 1]]);
  return { x: position[0], y: position[1], width, height, points };
}

const bpmnHeader = 60;
const bpmnContainer = symbol => /^_Ent2_BPMN(?:Pool|Lane)$/.test(symbol.nativeClass ?? '');
const bpmnFlow = symbol => /^_Ent2_BPMN(?:SequenceFlow|MessageFlow|Association)$/.test(symbol.nativeClass ?? '');
const graphicsSymbol = symbol => ['_Ent2_Form','_Ent2_UserControl'].includes(symbol.nativeClass);
const formHeader = 60;
const stateSymbol = symbol => /^_Ent2_SD(?:CompositeState|BasicState|State)$/.test(symbol.nativeClass ?? '');
const stateStart = symbol => symbol.nativeClass === '_Ent2_SDStartState';
const stateResult = symbol => symbol.nativeClass === '_Ent2_SDResultState';
const stateRegion = symbol => symbol.nativeClass === '_Ent2_SDConcurrentState';
const stateContainer = symbol => stateSymbol(symbol) && symbol.fields.StateSymbolType === '2';
const stateBar = symbol => symbol.nativeClass === '_Ent2_SDSynchronizationBar';
const stateHeader = 60;
const tableSymbol = symbol => ['_Ent2_TRDTable','_Ent2_TRDView'].includes(symbol.nativeClass);
const tableRelationship = symbol => symbol.nativeClass === '_Ent2_TRDRelationship';
const tableHeader = 120, tableRow = 58;

export function tableColumnLabel(column, fields) {
  if (fields.ViewShowColumnSignature === 'true' && column.expression) return `${column.name} = ${column.expression}`;
  return `${column.name}${fields.ViewShowColumnSignature === 'true' && column.type ? `: ${column.type}` : ''}`;
}

export function tableLayout(symbols, data) {
  const tables = new Map(data.tables.map(table => [table.id, table]));
  const context = document.createElement('canvas').getContext('2d');
  context.font = '40px Arial';
  return symbols.map(symbol => {
    let g = geometry(symbol);
    if (!tableSymbol(symbol)) return {...symbol,geometry:g};
    const table = tables.get(symbol.id);
    if (!table && symbol.nativeClass === '_Ent2_TRDView') return {...symbol,geometry:g};
    if (!table) throw new Error('Table diagram is missing table details. Refresh the diagram.');
    const columns = symbol.fields.ViewShowColumns === 'false' ? [] : table.columns;
    const widths = columns.map(column => context.measureText(tableColumnLabel(column,symbol.fields)).width +
      (symbol.fields.ViewShowColumnKeys !== 'false' && (column.primary || column.foreign) ? column.primary && column.foreign ? 112 : 56 : 0));
    const width = Math.max(columns.length ? 600 : 250,context.measureText(table.name).width+24,...widths.map(width=>width+24));
    if (g) g = {...g,width,height:tableHeader+(columns.length ? columns.length*tableRow+16 : 0)};
    return {...symbol,table:{...table,columns},geometry:g};
  });
}

export function stateLayout(symbols, relations = []) {
  const owner = relations.find(relation=>relation.role === '_Ent2_StateDiagram_To_ParentSD')?.item;
  const result = symbols.map(symbol=>{
    if (!stateSymbol(symbol) && !stateStart(symbol) && !stateResult(symbol) && !stateRegion(symbol) && symbol.nativeClass !== '_Ent2_SDParent')
      return {...symbol,geometry:geometry(symbol)};
    let g = geometry(symbol), target = symbol.target;
    if (symbol.nativeClass === '_Ent2_SDParent') {
      target = owner;
      if (g && target?.name) {
        const layout = diagramTextLayout(target.name,Infinity,'Arial, sans-serif','bold');
        g = {...g,x:g.x+60,y:g.y+60,width:layout.width,height:50};
      } else g = null;
    } else if (stateSymbol(symbol) || stateStart(symbol) || stateResult(symbol) || stateRegion(symbol)) {
      target ??= symbol.relations?.find(relation=>relation.role === '_Ent2_SDBasicState_To_State')?.item;
      const name = target?.name ?? symbol.fields['Dictionary Item Name'];
      if (g && name) {
        if (stateStart(symbol)) g = {...g,x:g.x-15,y:g.y-15,width:30,height:30};
        else if (stateResult(symbol)) g = {...g,x:g.x-22.5,y:g.y-22.5,width:45,height:45};
        else if (stateContainer(symbol)) g = {...g,height:g.height+stateHeader};
        else if (!stateRegion(symbol) && (!symbol.fields.StateSymbolType || symbol.fields.StateSymbolType === '0')) {
          const layout = diagramTextLayout(name,Infinity,'Arial, sans-serif');
          g = {...g,width:Math.max(250,layout.width+12),height:80+(layout.lines.length-1)*44};
        }
      } else g = null;
    }
    return {...symbol,target,fields:{...symbol.fields,...(target?.name ? {'Dictionary Item Name':target.name} : {})},geometry:g};
  });
  const byId = new Map(result.map(symbol=>[symbol.id,symbol])), placed = new Set(), visiting = new Set();
  const place = symbol=>{
    if (placed.has(symbol.id)) return symbol.geometry;
    if (visiting.has(symbol.id)) return null;
    visiting.add(symbol.id);
    const role = stateRegion(symbol) ? '_Ent2_ChildConcurrentState_To_ParentCompositeState'
      : '_Ent2_SDCompositeState_To_ParentConcurrentState';
    const parentId = symbol.relations?.find(relation=>relation.role===role)?.item.id;
    if (parentId) {
      const parent = byId.get(parentId), frame = parent && place(parent);
      if (!frame || !symbol.geometry) symbol.geometry = null;
      else if (stateRegion(symbol)) {
        const regions = parent.relations.filter(relation=>relation.role==='_Ent2_ParentCompositeState_To_ChildConcurrentState');
        const index = regions.findIndex(relation=>relation.item.id===symbol.id);
        const previous = regions.slice(0,index).map(relation=>byId.get(relation.item.id));
        if (index < 0 || previous.some(region=>!region?.geometry)) symbol.geometry = null;
        else symbol.geometry = {...symbol.geometry,x:frame.x,
          y:frame.y+stateHeader+previous.reduce((height,region)=>height+Number(region.fields.Height),0),
          width:frame.width,firstRegion:index===0};
      } else symbol.geometry = {...symbol.geometry,x:symbol.geometry.x+frame.x,y:symbol.geometry.y+frame.y};
    }
    visiting.delete(symbol.id);
    placed.add(symbol.id);
    return symbol.geometry;
  };
  for (const symbol of result) place(symbol);
  for (const bar of result.filter(stateBar)) {
    const linked = result.filter(symbol=>symbol.nativeClass==='_Ent2_SDTransition' &&
      symbol.relations?.some(relation=>relation.item.id===bar.id));
    const nested = linked.some(symbol=>symbol.relations?.some(relation=>
      byId.get(relation.item.id)?.relations?.some(parent=>parent.role==='_Ent2_SDCompositeState_To_ParentConcurrentState')));
    if (nested && bar.geometry) bar.geometry = {...bar.geometry,y:bar.geometry.y+stateHeader};
  }
  return result;
}

export function graphicsLayout(symbols) {
  const byId = new Map(symbols.map(symbol=>[symbol.id,symbol]));
  return symbols.map(symbol=>{
    let g = geometry(symbol);
    if (g && symbol.nativeClass === '_Ent2_Form') g = {...g,height:g.height+formHeader};
    else if (g && symbol.nativeClass === '_Ent2_UserControl') {
      const parentLink = symbol.relations?.find(relation=>relation.role === '_Ent2_UserControl_To_Form');
      if (parentLink) {
        const parent = byId.get(parentLink.item.id), frame = parent && geometry(parent);
        g = frame && parent.nativeClass === '_Ent2_Form'
          ? {...g,x:g.x+frame.x,y:g.y+frame.y+formHeader} : null;
      }
    }
    return {...symbol,geometry:g};
  });
}

export function bpmnLayout(symbols) {
  const byId = new Map(symbols.map(symbol => [symbol.id, symbol])), placed = new Map(), visiting = new Set();
  const place = symbol => {
    if (placed.has(symbol.id)) return placed.get(symbol.id);
    if (visiting.has(symbol.id)) return null;
    visiting.add(symbol.id);
    const stored = geometry(symbol);
    let g = stored && {...stored, verticalHeader:symbol.fields.IsHorizontal === 'false'};
    const parentLink = symbol.relations?.find(relation =>
      /_To_BPMNContainerNode$|^_Ent2_BPMNLane_To_BPMNPool$/.test(relation.role));
    if (g && parentLink) {
      const parent = byId.get(parentLink.item.id), parentGeometry = parent && place(parent);
      if (!parentGeometry) g = null;
      else {
        const content = symbol.nativeClass !== '_Ent2_BPMNLane' && bpmnContainer(parent);
        const vertical = parent.fields.IsHorizontal === 'false';
        g = {...g, x:g.x + parentGeometry.x + (content && vertical ? bpmnHeader : 0),
          y:g.y + parentGeometry.y + (content && !vertical ? bpmnHeader : 0),
          verticalHeader:parentGeometry.verticalHeader};
      }
    }
    if (g) {
      // SA's fixed BPMN markers do not use the generic Width/Height attributes.
      if (/_BPMN(?:Start|Intermediate|End)Event$/.test(symbol.nativeClass))
        g = {...g, x:g.x+15, y:g.y+15, width:90, height:90};
      else if (symbol.nativeClass === '_Ent2_BPMNGateway')
        g = {...g, x:g.x-60, y:g.y-60, width:120, height:120};
      else if (symbol.nativeClass === '_Ent2_BPMNArtefact')
        g = {...g, x:g.x-45, y:g.y-60, width:90, height:120};
    }
    visiting.delete(symbol.id);
    placed.set(symbol.id,g);
    return g;
  };
  return symbols.map(symbol => ({...symbol, geometry:place(symbol)}));
}

export function connectorPoints(symbol, symbols) {
  const stored = geometry(symbol);
  const useCase = /^_Ent2_UCD.*Flow$/.test(symbol.nativeClass ?? '');
  const bpmn = bpmnFlow(symbol);
  const state = symbol.nativeClass === '_Ent2_SDTransition';
  const noteLink = symbol.nativeClass === '_Ent2_NoteLink';
  const table = tableRelationship(symbol);
  if (stored?.points.length >= 2 && !useCase && !bpmn && !state && !noteLink && !table) return stored.points;
  const ends = noteLink ? ['_Ent2_AttachedNoteLink_To_Symbol','_Ent2_NoteLink_To_Note']
    .map(role=>symbol.relations?.find(relation=>relation.role===role)?.item)
    : table ? ['_Ent2_StartRelationship_To_Master','_Ent2_EndRelationship_To_Detail']
      .map(role=>symbol.relations?.find(relation=>relation.role===role)?.item)
    : state ? [['_Ent2_From_To_Start','_Ent2_From_To_SynchronizationBarStart'],
      ['_Ent2_To_To_End','_Ent2_To_To_SynchronizationBarEnd']]
      .map(roles=>symbol.relations?.find(relation=>roles.includes(relation.role))?.item)
    : useCase || bpmn ? ['Start', 'End'].map(end =>
    symbol.relations?.find(relation => bpmn ? relation.role === `_Ent2_${end}Link_To_${end}Node`
      : new RegExp(`Flow${end}_To_`).test(relation.role))?.item) : [];
  const endpoints = (ends.every(Boolean) && ends.length ? ends : symbol.endpoints)
    .map(endpoint => symbols.find(candidate => candidate.id === endpoint.id)).filter(Boolean);
  if (noteLink && endpoints[0]?.nativeClass === '_Ent2_SDTransition')
    return transitionNotePoints(symbol,endpoints,symbols);
  if (stored?.points.length >= 2) {
    if (endpoints.length < 2) return noteLink || state || table ? null : stored.points;
    return clipConnector(stored.points, endpoints);
  }
  if (endpoints.length < 2) return null;
  const [a, b] = endpoints.slice(0, 2).map(endpoint => 'geometry' in endpoint ? endpoint.geometry : geometry(endpoint));
  if (!a || !b || !(a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0)) return null;
  const waypoints = numbers(symbol.fields.Waypoints);
  if (waypoints.length % 2) return null;
  if (bpmn) return bpmnConnector(symbol, endpoints, a, b, waypoints);
  if (state) return stateConnector(symbol,endpoints,a,b,waypoints,symbols);
  if (table) return tableConnector(endpoints,a,b,waypoints);
  const points = [[a.x + a.width / 2, a.y + a.height / 2]];
  for (let index = 0; index < waypoints.length; index += 2) points.push(waypoints.slice(index, index + 2));
  points.push([b.x + b.width / 2, b.y + b.height / 2]);
  return useCase || noteLink ? clipConnector(points, endpoints) : points;
}

function transitionNotePoints(symbol, endpoints, symbols) {
  const [transition,note] = endpoints, g = note && ('geometry' in note ? note.geometry : geometry(note));
  if (!g || !(g.width > 0 && g.height > 0)) return null;
  const route = connectorPoints(transition,symbols), stored = numbers(symbol.fields.Waypoints);
  if (!route || stored.length%2) return null;
  const center = [g.x+g.width/2,g.y+g.height/2], bends = [];
  for (let i=0;i<stored.length;i+=2) bends.push(stored.slice(i,i+2));
  const closest = reference => {
    let best;
    for (let i=1;i<route.length;i++) {
      const a = route[i-1], b = route[i], dx = b[0]-a[0], dy = b[1]-a[1], length = dx*dx+dy*dy;
      const t = length ? Math.max(0,Math.min(1,((reference[0]-a[0])*dx+(reference[1]-a[1])*dy)/length)) : 0;
      const point = [a[0]+dx*t,a[1]+dy*t], distance = Math.hypot(point[0]-reference[0],point[1]-reference[1]);
      if (!best || distance < best.distance) best = {point,distance};
    }
    return best;
  };
  let anchor;
  if (bends.length) {
    const first = closest(bends[0]), last = closest(bends.at(-1));
    if (last.distance < first.distance) bends.reverse();
    anchor = (last.distance < first.distance ? last : first).point;
  } else {
    anchor = route.slice(1).map((point,i)=>[(point[0]+route[i][0])/2,(point[1]+route[i][1])/2])
      .sort((a,b)=>Math.hypot(a[0]-center[0],a[1]-center[1])-Math.hypot(b[0]-center[0],b[1]-center[1]))[0];
  }
  const previous = bends.at(-1) ?? anchor;
  const port = previous[0]>=g.x && previous[0]<=g.x+g.width ? [previous[0],center[1]]
    : previous[1]>=g.y && previous[1]<=g.y+g.height ? [center[0],previous[1]] : center;
  return clipConnector([anchor,...bends,port],[
    {fields:{},geometry:{x:anchor[0],y:anchor[1],width:0,height:0}},note]);
}

function tableConnector(endpoints, a, b, waypoints) {
  const center = g => [g.x+g.width/2,g.y+g.height/2];
  const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
  let points;
  if (waypoints.length) {
    const bends = [];
    for (let i=0;i<waypoints.length;i+=2) bends.push(waypoints.slice(i,i+2));
    const attach = (g,p) => p[0] < g.x || p[0] > g.x+g.width
      ? [g.x+g.width/2,clamp(p[1],g.y+30,g.y+g.height-30)]
      : [clamp(p[0],g.x+30,g.x+g.width-30),g.y+g.height/2];
    points = [attach(a,bends[0]),...bends,attach(b,bends.at(-1))];
  } else if (endpoints[0].id === endpoints[1].id) {
    points = [[a.x+a.width,a.y+a.height*.3],[a.x+a.width+120,a.y+a.height*.3],
      [a.x+a.width+120,a.y+a.height*.7],[a.x+a.width,a.y+a.height*.7]];
  } else {
    const top = Math.max(a.y,b.y), bottom = Math.min(a.y+a.height,b.y+b.height);
    const left = Math.max(a.x,b.x), right = Math.min(a.x+a.width,b.x+b.width);
    if (top < bottom && (a.x+a.width <= b.x || b.x+b.width <= a.x)) {
      const y = clamp(center(a.height <= b.height ? a : b)[1],top+1,bottom-1);
      points = [[center(a)[0],y],[center(b)[0],y]];
    } else if (left < right && (a.y+a.height <= b.y || b.y+b.height <= a.y)) {
      const x = clamp(center(a.width <= b.width ? a : b)[0],left+1,right-1);
      points = [[x,center(a)[1]],[x,center(b)[1]]];
    } else {
      const facing = (g,other) => [
        clamp(center(other)[0],g.x+30,g.x+g.width-30),
        clamp(center(other)[1],g.y+30,g.y+g.height-30),
      ];
      points = [facing(a,b),facing(b,a)];
    }
  }
  const clipped = clipConnector(points,endpoints);
  return clipped?.filter((point,i) => !i || point[0] !== clipped[i-1][0] || point[1] !== clipped[i-1][1]) ?? null;
}

function stateConnector(symbol, endpoints, a, b, waypoints, symbols) {
  const center = g=>[g.x+g.width/2,g.y+g.height/2];
  const [start,end] = endpoints, from = center(a), to = center(b);
  let points = [from,to];
  if (waypoints.length) {
    const bends = [];
    const nested = endpoints.every(endpoint=>endpoint.relations?.some(relation=>
      relation.role==='_Ent2_SDCompositeState_To_ParentConcurrentState'));
    for (let i=0;i<waypoints.length;i+=2) bends.push([waypoints[i],waypoints[i+1]+(nested ? stateHeader : 0)]);
    const align = (g,point)=>{
      if (point[0] >= g.x && point[0] <= g.x+g.width) return [point[0],g.y+g.height/2];
      if (point[1] >= g.y && point[1] <= g.y+g.height) return [g.x+g.width/2,point[1]];
      return center(g);
    };
    points = [align(a,bends[0]),...bends,align(b,bends.at(-1))];
  } else {
    const reverse = symbols.some(candidate=>candidate.id !== symbol.id && candidate.nativeClass === '_Ent2_SDTransition' &&
      !candidate.fields.Waypoints?.trim() && !(geometry(candidate)?.points.length >= 2) &&
      candidate.relations?.some(r=>r.role === '_Ent2_From_To_Start' && r.item.id === end.id) &&
      candidate.relations?.some(r=>r.role === '_Ent2_To_To_End' && r.item.id === start.id));
    const left = Math.max(a.x,b.x), right = Math.min(a.x+a.width,b.x+b.width);
    const top = Math.max(a.y,b.y), bottom = Math.min(a.y+a.height,b.y+b.height);
    if (left < right && (a.y+a.height <= b.y || b.y+b.height <= a.y)) {
      const x = reverse ? left+(right-left)*(from[1] < to[1] ? .25 : .75)
        : Math.max(left,Math.min(right,to[0]));
      points = [[x,from[1]],[x,to[1]]];
    } else if (top < bottom && (a.x+a.width <= b.x || b.x+b.width <= a.x)) {
      const y = reverse ? top+(bottom-top)*(from[0] < to[0] ? .65 : .35)
        : Math.max(top,Math.min(bottom,from[1]));
      points = [[from[0],y],[to[0],y]];
    } else if (stateStart(start)) {
      const x = Math.max(b.x+24,Math.min(b.x+b.width-24,from[0]));
      if (Math.abs(x-from[0]) < b.height) points = [from,[x,to[1]]];
    }
  }
  return clipConnector(points,endpoints);
}

function bpmnConnector(symbol, endpoints, a, b, waypoints) {
  const center = g => [g.x+g.width/2,g.y+g.height/2];
  const clamp = (value, low, high) => Math.max(low,Math.min(high,value));
  let points = [center(a),center(b)];
  if (waypoints.length) {
    // Stored BPMN bends are diagram-wide, relative to the drawing's header origin.
    const vertical = a.verticalHeader;
    const bends = [];
    for (let i=0;i<waypoints.length;i+=2)
      bends.push([waypoints[i]+(vertical ? bpmnHeader : 0),waypoints[i+1]+(vertical ? 0 : bpmnHeader)]);
    const attach = (g, point, endpoint) => {
      const [x,y] = center(g);
      const fixed = /Gateway|Event/.test(endpoint.nativeClass);
      if (point[0] < g.x || point[0] > g.x+g.width) {
        const portY = fixed ? y : clamp(point[1],g.y+10,g.y+g.height-10);
        return [[x,portY],[point[0],portY],point];
      }
      const portX = fixed ? x : clamp(point[0],g.x+10,g.x+g.width-10);
      return [[portX,y],[portX,point[1]],point];
    };
    points = [...attach(a,bends[0],endpoints[0]),...bends.slice(1,-1),
      ...attach(b,bends.at(-1),endpoints[1]).reverse()];
  } else if (symbol.nativeClass === '_Ent2_BPMNSequenceFlow') {
    if (Math.max(a.x,b.x) < Math.min(a.x+a.width,b.x+b.width) &&
      (a.y+a.height <= b.y || b.y+b.height <= a.y)) {
      const x = clamp(center(b)[0],Math.max(a.x,b.x),Math.min(a.x+a.width,b.x+b.width));
      points = [[x,center(a)[1]],[x,center(b)[1]]];
    } else if (Math.max(a.y,b.y) < Math.min(a.y+a.height,b.y+b.height) &&
      (a.x+a.width <= b.x || b.x+b.width <= a.x)) {
      const y = clamp(center(a)[1],Math.max(a.y,b.y),Math.min(a.y+a.height,b.y+b.height));
      points = [[center(a)[0],y],[center(b)[0],y]];
    } else points.splice(1,0,[center(a)[0],center(b)[1]]);
  }
  const clipped = clipConnector(points,endpoints);
  return clipped?.filter((point,index) => !index ||
    point[0] !== clipped[index-1][0] || point[1] !== clipped[index-1][1]) ?? null;
}

function clipConnector(points, endpoints) {
  const clipStart = (route, symbol) => {
    const g = 'geometry' in symbol ? symbol.geometry : geometry(symbol);
    if (!g || !(g.width > 0 && g.height > 0)) return route;
    const rx = g.width / 2, ry = g.height / 2;
    const local = ([x, y]) => [(x - g.x - rx) / rx, (y - g.y - ry) / ry];
    const ellipse = /use case/i.test(symbol.fields.Type ?? '') || /_BPMN.*Event$/.test(symbol.nativeClass ?? '') || stateStart(symbol) || stateResult(symbol);
    const diamond = symbol.nativeClass === '_Ent2_BPMNGateway';
    const radius = stateSymbol(symbol) || tableSymbol(symbol) ? Math.min(tableSymbol(symbol) ? 30 : 24,rx,ry) : 0;
    const inside = point => {
      const [x, y] = local(point);
      if (radius) {
        const cornerX = Math.max(0,Math.abs(x)*rx-rx+radius), cornerY = Math.max(0,Math.abs(y)*ry-ry+radius);
        return Math.abs(x) < 1 && Math.abs(y) < 1 && cornerX*cornerX+cornerY*cornerY < radius*radius;
      }
      return ellipse ? x*x + y*y < 1 : diamond ? Math.abs(x)+Math.abs(y) < 1 : Math.abs(x) < 1 && Math.abs(y) < 1;
    };
    if (!inside(route[0])) return route;
    let index = 1;
    while (index < route.length && inside(route[index])) index++;
    if (index === route.length) return [];
    const from = route[index - 1], to = route[index];
    const [x, y] = local(from), [u, v] = local(to), dx = u - x, dy = v - y;
    const a = dx*dx + dy*dy, b = 2*(x*dx + y*dy), c = x*x + y*y - 1;
    const roundedExit = () => {
      let low = 0, high = 1;
      for (let i=0;i<48;i++) {
        const t = (low+high)/2;
        if (inside([from[0]+(to[0]-from[0])*t,from[1]+(to[1]-from[1])*t])) low = t;
        else high = t;
      }
      return (low+high)/2;
    };
    const t = radius ? roundedExit() : ellipse ? (-b + Math.sqrt(b*b - 4*a*c)) / (2*a)
      : diamond ? Math.min(...[-1,1].flatMap(sx => [-1,1].map(sy =>
        sx*dx+sy*dy > 0 ? (1-sx*x-sy*y)/(sx*dx+sy*dy) : Infinity)))
      : Math.min(dx ? ((dx > 0 ? 1 : -1) - x) / dx : Infinity,
        dy ? ((dy > 0 ? 1 : -1) - y) / dy : Infinity);
    return [[from[0] + (to[0] - from[0])*t, from[1] + (to[1] - from[1])*t], ...route.slice(index)];
  };
  let route = clipStart(points, endpoints[0]);
  if (route.length < 2) return null;
  route = clipStart([...route].reverse(), endpoints[1]).reverse();
  return route.length >= 2 ? route : null;
}

function svgElement(tag, attributes = {}) {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

export function diagramLabel(fields) {
  const label = fields['Dictionary Item Name'] || fields.Name || '';
  return fields.ViewShowName === 'false' || /^(?:(?:Start|End|Intermediate)Event|Gateway|SequenceFlow|MessageFlow|Association|Transition)\d+$/i.test(label)
    ? '' : label;
}

function diagramTextLayout(label, width, fontFamily = '"Segoe UI", sans-serif', fontWeight = 'normal', preserveBlankLines = false, wrapLongWords = false) {
  const context = document.createElement('canvas').getContext('2d');
  context.font = `${fontWeight} 40px ${fontFamily}`;
  const lines = [];
  for (const paragraph of label.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && context.measureText(next).width > width) { lines.push(line); line = word; }
      else line = next;
      if (wrapLongWords && context.measureText(line).width > width) {
        let part = '';
        for (const char of line) {
          if (part && context.measureText(part + char).width > width) { lines.push(part); part = ''; }
          part += char;
        }
        line = part;
      }
    }
    if (line || preserveBlankLines) lines.push(line);
  }
  return {lines,width:Math.max(0,...lines.map(line=>context.measureText(line).width)),height:lines.length*44};
}

function diagramText(group, label, x, y, width, attributes = {}, layout) {
  layout ??= diagramTextLayout(label,width,attributes['font-family'],attributes['font-weight']);
  const text = svgElement('text',{x,y,'font-size':40,...attributes});
  text.dataset.wrapped = 'true';
  for (const [index,line] of layout.lines.entries()) {
    const span = svgElement('tspan',{x,dy:index ? 44 : 0});
    span.textContent = line;
    text.append(span);
  }
  group.append(text);
  const anchor = attributes['text-anchor'] ?? 'middle';
  return {x:x-(anchor === 'start' ? 0 : anchor === 'end' ? layout.width : layout.width/2),
    y:y-40,width:layout.width,height:layout.height};
}

function symbolColor(value) {
  if (value == null || value === '') return null;
  const color = Number(value);
  if (!Number.isInteger(color) || color < 0 || color > 0xffffff)
    throw new Error('Unsupported diagram color value.');
  // Select stores Windows COLORREF values in BGR byte order.
  return `#${[color&255,(color>>>8)&255,(color>>>16)&255].map(channel=>channel.toString(16).padStart(2,'0')).join('')}`;
}

let graphicsGradientId = 0;
function renderStyledSymbol(group, symbol, label, noteLayout) {
  const g = symbol.geometry, fields = symbol.fields, form = symbol.nativeClass === '_Ent2_Form', state = stateSymbol(symbol);
  const note = symbol.nativeClass === '_Ent2_Note', table = tableSymbol(symbol);
  group.setAttribute('class',`symbol graphics-symbol${state ? ' state-symbol' : note ? ' state-note' : table ? ` table-symbol${symbol.nativeClass === '_Ent2_TRDView' ? ' table-view' : ''}` : ''}`);
  if (fields.UseThis === 'true') {
    const base = symbolColor(fields.Backcolor) ?? symbolColor(fields.Fillcolor);
    const shade = symbolColor(fields.Fillcolor) ?? (base && `#${base.slice(1).match(/../g)
      .map(channel=>Math.round(parseInt(channel,16)*.8).toString(16).padStart(2,'0')).join('')}`);
    const colors = {base,shade,text:symbolColor(fields.Textcolor),stroke:symbolColor(fields.Linecolor)};
    for (const [name,color] of Object.entries(colors))
      if (color) group.style.setProperty(`--graphics-${name}`,color);
  }
  let fill = 'var(--graphics-base)';
  if (fields.HasGradient === 'true') {
    const id = `graphics-gradient-${++graphicsGradientId}`;
    const defs = svgElement('defs'), gradient = svgElement('linearGradient',{id,x1:'0%',y1:'0%',x2:'100%',y2:'0%'});
    gradient.append(svgElement('stop',{offset:'0%',class:'graphics-gradient-start'}));
    gradient.append(svgElement('stop',{offset:'100%',class:'graphics-gradient-end'}));
    defs.append(gradient);
    group.append(defs);
    fill = `url(#${id})`;
  }
  const shape = {x:g.x,y:g.y,width:g.width,height:g.height,rx:form ? 0 : state ? 24 : table ? 30 : 12};
  if (note) {
    const right = g.x+g.width, bottom = g.y+g.height, fold = Math.min(60,g.width/3,g.height/3);
    const d = `M ${g.x} ${g.y} H ${right-fold} L ${right} ${g.y+fold} V ${bottom} H ${g.x} Z`;
    if (fields.HasShadow === 'true' && fields.ViewFrame !== 'false')
      group.append(svgElement('path',{d,transform:'translate(8 8)',class:'graphics-shadow'}));
    if (fields.ViewFrame !== 'false') {
      group.append(svgElement('path',{d,fill,class:'graphics-shape'}));
      group.append(svgElement('path',{d:`M ${right-fold} ${g.y} V ${g.y+fold} H ${right}`,class:'graphics-divider'}));
    }
    const text = label.trimEnd(), layout = noteLayout ?? diagramTextLayout(text,g.width-24,'Arial, sans-serif','normal',true);
    diagramText(group,text,g.x+12,g.y+48,g.width-24,
      {class:'graphics-text','font-family':'Arial, sans-serif','text-anchor':'start'},layout);
    return;
  }
  if (fields.HasShadow === 'true') group.append(svgElement('rect',{...shape,x:g.x+8,y:g.y+8,class:'graphics-shadow'}));
  group.append(svgElement('rect',{...shape,fill,class:'graphics-shape'}));
  if (table) return;
  if (form || stateContainer(symbol))
    group.append(svgElement('path',{d:`M ${g.x} ${g.y+formHeader} H ${g.x+g.width}`,class:'graphics-divider'}));
  if ((form || state) && fields.ViewShowName === 'false') return;
  const fontFamily = 'Arial, sans-serif';
  const textWidth = g.width-(state ? 12 : 24);
  const layout = diagramTextLayout(label,textWidth,fontFamily);
  diagramText(group,label,form ? g.x+4 : g.x+g.width/2,
    form || stateContainer(symbol) ? g.y+43 : g.y+g.height/2-(layout.lines.length-1)*22+14,textWidth,
    {class:'graphics-text','font-family':fontFamily,'text-anchor':form ? 'start' : 'middle'});
}

function renderTableSymbol(group, symbol, onOpen) {
  const {geometry:g,fields,table} = symbol;
  renderStyledSymbol(group,symbol,table.name);
  if (fields.ViewShowName !== 'false')
    diagramText(group,table.name,g.x+g.width/2,g.y+74,Infinity,{'font-family':'Arial, sans-serif'});
  if (!table.columns.length) return;
  group.append(svgElement('path',{d:`M ${g.x} ${g.y+tableHeader} H ${g.x+g.width}`,class:'graphics-divider'}));
  for (const [index,column] of table.columns.entries()) {
    const row = svgElement('text',{x:g.x+12,y:g.y+tableHeader+44+index*tableRow,'font-size':40,'text-anchor':'start',class:'table-column'});
    const label = tableColumnLabel(column,fields);
    row.dataset.copyText = label;
    if (column.target) {
      row.dataset.target = column.target.id;
      row.setAttribute('role','button');
      row.setAttribute('tabindex','0');
      row.addEventListener('keydown',event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault(); event.stopPropagation(); onOpen(column.target.id);
        }
      });
    }
    if (fields.ViewShowColumnKeys !== 'false') {
      const key = [column.primary && 'pk',column.foreign && 'fk'].filter(Boolean).join(' ');
      if (key) {
        const prefix = svgElement('tspan',{'font-weight':'bold','font-style':'italic'});
        prefix.textContent = `${key} `;
        row.append(prefix);
      }
    }
    const name = svgElement('tspan',column.primary ? {'text-decoration':'underline'} : {});
    name.textContent = label;
    row.append(name);
    group.append(row);
  }
}

function renderTableMultiplicity(group, points, multiplicity, connection = {}) {
  const end = points[0], next = points.slice(1).find(p=>p[0] !== end[0] || p[1] !== end[1]);
  if (!next) return;
  const length = Math.hypot(next[0]-end[0],next[1]-end[1]);
  const ux = (next[0]-end[0])/length, uy = (next[1]-end[1])/length;
  const point = (along,across=0) => `${end[0]+ux*along-uy*across} ${end[1]+uy*along+ux*across}`;
  if (!['*','0..*','1..*','1','0..1'].includes(multiplicity)) {
    diagramText(group,multiplicity,end[0]+ux*52,end[1]+uy*52-16,Infinity,connection);
    return;
  }
  if (multiplicity.includes('*'))
    group.append(svgElement('path',{d:`M ${point(0,-15)} L ${point(30)} L ${point(0,15)} M ${point(30)} L ${point(0)}`,class:'edge table-cardinality',...connection}));
  else group.append(svgElement('path',{d:`M ${point(28,-15)} L ${point(28,15)}`,class:'edge table-cardinality',...connection}));
  if (multiplicity === '*' || multiplicity.startsWith('0..'))
    group.append(svgElement('circle',{cx:end[0]+ux*48,cy:end[1]+uy*48,r:13,class:'edge table-optionality',...connection}));
  else if (multiplicity === '1..*')
    group.append(svgElement('path',{d:`M ${point(48,-15)} L ${point(48,15)}`,class:'edge table-cardinality',...connection}));
}

function renderBpmnSymbol(group, symbol) {
  const g = symbol.geometry, cls = symbol.nativeClass, fields = symbol.fields, label = diagramLabel(fields);
  const x = g.x+g.width/2, y = g.y+g.height/2;
  const captions = [];
  if (bpmnContainer(symbol)) {
    if (fields.IsBoundaryVisible !== 'false') {
      group.append(svgElement('rect',{x:g.x,y:g.y,width:g.width,height:g.height,class:'shape bpmn-container'}));
      group.append(svgElement('path',{class:'edge',d:fields.IsHorizontal === 'false'
        ? `M ${g.x+bpmnHeader} ${g.y} V ${g.y+g.height}` : `M ${g.x} ${g.y+bpmnHeader} H ${g.x+g.width}`}));
    }
    if (label) {
      if (fields.IsHorizontal === 'false')
        diagramText(group,label,g.x+43,y,g.height-24,{transform:`rotate(-90 ${g.x+43} ${y})`});
      else diagramText(group,label,x,g.y+43,g.width-24);
    }
  } else if (/_BPMN(?:Start|Intermediate|End)Event$/.test(cls)) {
    const end = cls === '_Ent2_BPMNEndEvent';
    group.append(svgElement('circle',{cx:x,cy:y,r:g.width/2,class:`shape ${end ? 'bpmn-end' : 'bpmn-start'}`}));
    if (cls === '_Ent2_BPMNIntermediateEvent')
      group.append(svgElement('circle',{cx:x,cy:y,r:g.width/2-12,class:'edge'}));
    if (label) captions.push(diagramText(group,label,x,g.y+g.height+50,600,{class:'bpmn-caption'}));
  } else if (cls === '_Ent2_BPMNGateway') {
    group.append(svgElement('polygon',{points:`${x},${g.y} ${g.x+g.width},${y} ${x},${g.y+g.height} ${g.x},${y}`,class:'shape'}));
    if (label) captions.push(diagramText(group,label,x,g.y+g.height+65,600,{class:'bpmn-caption'}));
  } else if (cls === '_Ent2_BPMNArtefact') {
    const right = g.x+g.width, bottom = g.y+g.height, fold = 34;
    group.append(svgElement('path',{d:`M ${g.x} ${g.y} H ${right-fold} L ${right} ${g.y+fold} V ${bottom} H ${g.x} Z`,class:'shape'}));
    group.append(svgElement('path',{d:`M ${right-fold} ${g.y} V ${g.y+fold} H ${right}`,class:'edge'}));
    if (label) captions.push(diagramText(group,label,x,bottom+50,300,{class:'bpmn-caption'}));
  } else {
    group.append(svgElement('rect',{x:g.x,y:g.y,width:g.width,height:g.height,rx:24,class:'shape'}));
    if (label) diagramText(group,label,g.x+12,g.y+44,g.width-24,{'text-anchor':'start'});
  }
  return captions;
}

function diagramFlowLabel(group, symbol, points, obstacles) {
  const state = symbol.nativeClass === '_Ent2_SDTransition', table = tableRelationship(symbol), width = table ? Infinity : state ? 1400 : 560;
  const font = table ? 'Arial, sans-serif' : undefined;
  const action = state && symbol.fields.ViewShowEAB !== 'false' ? symbol.eventActionText : '';
  const label = [diagramLabel(symbol.fields),action].filter(Boolean).join('\n');
  if (!label) return;
  const position = numbers(symbol.fields.NamePositionData), ratio = (position[2] ?? 5000)/10000;
  const lengths = points.slice(1).map((point,i) => Math.hypot(point[0]-points[i][0],point[1]-points[i][1]));
  const total = lengths.reduce((sum,length) => sum+length,0), layout = diagramTextLayout(label,width,font);
  const savedSegment = state && Number.isInteger(position[1]) && position[1] > 0 && position[1] <= lengths.length
    ? position[1]-1 : null;
  let best;
  for (const fraction of [Math.max(0,Math.min(1,ratio)),.5,.75,.25,.9,.1]) {
    let index = savedSegment ?? 0;
    let distance = (savedSegment === null ? total : lengths[index])*fraction;
    if (savedSegment === null)
      while (index < lengths.length-1 && distance > lengths[index]) distance -= lengths[index++];
    const along = lengths[index] ? distance/lengths[index] : 0;
    const a = points[index], b = points[index+1];
    const dx = b[0]-a[0], dy = b[1]-a[1], length = Math.hypot(dx,dy) || 1;
    const offsetX = position[3] ?? 0, offsetY = position[4] ?? 0;
    const localOffsets = state || table;
    const px = a[0]+dx*along+(localOffsets ? (dx*offsetX-dy*offsetY)/length : offsetX);
    const py = a[1]+dy*along+(localOffsets ? (dy*offsetX+dx*offsetY)/length : offsetY);
    const preferred = !state && position[1] === 3 ? -1 : 1;
    for (const side of [preferred,-preferred]) for (const below of table ? [true,false] : [false,true]) {
      const x = px+side*16, y = py+(below ? 44 : -12);
      const box = {x:x-(side < 0 ? layout.width : 0),y:y-40,width:layout.width,height:layout.height};
      const overlap = obstacles.reduce((sum,g) => sum+
        Math.max(0,Math.min(box.x+box.width+8,g.x+g.width)-Math.max(box.x-8,g.x))*
        Math.max(0,Math.min(box.y+box.height+8,g.y+g.height)-Math.max(box.y-8,g.y)),0);
      if (!best || overlap < best.overlap) best = {x,y,side,box,overlap};
      if (!overlap) break;
    }
    if (best.overlap === 0) break;
  }
  diagramText(group,label,best.x,best.y,width,{'text-anchor':best.side < 0 ? 'end' : 'start',class:'bpmn-caption','data-connection':symbol.id,
    ...(font ? {'font-family':font} : {})});
  obstacles.push(best.box);
  return best.box;
}

export class Diagram {
  constructor(container, notice, onOpen) {
    this.container = container;
    const stage = container.closest('.diagram-stage');
    this.inspectorDivider = stage?.querySelector('.inspector-divider');
    this.inspector = stage?.querySelector('.class-inspector');
    this.notice = notice;
    this.onOpen = onOpen;
    this.selectedLabels = [];
    this.labelBackgrounds = new Map();
    this.svg = svgElement('svg', { role: 'img', 'aria-label': 'Model diagram' });
    container.replaceChildren(this.svg);
    container.addEventListener('copy', event => {
      if (!this.selectedLabels.length || !document.getSelection().isCollapsed) return;
      event.clipboardData.setData('text/plain', this.selectedStepText ?? this.selectedLabels.map(node => node.textContent).join('\n'));
      event.preventDefault();
    });
    container.addEventListener('keydown', event => {
      if (this.handleZoomKey(event)) return;
      if (event.key === 'Escape') { this.clearLabels(); this.traceAssociation(null); }
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || !this.box) return;
      const direction = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
      if (!direction) return;
      event.preventDefault();
      const step = event.shiftKey ? 96 : 32;
      this.pan(direction[0]*step,direction[1]*step);
    });
    new ResizeObserver(() => { if (this.box) this.update(); }).observe(this.svg);
    this.svg.addEventListener('wheel', event => {
      event.preventDefault();
      if (!this.box) return;
      if (event.ctrlKey) {
        if (event.deltaY) {
          const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.svg.clientHeight : 1;
          const factor = 1.08 ** Math.max(-1, Math.min(1, event.deltaY * unit / 100));
          this.zoom(factor, event.clientX, event.clientY);
        }
      } else {
        const bounds = this.svg.getBoundingClientRect();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1;
        const sideways = event.shiftKey && !event.deltaX;
        this.pan((sideways ? event.deltaY : event.deltaX)*unit,(sideways ? 0 : event.deltaY)*unit);
      }
    }, { passive: false });
    let drag, panned = false;
    this.svg.addEventListener('pointerdown', event => {
      clearTimeout(this.pendingTextClick);
      if (!event.isPrimary || event.button !== 0 || !this.box) return;
      panned = false;
      this.clearLabels();
      if (event.target.closest('text')) return;
      event.preventDefault();
      container.focus({preventScroll:true});
      document.getSelection().removeAllRanges();
      drag = { x: event.clientX, y: event.clientY, box: [...this.box], id: event.pointerId,
        pan: !event.shiftKey, divider: !event.shiftKey && event.target.closest('.sequence-divider') };
      event.target.setPointerCapture(event.pointerId);
    });
    this.svg.addEventListener('pointermove', event => {
      if (event.pointerId !== drag?.id) return;
      const rect = this.svg.getBoundingClientRect();
      const scale = Math.max(drag.box[2] / rect.width, drag.box[3] / rect.height);
      const x = event.clientX - drag.x, y = event.clientY - drag.y;
      if (!panned && Math.abs(x) + Math.abs(y) <= 5) return;
      panned = true;
      if (drag.divider) {
        const start = this.sequence.descriptionWidth;
        drag.width = sequenceWidth(start + x * scale);
        drag.divider.setAttribute('transform', `translate(${drag.width-start} 0)`);
        drag.divider.classList.add('resizing');
        return;
      }
      if (!drag.pan) {
        const left = Math.min(drag.x,event.clientX), top = Math.min(drag.y,event.clientY);
        const right = Math.max(drag.x,event.clientX), bottom = Math.max(drag.y,event.clientY);
        if (!drag.frame) {
          drag.frame = document.createElement('div');
          drag.frame.className = 'text-marquee';
          container.append(drag.frame);
          drag.labels = Array.from(this.svg.querySelectorAll('text'), node => ({node, rect:node.getBoundingClientRect()}))
            .filter(({rect:r}) => r.width && r.height && r.right >= rect.left && r.left <= rect.right && r.bottom >= rect.top && r.top <= rect.bottom)
            .sort((a,b) => a.rect.top-b.rect.top || a.rect.left-b.rect.left);
        }
        Object.assign(drag.frame.style, {left:`${left-rect.left}px`,top:`${top-rect.top}px`,width:`${right-left}px`,height:`${bottom-top}px`});
        this.selectLabels(drag.labels.filter(({rect:r}) => r.right >= left && r.left <= right && r.bottom >= top && r.top <= bottom).map(({node}) => node));
        return;
      }
      this.svg.classList.add('panning');
      this.box = [drag.box[0] - x * scale, drag.box[1] - y * scale, drag.box[2], drag.box[3]];
      this.update();
    });
    const endDrag = event => {
      if (event.pointerId !== drag?.id) return;
      const {divider, width, y} = drag;
      drag.frame?.remove();
      drag = null;
      this.svg.classList.remove('panning');
      if (divider) {
        divider.removeAttribute('transform');
        divider.classList.remove('resizing');
        if (event.type === 'pointerup' && width && this.svg.contains(divider)) this.resizeSteps(width,y);
      }
    };
    this.svg.addEventListener('lostpointercapture', endDrag);
    this.svg.addEventListener('pointerup', endDrag);
    this.svg.addEventListener('pointercancel', endDrag);
    this.svg.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const edge = event.target.closest('.uml-association,[data-connection],.uml-sequence-note');
      if (edge) { event.preventDefault(); this.traceAssociation(edge); }
    }, true);
    this.svg.addEventListener('dblclick', event => {
      const step = event.target.closest('.uml-sequence-note');
      if (!step || panned || event.button !== 0) return;
      event.preventDefault();
      container.focus({preventScroll:true});
      document.getSelection().removeAllRanges();
      this.selectLabels([...step.querySelectorAll('text:not(.sequence-step-number)')], step.dataset.copyText);
    });
    this.svg.addEventListener('click', event => {
      if (panned || event.button !== 0 || (event.target.closest('text') && !document.getSelection().isCollapsed)) return;
      this.traceAssociation(event.target.closest('.uml-association,[data-connection],.uml-sequence-note'));
      const target = event.target.closest('[data-target]');
      if (!target) return;
      if (event.detail && event.target.closest('text')) {
        if (event.detail === 1) this.pendingTextClick = setTimeout(() => {
          if (this.svg.contains(target) && this.container.getClientRects().length && document.getSelection().isCollapsed)
            this.onOpen(target.dataset.target, target.dataset.diagramLink);
        }, 500);
      } else this.onOpen(target.dataset.target, target.dataset.diagramLink);
    });
  }
  traceAssociation(edge) {
    const connection = edge?.getAttribute('data-connection');
    if (edge === this.tracedEdge || connection && connection === this.tracedConnection) return;
    for (const element of this.tracedElements ?? []) element.classList.remove('traced');
    this.tracedElements = connection
      ? [...this.svg.querySelectorAll('[data-connection]')].filter(element=>element.getAttribute('data-connection') === connection)
      : edge ? [edge] : [];
    if (this.stepGuides?.has(edge)) this.tracedElements.push(...this.stepGuides.get(edge));
    for (const element of this.tracedElements) element.classList.add('traced');
    this.tracedEdge = edge;
    this.tracedConnection = connection;
  }
  clearLabels() {
    this.selectLabels([]);
  }
  selectLabels(labels, stepText) {
    const next = new Set(labels);
    for (const [node, background] of this.labelBackgrounds) {
      if (next.has(node)) continue;
      node.classList.remove('area-selected');
      background.remove();
      this.labelBackgrounds.delete(node);
    }
    for (const node of labels) {
      if (this.labelBackgrounds.has(node)) continue;
      const {x,y,width,height} = node.getBBox();
      const background = svgElement('rect', {x,y,width,height,class:'label-selection-bg','aria-hidden':'true'});
      if (node.hasAttribute('transform')) background.setAttribute('transform',node.getAttribute('transform'));
      node.before(background);
      node.classList.add('area-selected');
      this.labelBackgrounds.set(node,background);
    }
    this.selectedLabels = labels;
    this.selectedStepText = stepText;
  }
  resizeSteps(stepWidth, clientY) {
    if (stepWidth === this.sequence.descriptionWidth) return;
    const box = [...this.box], rect = this.svg.getBoundingClientRect();
    const y = box[1] + (clientY-rect.top) * Math.max(box[2]/rect.width,box[3]/rect.height);
    const anchor = this.sequence.rows.findLastIndex(row => row.y <= y);
    const layout = sequenceLayout(this.data.uml,{detailedSteps:true,symbols:this.data.symbols,stepWidth});
    if (anchor >= 0) box[1] += layout.rows[anchor].y - this.sequence.rows[anchor].y;
    const traced = this.tracedEdge?.dataset.symbolId;
    this.render(this.data,layout);
    if (traced) this.traceAssociation(this.svg.querySelector(`[data-symbol-id="${CSS.escape(traced)}"]`));
    this.container.dispatchEvent(new Event('sequenceresize'));
    this.box = box;
    this.update();
  }
  render(data, sequenceLayout, comparison=false) {
    this.sequence=null;
    this.sequenceChunks=null;
    this.stepGuides=null;
    clearTimeout(this.pendingTextClick);
    this.traceAssociation(null);
    this.clearLabels();
    this.matches = [];
    this.matchIndex = -1;
    this.data = data;
    this.container.dispatchEvent(new Event('diagramrender'));
    this.svg.replaceChildren();
    this.svg.setAttribute('preserveAspectRatio', data.uml ? 'xMinYMin meet' : 'xMidYMid meet');
    this.svg.classList.toggle('select-sequence', data.uml?.kind === 'sequence');
    this.svg.classList.toggle('select-class', data.uml?.kind === 'class');
    this.svg.classList.toggle('select-table', Boolean(data.tableData));
    const state = !data.uml && data.symbols.some(symbol=>symbol.nativeClass?.startsWith('_Ent2_SD'));
    this.svg.classList.toggle('select-state',state);
    if (data.uml) {
      const rendered = renderUml(this.svg, data.uml, this.onOpen, { detailedSteps: true, sequenceLayout, comparison, symbols: data.symbols, stepWidth:data.stepWidth,
        showAssociatedAttributes: this.showAssociatedAttributes, showOperations: this.showOperations });
      let [left, top, docWidth, docHeight] = rendered.box;
      if (data.uml.kind === 'sequence') {
        this.sequence=rendered.layout;
        let right = left + docWidth, bottom = top + docHeight;
        for (const symbol of data.symbols ?? []) {
          if (symbol.nativeClass !== '_Ent2_Note') continue;
          const label = symbol.fields.Text || descriptionText(symbol.fields.Description) || '';
          const scale = .3;
          const g = geometry(symbol) ?? {x: 24/scale, y: (bottom+12)/scale};
          g.width = Math.max(80,g.width || 600);
          const layout = diagramTextLayout(label.trimEnd(),g.width-24,'Arial, sans-serif','normal',true,true);
          g.height = Math.max(g.height || 0,layout.height+24);
          // Native notes use the same 0.3 coordinate scale as SQD participant spacing.
          const group = svgElement('g',{transform:`scale(${scale})`});
          group.dataset.symbolId = symbol.id;
          group.dataset.copyText = label;
          renderStyledSymbol(group,{...symbol,geometry:g},label,layout);
          this.svg.append(group);
          left = Math.min(left,g.x*scale); top = Math.min(top,g.y*scale);
          right = Math.max(right,(g.x+g.width+8)*scale); bottom = Math.max(bottom,(g.y+g.height+8)*scale);
        }
        docWidth = right-left; docHeight = bottom-top;
      }
      const leftGutter = 24;
      this.initial = [left - leftGutter, top, docWidth + leftGutter, docHeight];
      if (data.uml.kind === 'sequence') {
        const { width, height } = this.svg.getBoundingClientRect();
        // SQD step labels are 12 SVG units; 12 CSS points are 16 CSS pixels.
        const unitsPerPixel = 12 / 16;
        this.box = width && height
          ? [this.initial[0], this.initial[1], width * unitsPerPixel, height * unitsPerPixel]
          : [...this.initial];
        this.update();
      } else this.fit();
      this.notice.textContent = rendered.notice;
      this.sequenceChunks=rendered.chunks;
      this.stepGuides=rendered.stepGuides;
      return;
    }
    const bpmn = data.symbols.some(symbol => symbol.nativeClass?.startsWith('_Ent2_BPMN'));
    const graphics = data.symbols.some(graphicsSymbol);
    const tables = Boolean(data.tableData);
    const symbols = bpmn ? bpmnLayout(data.symbols)
      : tables ? tableLayout(data.symbols,data.tableData)
      : graphics ? graphicsLayout(data.symbols) : state ? stateLayout(data.symbols,data.relations)
        : data.symbols.map(symbol => ({ ...symbol, geometry: geometry(symbol) }));
    const backgrounds = (bpmn || graphics || state && symbols.some(symbol=>symbol.nativeClass === '_Ent2_FrameBox' || stateContainer(symbol))) && svgElement('g');
    if (backgrounds) this.svg.append(backgrounds);
    const edges = svgElement('g');
    this.svg.append(edges);
    const flowLabels = [], captionBounds = [];
    let skipped = 0;
    const bounds = [];
    const ordered = bpmn ? [...symbols].sort((a,b) =>
      Number(bpmnContainer(b))-Number(bpmnContainer(a)) ||
      (bpmnContainer(a) && bpmnContainer(b) ? (b.geometry?.width*b.geometry?.height || 0)-(a.geometry?.width*a.geometry?.height || 0) : 0))
      : state ? [...symbols].sort((a,b)=>
        (stateContainer(a) ? 0 : stateRegion(a) ? 1 : 2)-(stateContainer(b) ? 0 : stateRegion(b) ? 1 : 2)) : symbols;
    for (const symbol of ordered) {
      const g = symbol.geometry;
      const fields = symbol.fields, type = fields.Type ?? '';
      const noteLink = (bpmn || state || tables) && symbol.nativeClass === '_Ent2_NoteLink';
      const connector = noteLink || tableRelationship(symbol) || bpmnFlow(symbol) || /flow|link|association|generalization|dependency|message|transition/i.test(type) &&
        !/note|instance/i.test(type);
      if (connector) {
        const points = connectorPoints(symbol, symbols);
        if (!points) { skipped++; continue; }
        const connection = {'data-connection':symbol.id};
        const dependency = /^_Ent2_UCD(?:Uses|Extends)Flow$/.test(symbol.nativeClass ?? '');
        const message = symbol.nativeClass === '_Ent2_BPMNMessageFlow';
        const association = symbol.nativeClass === '_Ent2_BPMNAssociation';
        const sequence = symbol.nativeClass === '_Ent2_BPMNSequenceFlow';
        const transition = symbol.nativeClass === '_Ent2_SDTransition';
        const linePoints = points.map(point => point.join(',')).join(' ');
        edges.append(svgElement('polyline', { points:linePoints, class: noteLink ? 'edge note-link' : 'edge',...connection,
          role:'button',tabindex:0,'aria-label':fields['Dictionary Item Name'] || fields.Name || 'Connection',
          ...(dependency || message || noteLink ? { 'stroke-dasharray': '10 6' } : association ? {'stroke-dasharray':'2 4'} : {}) }));
        edges.append(svgElement('polyline',{points:linePoints,class:'connection-hit','aria-hidden':'true',...connection}));
        if (dependency || message || association || sequence || transition) {
          const end = points.at(-1), previous = points.slice(0, -1).reverse()
            .find(point => point[0] !== end[0] || point[1] !== end[1]);
          if (previous) {
            const dx = end[0] - previous[0], dy = end[1] - previous[1], length = Math.hypot(dx, dy);
            const sizes = symbol.endpoints.flatMap(endpoint => {
              const g = symbols.find(candidate => candidate.id === endpoint.id)?.geometry;
              return g?.width > 0 && g?.height > 0 ? [g.width, g.height] : [];
            });
            const size = Math.min(length / 3, ...(bpmn || state ? [36] : sizes.map(value => value * .12)));
            const x = end[0] - dx / length * size, y = end[1] - dy / length * size;
            edges.append(svgElement('path', { class: sequence ? 'edge bpmn-arrow' : 'edge',...connection,
              d: `M ${x - dy / length * size / 2} ${y + dx / length * size / 2} L ${end[0]} ${end[1]} L ${x + dy / length * size / 2} ${y - dx / length * size / 2}${sequence ? ' Z' : ''}` }));
          }
        }
        if (message) edges.append(svgElement('circle',{cx:points[0][0],cy:points[0][1],r:12,class:'shape',...connection}));
        if (tables && tableRelationship(symbol)) {
          const relationship = data.tableData.relationships.find(r=>r.id===symbol.id);
          if (!relationship) throw new Error('Table diagram is missing relationship details. Refresh the diagram.');
          renderTableMultiplicity(edges,points,relationship.masterMultiplicity,connection);
          renderTableMultiplicity(edges,[...points].reverse(),relationship.detailMultiplicity,connection);
        }
        bounds.push(...points.map(([x, y]) => [x, y, 0, 0]));
        if ((bpmn || state || tables) && !noteLink) flowLabels.push({symbol,points});
        else if (!noteLink && fields.Name && !fields.Name.includes('::')) {
          const middle = points.length === 2 ? [(points[0][0] + points[1][0]) / 2, (points[0][1] + points[1][1]) / 2] : points[Math.floor(points.length / 2)];
          const label = svgElement('text', { x: middle[0], y: middle[1], 'font-size': 40,...connection });
          label.textContent = fields.Name;
          edges.append(label);
        }
        continue;
      }
      if (!g) { skipped++; continue; }
      if (!(g.width > 0 && g.height > 0)) { skipped++; continue; }
      const label = symbol.table?.name || fields['Dictionary Item Name'] || fields.Text || descriptionText(fields.Description) ||
        (fields.Name?.includes('::') ? '' : fields.Name) || type;
      const group = svgElement('g', { class: 'symbol', 'aria-label': label });
      group.dataset.symbolId=symbol.id;
      group.dataset.text = normalized(label);
      group.dataset.copyText = label;
      if (symbol.target) {
        group.setAttribute('role', 'button');
        group.setAttribute('tabindex', '0');
        group.dataset.target = symbol.target.id;
        group.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.onOpen(symbol.target.id); }
        });
      }
      if (tables && symbol.table) {
        group.dataset.copyText = [label,...symbol.table.columns.map(column=>tableColumnLabel(column,fields))].join('\n');
        group.dataset.text = normalized(group.dataset.copyText);
        renderTableSymbol(group,symbol,this.onOpen);
        this.svg.append(group);
        const shadow = fields.HasShadow === 'true' ? 8 : 0;
        bounds.push([g.x,g.y,g.width+shadow,g.height+shadow]);
        continue;
      }
      if (bpmn && symbol.nativeClass?.startsWith('_Ent2_BPMN')) {
        captionBounds.push(...renderBpmnSymbol(group,symbol));
        (bpmnContainer(symbol) ? backgrounds : this.svg).append(group);
        bounds.push([g.x,g.y,g.width,g.height]);
        continue;
      }
      if (graphics && graphicsSymbol(symbol)) {
        renderStyledSymbol(group,symbol,label);
        (symbol.nativeClass === '_Ent2_Form' ? backgrounds : this.svg).append(group);
        bounds.push([g.x,g.y,g.width+(fields.HasShadow === 'true' ? 8 : 0),g.height+(fields.HasShadow === 'true' ? 8 : 0)]);
        continue;
      }
      if (state && symbol.nativeClass === '_Ent2_FrameBox') {
        group.setAttribute('class','symbol state-frame');
        group.append(svgElement('rect',{x:g.x,y:g.y,width:g.width,height:g.height,class:'state-frame-box'}));
        backgrounds.append(group);
        bounds.push([g.x,g.y,g.width,g.height]);
        continue;
      }
      if (state && symbol.nativeClass === '_Ent2_Note') {
        renderStyledSymbol(group,symbol,label);
        this.svg.append(group);
        bounds.push([g.x,g.y,g.width+8,g.height+8]);
        continue;
      }
      if (state && stateRegion(symbol)) {
        group.setAttribute('class','symbol graphics-symbol state-symbol state-region');
        if (!g.firstRegion)
          group.append(svgElement('path',{d:`M ${g.x} ${g.y} H ${g.x+g.width}`,class:'graphics-divider','stroke-dasharray':'40 16'}));
        if (fields.ViewShowName !== 'false')
          diagramText(group,label,g.x+4,g.y+40,g.width-8,
            {class:'graphics-text','text-anchor':'start','font-family':'Arial, sans-serif'});
        backgrounds.append(group);
        bounds.push([g.x,g.y,g.width,g.height]);
        continue;
      }
      if (state && stateBar(symbol)) {
        group.setAttribute('class','symbol state-bar');
        group.append(svgElement('rect',{x:g.x,y:g.y,width:g.width,height:g.height,class:'state-bar-shape'}));
        this.svg.append(group);
        bounds.push([g.x,g.y,g.width,g.height]);
        continue;
      }
      if (state && (stateStart(symbol) || stateResult(symbol))) {
        const result = stateResult(symbol), cx = g.x+g.width/2, cy = g.y+g.height/2;
        group.setAttribute('class',result ? 'symbol graphics-symbol state-symbol state-result' : 'symbol state-start');
        if (result && fields.HasShadow === 'true')
          group.append(svgElement('circle',{cx:cx+8,cy:cy+8,r:g.width/2,class:'graphics-shadow'}));
        group.append(svgElement('circle',{cx,cy,r:g.width/2,
          class:result ? 'graphics-shape state-result-ring' : 'state-start-dot',
          ...(result ? {fill:'var(--graphics-base)'} : {})}));
        if (result) group.append(svgElement('circle',{cx,cy,r:15,class:'state-result-center'}));
        if (fields.ViewShowName !== 'false')
          captionBounds.push(diagramText(group,label,g.x+g.width/2,g.y+g.height+70,Infinity,
            {class:'state-start-label','font-family':'Arial, sans-serif'}));
        this.svg.append(group);
        const shadow = result && fields.HasShadow === 'true' ? 8 : 0;
        bounds.push([g.x,g.y,g.width+shadow,g.height+shadow]);
        continue;
      }
      if (state && (stateSymbol(symbol) || symbol.nativeClass === '_Ent2_SDParent')) {
        if (symbol.nativeClass === '_Ent2_SDParent') {
          if (fields.ViewShowName !== 'false')
            diagramText(group,label,g.x,g.y+40,g.width,{class:'state-title','text-anchor':'start','font-family':'Arial, sans-serif','font-weight':'bold'});
        } else renderStyledSymbol(group,symbol,label);
        (stateContainer(symbol) ? backgrounds : this.svg).append(group);
        const shadow = fields.HasShadow === 'true' && stateSymbol(symbol) ? 8 : 0;
        bounds.push([g.x,g.y,g.width+shadow,g.height+shadow]);
        continue;
      }
      // Select's Position is kept intact; no layout or relationship is invented.
      if (/actor/i.test(type)) {
        const x = g.x + g.width / 2, head = Math.min(g.width / 7, g.height / 10);
        group.append(svgElement('circle', { cx: x, cy: g.y + head, r: head, class: 'shape' }));
        group.append(svgElement('path', { d: `M ${x} ${g.y + head * 2} V ${g.y + g.height * .55} M ${g.x + g.width * .15} ${g.y + g.height * .3} H ${g.x + g.width * .85} M ${g.x + g.width * .2} ${g.y + g.height * .8} L ${x} ${g.y + g.height * .55} L ${g.x + g.width * .8} ${g.y + g.height * .8}`, class: 'edge' }));
      }
      else if (/use case/i.test(type)) group.append(svgElement('ellipse', { cx: g.x + g.width / 2, cy: g.y + g.height / 2, rx: g.width / 2, ry: g.height / 2, class: 'shape' }));
      else group.append(svgElement('rect', { x: g.x, y: g.y, width: g.width, height: g.height, rx: /state|activity/i.test(type) ? Math.min(g.width, g.height) * .12 : 0, class: 'shape' }));
      const fontSize = Math.max(Math.min(g.height / 5, g.width / 12), Math.min(g.width, g.height) / 10);
      const lines = wrap(label, Math.max(8, Math.floor(g.width / (fontSize * .55)))).slice(0, 6);
      const text = svgElement('text', { x: g.x + g.width / 2, y: g.y + g.height * (/actor/i.test(type) ? .95 : .5) - (lines.length - 1) * fontSize * .6, 'font-size': fontSize });
      text.dataset.wrapped = 'true';
      lines.forEach((line, index) => {
        const span = svgElement('tspan', { x: g.x + g.width / 2, dy: index ? fontSize * 1.2 : 0 });
        span.textContent = line;
        text.append(span);
      });
      const title = svgElement('title');
      title.textContent = label;
      group.append(text, title);
      this.svg.append(group);
      bounds.push([g.x, g.y, g.width, g.height]);
    }
    if (bpmn || state || tables) {
      const labels = svgElement('g');
      this.svg.append(labels);
      const obstacles = [...captionBounds,...symbols.filter(symbol=>symbol.geometry && !bpmnContainer(symbol) &&
        !stateContainer(symbol) && !stateRegion(symbol) && symbol.nativeClass !== '_Ent2_FrameBox')
        .map(symbol=>symbol.geometry),...symbols.filter(symbol=>symbol.geometry && bpmnContainer(symbol)).map(symbol=>{
          const g = symbol.geometry;
          return {...g,width:symbol.fields.IsHorizontal === 'false' ? bpmnHeader : g.width,
            height:symbol.fields.IsHorizontal === 'false' ? g.height : bpmnHeader};
        })];
      for (const {symbol,points} of flowLabels) {
        const box = diagramFlowLabel(labels,symbol,points,obstacles);
        if (box) captionBounds.push(box);
      }
      bounds.push(...captionBounds.map(g=>[g.x,g.y,g.width,g.height]));
    }
    if (bounds.length) {
      const minX = Math.min(...bounds.map(b => b[0])), minY = Math.min(...bounds.map(b => b[1]));
      const width = Math.max(...bounds.map(b => b[0] + b[2])) - minX || 1;
      const height = Math.max(...bounds.map(b => b[1] + b[3])) - minY || 1;
      const padding = Math.max(width, height) * .04;
      const leftPadding = padding * 1.5;
      this.initial = [minX - leftPadding, minY - padding, width + leftPadding + padding, height + padding * 2];
      this.fit();
    } else {
      this.box = this.initial = null;
      this.svg.removeAttribute('viewBox');
    }
    this.notice.textContent = skipped
      ? `${skipped} symbols with unsupported geometry or connections were not rendered; see Links for their content.` : '';
    if (!tables && data.symbols.some(tableSymbol))
      this.notice.textContent += `${this.notice.textContent ? ' ' : ''}This saved copy lacks table columns and cardinalities. Refresh the diagram to load them from the model.`;
    else if (symbols.some(symbol=>symbol.nativeClass === '_Ent2_TRDView' && !symbol.table))
      this.notice.textContent += `${this.notice.textContent ? ' ' : ''}This saved copy lacks database view columns. Refresh the diagram to load them from the model.`;
  }
  updateChunks(box,visibleHeight) {
    for(const chunk of this.sequenceChunks??[]) {
      const outside=chunk.bottom<box[1]-160 || chunk.top>box[1]+visibleHeight+160;
      if(outside!==Boolean(chunk.outside)) {
        chunk.node.classList.toggle('outside-view',outside);
        chunk.outside=outside;
      }
    }
  }
  update() {
    if (!this.box) return;
    let visibleBoxHeight=this.box[3];
    if (this.data?.uml) {
      const { left: screenLeft, top: screenTop, width, height } = this.svg.getBoundingClientRect();
      if (width > 0 && height > 0) {
        const [left, top, docWidth, docHeight] = this.sharedBounds ?? this.initial;
        const scale = Math.max(this.box[2] / width, this.box[3] / height);
        visibleBoxHeight=height*scale;
        const divider = this.inspectorDivider?.getBoundingClientRect();
        const bottom = this.container?.parentElement?.dataset.dock === 'bottom';
        const visibleWidth = !bottom && divider?.width ? Math.max(0, Math.min(width, divider.left - screenLeft)) : width;
        const visibleHeight = bottom && divider?.height ? Math.max(0, Math.min(height, divider.top - screenTop)) : height;
        const margin = this.data.uml.kind === 'class' ? .5 : 0;
        const marginX = visibleWidth * scale * margin, marginY = visibleHeight * scale * margin;
        this.box[0] = Math.max(left-marginX, Math.min(this.box[0], Math.max(left,left+docWidth-visibleWidth*scale+marginX)));
        this.box[1] = Math.max(top-marginY, Math.min(this.box[1], Math.max(top,top+docHeight-visibleHeight*scale+marginY)));
      }
    }
    this.svg.setAttribute('viewBox', this.box.join(' '));
    if(this.sequenceChunks?.length)this.updateChunks(this.box,visibleBoxHeight);
    if (this.linkedView) {
      this.linkedView.box = [...this.box];
      this.linkedView.svg.setAttribute('viewBox', this.box.join(' '));
      if(this.linkedView.sequenceChunks?.length)this.linkedView.updateChunks(this.box,visibleBoxHeight);
    }
  }
  pan(dx,dy) {
    if (!this.box) return;
    const {width,height} = this.svg.getBoundingClientRect();
    if (!width || !height) return;
    const scale = Math.max(this.box[2]/width,this.box[3]/height);
    this.box[0] += dx*scale;
    this.box[1] += dy*scale;
    this.update();
  }
  fit() {
    if (!this.initial) return;
    this.box = [...this.initial];
    const divider = this.inspectorDivider?.getBoundingClientRect();
    const boundary = divider?.width || divider?.height ? divider : this.inspector?.getBoundingClientRect();
    if (boundary?.width || boundary?.height) {
      const {left,top,width,height} = this.svg.getBoundingClientRect();
      const bottom = this.container?.parentElement?.dataset.dock === 'bottom';
      const visibleWidth = bottom ? width : Math.max(0,Math.min(width,boundary.left-left));
      const visibleHeight = bottom ? Math.max(0,Math.min(height,boundary.top-top)) : height;
      if (visibleWidth > 0 && visibleHeight > 0 && (visibleWidth < width || visibleHeight < height)) {
        const [x,y,w,h] = this.initial, scale = Math.max(w/visibleWidth,h/visibleHeight);
        this.box = [x-(this.data?.uml ? 0 : (visibleWidth*scale-w)/2),
          y-(this.data?.uml ? 0 : (visibleHeight*scale-h)/2),width*scale,height*scale];
      }
    }
    this.update();
  }
  handleZoomKey(event) {
    if (!this.box || !event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return false;
    const zoomIn = ['+', '='].includes(event.key) || event.code === 'NumpadAdd';
    const zoomOut = event.key === '-' || event.code === 'NumpadSubtract';
    if (!zoomIn && !zoomOut) return false;
    event.preventDefault();
    this.zoom(zoomIn ? 1/1.25 : 1.25);
    return true;
  }
  zoom(factor, clientX, clientY) {
    if (!this.box || !this.initial) return;
    const width = this.box[2] * factor;
    if (width < this.initial[2] / 100 || width > this.initial[2] * 20) return;
    const rect = this.svg.getBoundingClientRect();
    const ratio = clientX == null ? .5 : Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const vertical = clientY == null ? .5 : Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    this.box = [this.box[0] + this.box[2] * (1 - factor) * ratio, this.box[1] + this.box[3] * (1 - factor) * vertical, width, this.box[3] * factor];
    this.update();
  }
  find(query,insideOnly = false) {
    for (const rect of this.svg.querySelectorAll('.diagram-search-hit')) rect.remove();
    this.matches = [];
    this.matchIndex = -1;
    if (!normalized(query).trim()) return 0;
    const highlights = [];
    for (const text of this.svg.querySelectorAll('text')) {
      if (insideOnly && text.dataset.target === 'current') continue;
      const count = text.getNumberOfChars();
      let offset = 0, fullText = '';
      const ranges = [], breaks = [];
      for (const node of text.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE && node.nodeName.toLowerCase() !== 'tspan') continue;
        const content = node.textContent;
        if (text.dataset.wrapped) fullText += content;
        else for (const [start, end] of textMatches(content, query)) ranges.push([start + offset, end + offset]);
        offset += content.length;
        breaks.push(offset);
      }
      if (text.dataset.wrapped) ranges.push(...textMatches(fullText,query));
      if (!ranges.length) continue;
      const color = getComputedStyle(text).fill.match(/[\d.]+/g)?.slice(0, 3).map(Number);
      const lightText = color?.length === 3 && (color[0] * .2126 + color[1] * .7152 + color[2] * .0722) > 160;
      for (const [from, to] of ranges) {
        if (to >= count) continue;
        const parts = [];
        let start = from;
        for (const stop of [...breaks.filter(b => b > from && b <= to), to+1]) {
          const first = text.getExtentOfChar(start), last = text.getExtentOfChar(stop-1);
          const x = Math.min(first.x, last.x), y = Math.min(first.y, last.y);
          const right = Math.max(first.x + first.width, last.x + last.width);
          const bottom = Math.max(first.y + first.height, last.y + last.height);
          const rect = svgElement('rect', { x: x - 1, y: y - 1, width: right - x + 2, height: bottom - y + 2,
            class: `diagram-search-hit${lightText ? ' light-text' : ''}`, 'aria-hidden': 'true' });
          if (text.hasAttribute('transform')) rect.setAttribute('transform', text.getAttribute('transform'));
          highlights.push([text,rect]);
          parts.push(rect);
          start = stop;
        }
        this.matches.push(parts);
      }
    }
    // Measure all text before inserting highlights to avoid repeated SVG layout.
    for (const [text,rect] of highlights) text.before(rect);
    return this.matches.length;
  }
  nextMatch(direction) {
    if (!this.matches?.length || !this.box) return null;
    if (this.matchIndex >= 0) this.matches[this.matchIndex].forEach(rect=>rect.classList.remove('current'));
    this.matchIndex = this.matchIndex < 0 ? (direction < 0 ? this.matches.length - 1 : 0)
      : (this.matchIndex + direction + this.matches.length) % this.matches.length;
    const parts = this.matches[this.matchIndex], match = parts[0];
    parts.forEach(rect=>rect.classList.add('current'));
    const bounds = this.svg.getBoundingClientRect(), hit = match.getBoundingClientRect();
    const divider = this.inspectorDivider?.getBoundingClientRect();
    const bottom = this.container?.parentElement?.dataset.dock === 'bottom';
    const width = !bottom && divider?.width ? Math.min(bounds.width, Math.max(0, divider.left - bounds.left)) : bounds.width;
    const height = bottom && divider?.height ? Math.min(bounds.height, Math.max(0, divider.top - bounds.top)) : bounds.height;
    const inverse = this.svg.getScreenCTM().inverse();
    const target = new DOMPoint(bounds.left + width / 2, bounds.top + height / 2).matrixTransform(inverse);
    const center = new DOMPoint(hit.left + hit.width / 2, hit.top + hit.height / 2).matrixTransform(inverse);
    this.box[0] += center.x - target.x;
    this.box[1] += center.y - target.y;
    this.update();
    return { index: this.matchIndex + 1, total: this.matches.length };
  }
}

function wrap(text, length) {
  const lines = [];
  for (const paragraph of String(text).split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      if (line && line.length + word.length + 1 > length) { lines.push(line); line = ''; }
      line += (line ? ' ' : '') + word;
    }
    if (line) lines.push(line);
  }
  return lines;
}
