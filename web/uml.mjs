const NS = 'http://www.w3.org/2000/svg';
export function displayedAssociationEnds(edge) {
  const [start, end] = edge.ends ?? [];
  // SA stores the multiplicity at the opposite semantic end.
  return start?.end === 0 && end?.end === 1
    ? [{...start, multiplicity: end.multiplicity}, {...end, multiplicity: start.multiplicity}]
    : edge.ends;
}

export function descriptionText(value) {
  if (typeof value !== 'string' || !/<(?:html|body|p|div|font|span|br|b|strong|i|em|u|ul|ol|li|table|h[1-6])(?:\s|\/?>)/i.test(value)) return value;
  // Template contents remain inert; only their text is used in the visible UI.
  const template = document.createElement('template');
  template.innerHTML = value.replace(/^\s*˛\s*(?=<)/, '');
  const fragment = template.content;
  fragment.querySelectorAll('script,style,template,title,iframe,object').forEach(el => el.remove());
  fragment.querySelectorAll('br').forEach(el => el.replaceWith('\n'));
  fragment.querySelectorAll('p,div,li,tr,h1,h2,h3,h4,h5,h6').forEach(el => {
    el.prepend('\n'); el.append('\n');
  });
  return fragment.textContent.replace(/\u00a0/g, ' ').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{2,}/g, '\n').trim();
}
const normalize = text => String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const element = (tag, attributes = {}) => {
  const result = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) result.setAttribute(name, value);
  return result;
};

function text(parent, value, x, y, attributes = {}) {
  const node = element('text', { x, y, 'font-size': 14, ...attributes });
  node.textContent = value;
  parent.append(node);
  return node;
}

function interactive(node, target, onOpen, diagramLink) {
  if (!target) return;
  node.dataset.target = target.id;
  if (diagramLink) {
    node.dataset.diagramLink = diagramLink;
    const title = element('title');
    title.textContent = diagramLink === 'message' ? 'Show full message text and details' :
      diagramLink === 'sequence' ? 'Show SQD reference details' : diagramLink === 'callers' ? 'Show SQD links' : 'Show class details';
    node.append(title);
  }
  node.setAttribute('role', 'button');
  node.setAttribute('tabindex', '0');
  node.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onOpen(target.id, diagramLink); }
  });
}

function lines(value, width = 48) {
  const result = [];
  for (const paragraph of String(value).split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      if (line && line.length + word.length + 1 > width) { result.push(line); line = ''; }
      line += `${line ? ' ' : ''}${word}`;
    }
    result.push(line);
  }
  return result;
}

function edgeNodes(edge, nodes) {
  return edge.ends ? edge.ends.map(end => nodes.find(node => node.target?.id === end.classId &&
    (!edge.symbolIds || edge.symbolIds.includes(node.id)))) : edge.symbolIds.map(id => nodes.find(node => node.id === id));
}

const memberLineWidth = 700, continuationIndent = 24;
function memberLines(label, font, measure) {
  if (measure(label,font) <= memberLineWidth) return [label];
  const chars = Array.from(label), result = [];
  for (let start = 0; start < chars.length;) {
    const limit = memberLineWidth - (start ? continuationIndent : 0);
    let end = start, lastBreak = start, line = '';
    while (end < chars.length) {
      const next = line + chars[end];
      if (end > start && measure(next,font) > limit) break;
      line = next;
      end++;
      if (/[\s,]/u.test(chars[end-1])) lastBreak = end;
    }
    if (end < chars.length && lastBreak > start) end = lastBreak;
    result.push(chars.slice(start,end).join(''));
    start = end;
  }
  return result;
}

const branchNumber = edge => /^\d+$/.test(edge.label) ? Number(edge.label) : Infinity;
const endCaption = end => [end.name,end.multiplicity].filter(Boolean).join(' ');

function branchTrees(rows, edges) {
  const members = rows.flat(), order = new Map(members.map((m,i) => [m,i]));
  const children = new Map(members.map(m => [m,new Map()])), incoming = new Set();
  for (const edge of edges) {
    let [parent,child] = edgeNodes(edge,members);
    if (edge.type === 'generalization') [parent,child] = [child,parent];
    if (!parent || !child || parent === child) continue;
    const siblings = children.get(parent);
    siblings.set(child, Math.min(siblings.get(child) ?? Infinity, branchNumber(edge)));
    incoming.add(child);
  }
  const seen = new Set(), trees = [];
  for (const root of [...members.filter(m => !incoming.has(m)), ...members]) {
    if (seen.has(root)) continue;
    seen.add(root);
    const levels = [[root]], spans = new Map(), branches = new Map();
    let branched = false;
    for (const level of levels) {
      const next = [];
      for (const parent of level) {
        const siblings = children.get(parent);
        const kids = [...siblings.keys()].filter(m => !seen.has(m)).sort((a,b) =>
          siblings.get(a)-siblings.get(b) || order.get(a)-order.get(b));
        for (const m of kids) seen.add(m);
        branches.set(parent,kids);
        next.push(...kids);
        if (kids.length > 1) branched = true;
      }
      if (next.length) levels.push(next);
    }
    if (!branched) continue;
    // Reserve one slot per leaf, then center each parent over its own children.
    for (const level of [...levels].reverse()) for (const m of level)
      spans.set(m, Math.max(1, branches.get(m).reduce((sum,kid) => sum + spans.get(kid), 0)));
    const starts = new Map([[root,0]]), slots = new Map();
    for (const level of levels) for (const m of level) {
      let offset = starts.get(m);
      slots.set(m, offset + (spans.get(m)-1)/2);
      for (const kid of branches.get(m)) { starts.set(kid,offset); offset += spans.get(kid); }
    }
    // Ancestors of a wide fan need not reserve a whole descendant subtree
    // on their own (much narrower) level.
    const widestCount = Math.max(...levels.map(r => r.length));
    const widest = levels.findIndex(level => level.length === widestCount);
    for (let i = widest-1; i >= 0; i--) {
      const level = levels[i], next = levels[i+1];
      if (next.length < 3 && level.every(m => spans.get(m) <= 2)) continue;
      const center = (Math.min(...next.map(m=>slots.get(m))) + Math.max(...next.map(m=>slots.get(m))))/2;
      level.forEach((m,j) => slots.set(m,center + j - (level.length-1)/2));
    }
    const leaves = members.filter(m => branches.has(m) && !branches.get(m).length)
      .sort((a,b)=>starts.get(a)-starts.get(b));
    trees.push({levels,slots,leaves});
  }
  return trees;
}

export function classLayout(data, measure = value => String(value).length * 9, symbols = [], {forceNative = false} = {}) {
  const nodes = [], groups = [];
  const fanRoutes = new Map();
  const positions = new Map();
  for (const symbol of symbols) {
    const xy = symbol.fields?.Position?.trim().split(/\s+/).map(Number);
    if (xy?.length === 2 && xy.every(Number.isFinite)) positions.set(symbol.id, xy);
  }
  const fields = new Map(symbols.map(s=>[s.id,s.fields]));
  const classes = data.classes.map(item => {
    const f = fields.get(item.id) ?? {};
    // Older offline snapshots encoded the default business class as an empty stereotype.
    const kind = item.stereotype || (item.stereotype === '' && f.Type === 'CD::Class' && f.ViewShowStereotype === 'true' ? 'business' : '');
    return {...item, kind, stereotype:[f.ViewShowStereotype !== 'false' && kind,
      ...(f.ViewShowCustomStereotype === 'true' ? item.custom ?? [] : [])].filter(Boolean).join('», «')};
  });
  const namespaces = [...new Set(classes.map(item => item.namespace))].sort();
  const minWidth = 340, widths = new Map(), memberRows = new Map(), heights = new Map();
  const sections = namespaces.map(namespace => ({
    namespace, members: classes.filter(item => item.namespace === namespace).sort((a,b)=>a.name.localeCompare(b.name))
  }));
  const nativeScale = .4;
  const hasFrames = classes.length && classes.every(m=>positions.has(m.id) && Number(fields.get(m.id)?.Width)>0 && Number(fields.get(m.id)?.Height)>0);
  for (const item of classes) {
    let width = hasFrames ? Math.max(140,Number(fields.get(item.id).Width)*nativeScale*.75) : minWidth;
    const fit = (value,font) => {
      width = Math.max(width, Math.ceil(measure(value,font)) + 24);
    };
    fit(item.name,`${item.isAbstract?'italic ':''}600 16px Arial`);
    if (item.stereotype) fit(`«${item.stereotype}»`,'13px Arial');
    let extraLines = 0;
    const rowsFor = (members,operation) => members.map(m => {
      const font = `${operation && m.isAbstract?'italic ':''}14px Arial`;
      const rows = memberLines(memberLabel(m,operation,item.signature),font,measure);
      rows.forEach((line,i) => {
        width = Math.max(width, Math.ceil(measure(line,font)) + 24 + (i ? continuationIndent : 0));
      });
      extraLines += rows.length-1;
      return rows;
    });
    memberRows.set(item,{attributes:rowsFor(item.attributes,false), operations:rowsFor(item.operations,true)});
    heights.set(item,hasFrames ? 50 + (item.attributes.length+item.operations.length)*21 + extraLines*18 +
      (item.attributes.length && item.operations.length ? 15 : 0) + 8 :
      88 + (Math.max(1,item.attributes.length) + Math.max(1,item.operations.length))*21 + extraLines*18);
    widths.set(item,width);
  }
  let y = 55;
  const columnGap = 48, rowGap = 56;
  if (hasFrames) {
    const degree = new Map(), outgoingDegree = new Map(), numberedSources = new Set();
    let numberedFan = false;
    for (const edge of data.edges ?? []) {
      const ends = edgeNodes(edge,classes);
      for (const end of ends) if (end) degree.set(end,(degree.get(end) ?? 0)+1);
      const [source,target] = ends;
      if (source && target && source !== target)
        outgoingDegree.set(source,(outgoingDegree.get(source) ?? 0)+1);
      if (source && target && source !== target && Number.isFinite(branchNumber(edge))) {
        if (numberedSources.has(source)) numberedFan = true;
        numberedSources.add(source);
      }
    }
    const savedRouteCount = (data.edges ?? []).filter(edge => fields.get(edge.id)?.Waypoints?.trim()).length;
    const hasMostlySavedRoutes = savedRouteCount >= Math.ceil((data.edges?.length ?? 0) / 2);
    const hasDenseFanout = Math.max(0,...outgoingDegree.values()) >= 8;
    // CDClass positions are local to the package *presentation*, not the semantic namespace.
    // Association waypoints, including cross-package ones, are in diagram coordinates.
    const parents = new Map(symbols.filter(s=>fields.get(s.id)?.Type==='CD::Class').map(s=>[
      s.id,s.relations?.find(r=>r.role==='_Ent2_CDClass_To_CDPackage')?.item.id]));
    const frames = new Map(symbols.filter(s=>s.fields?.Type==='CD::Package' && positions.has(s.id) &&
      Number(s.fields.Width)>0 && Number(s.fields.Height)>0).map(s=>[s.id,s]));
    const framed = !forceNative && classes.some(c=>parents.get(c.id)) &&
      classes.every(c=>!parents.get(c.id) || frames.has(parents.get(c.id)));
    if (framed) for (const c of classes) {
      const origin = positions.get(parents.get(c.id));
      if (origin) positions.set(c.id,positions.get(c.id).map((v,i)=>v+origin[i]));
    }
    const origins = [...classes,...(framed ? frames.values() : [])].map(m=>positions.get(m.id));
    const minX = Math.min(...origins.map(p=>p[0])), minY = Math.min(...origins.map(p=>p[1]));
    if (!framed && !numberedFan && !hasDenseFanout && hasMostlySavedRoutes && namespaces.length > 1 && !forceNative) {
      const nodes = [], nativeGroups = [], projects = new Map(), nativeFanRoutes = new Map();
      let top = 0, width = 0;
      for (const {namespace,members} of sections) {
        const edges = (data.edges ?? []).filter(edge => {
          if (!edge.ends && !edge.symbolIds) return false;
          const ends = edgeNodes(edge,members);
          return ends.length===2 && ends.every(Boolean);
        });
        const local = classLayout({classes:members,edges},measure,symbols,{forceNative:true});
        const offset = top;
        const placed = local.nodes.map(node=>({...node,y:node.y+offset}));
        nodes.push(...placed);
        for (const [edge,path] of local.fanRoutes)
          nativeFanRoutes.set(edge,path.map(([x,y])=>[x,y+offset]));
        projects.set(namespace,{project:local.project,offset});
        const right = Math.max(...placed.map(node=>node.x+node.width));
        const bottom = Math.max(...placed.map(node=>node.y+node.height));
        if (namespace) nativeGroups.push({name:namespace,x:10,y:top,width:right+20,height:bottom-top+20});
        width = Math.max(width,right+40);
        top = bottom+50;
      }
      const project = (point,a,b,fraction=.5) => {
        if (!a || !b || a.namespace!==b.namespace) return;
        const group = projects.get(a.namespace);
        if (!group?.project) return;
        const localPoint = group.project(point,{...a,y:a.y-group.offset},{...b,y:b.y-group.offset},fraction);
        return [localPoint[0],localPoint[1]+group.offset];
      };
      return {nodes,groups:nativeGroups,fanRoutes:nativeFanRoutes,width,height:top,project};
    }
    if (framed || ((!numberedFan || forceNative) &&
        (forceNative || Math.max(0,...degree.values()) < 8 || hasMostlySavedRoutes) && namespaces.length === 1)) {
      const outgoing = new Map(), incoming = new Map(), captionGaps = new Map();
      for (const edge of data.edges ?? []) {
        const [source,target] = edgeNodes(edge,classes);
        if (!source || !target || source===target) continue;
        if (!outgoing.has(source)) outgoing.set(source,[]);
        if (!incoming.has(target)) incoming.set(target,[]);
        outgoing.get(source).push({edge,target});
        incoming.get(target).push({edge,source});
        if (framed && edge.ends) {
          const gap = Math.max(...edge.ends.map(end=>measure(endCaption(end),'13px Arial')))+40;
          for (const [a,b] of [[source,target],[target,source]]) {
            if (!captionGaps.has(a.id)) captionGaps.set(a.id,new Map());
            const gaps = captionGaps.get(a.id);
            gaps.set(b.id,Math.max(gaps.get(b.id) ?? 0,gap));
          }
        }
      }
      for (const item of classes) {
        const ports = Math.max(outgoing.get(item)?.length ?? 0,incoming.get(item)?.length ?? 0);
        if (ports >= 8) widths.set(item,Math.max(widths.get(item),(ports+1)*12+16));
      }
      const scalePoint = ([x,y]) => [30+(x-minX)*nativeScale,30+(y-minY)*nativeScale];
      const placed = classes.map(m=>{
        const [x,y] = scalePoint(positions.get(m.id));
        return {...m,x,y,width:widths.get(m),height:heights.get(m),memberRows:memberRows.get(m)};
      });
      const originalPositions = new Map(placed.map(node=>[node.id,[node.x,node.y]]));
      const project = ([x,y],a,b,fraction=.5) => {
        const point=scalePoint([x,y]);
        if (!a || !b) return point;
        const [ax,ay]=originalPositions.get(a.id), [bx,by]=originalPositions.get(b.id);
        return [point[0]+(a.x-ax)*(1-fraction)+(b.x-bx)*fraction,
          point[1]+(a.y-ay)*(1-fraction)+(b.y-by)*fraction];
      };
      // Make room locally rather than multiplying every native gap by the height of one class.
      const byX = [...placed].sort((a,b)=>a.x-b.x), byY = [...placed].sort((a,b)=>a.y-b.y);
      for (const [i,b] of byX.entries()) for (let j=0;j<i;j++) {
        const a = byX[j], [ax,ay] = positions.get(a.id), [bx,by] = positions.get(b.id);
        // SA's Width may be a default, not the visible content width. Keep neighboring
        // columns beside a tall class even when their tops are far apart.
        const separateColumns = framed ? bx-ax >= .6*Number(fields.get(a.id).Width) :
          bx-ax >= Number(fields.get(a.id).Width) && bx-ax >= Math.abs(by-ay);
        if (separateColumns &&
            a.y < b.y+b.height+16 && b.y < a.y+a.height+16)
          b.x = Math.max(b.x,a.x+a.width+Math.max(columnGap,captionGaps.get(a.id)?.get(b.id) ?? 0));
      }
      for (const [i,b] of byY.entries()) for (let j=0;j<i;j++) {
        const a = byY[j];
        if (a.x < b.x+b.width+16 && b.x < a.x+a.width+16 && b.y < a.y+a.height+16)
          b.y = a.y+a.height+rowGap;
      }
      const placedById = new Map(placed.map(node=>[node.id,node]));
      for (const [sourceItem,links] of outgoing) if (!framed && links.length >= 8) {
        const source=placedById.get(sourceItem.id);
        const routed=links.map(({edge,target})=>({edge,targetItem:target,target:placedById.get(target.id)}))
          .sort((a,b)=>a.target.y-b.target.y || a.target.x-b.target.x);
        routed.forEach(({edge,targetItem,target},index)=>{
          const targets=incoming.get(targetItem), arrival=targets.findIndex(item=>item.edge===edge);
          const startX=source.x+source.width*(index+1)/(links.length+1);
          const endX=target.x+target.width*(arrival+1)/(targets.length+1);
          const aligned=Math.max(source.y,target.y)<Math.min(source.y+source.height,target.y+target.height)+16;
          if (aligned) {
            const right=target.x+target.width/2>=source.x+source.width/2;
            const start=[right?source.x+source.width:source.x,
              source.y+source.height*(index+1)/(links.length+1)];
            const end=[right?target.x:target.x+target.width,
              target.y+target.height*(arrival+1)/(targets.length+1)];
            const lane=(start[0]+end[0])/2+(index-(links.length-1)/2)*12;
            fanRoutes.set(edge,[start,[lane,start[1]],[lane,end[1]],end]);
          } else {
            const down=target.y>source.y;
            const start=[startX,down?source.y+source.height:source.y];
            const end=[endX,down?target.y:target.y+target.height];
            const step=Math.min(12,Math.max(2,(Math.abs(end[1]-start[1])-8)/(links.length+1)));
            const lane=(start[1]+end[1])/2+(down?1:-1)*(index-(links.length-1)/2)*step;
            fanRoutes.set(edge,[start,[start[0],lane],[end[0],lane],end]);
          }
        });
      }
      if (framed) for (const frame of frames.values()) {
        const [x,y] = scalePoint(positions.get(frame.id));
        const members = placed.filter(n=>parents.get(n.id)===frame.id);
        const top = Math.min(y,...members.map(n=>n.y-30));
        const right = Math.max(x+Number(frame.fields.Width)*nativeScale,...members.map(n=>n.x+n.width+10));
        const bottom = Math.max(y+Number(frame.fields.Height)*nativeScale,...members.map(n=>n.y+n.height+10));
        groups.push({name:frame.target?.name ?? frame.fields.Name,x,y:top,width:right-x,height:bottom-top,
          members});
      }
      if (framed) {
        groups.sort((a,b)=>a.x-b.x);
        for (const [i,b] of groups.entries()) for (let j=0;j<i;j++) {
          const a=groups[j];
          if (a.y>=b.y+b.height || b.y>=a.y+a.height || b.x>=a.x+a.width+columnGap) continue;
          const shift=a.x+a.width+columnGap-b.x;
          b.x+=shift;
          for (const node of b.members) node.x+=shift;
        }
        for (const group of groups) delete group.members;
      }
      const bounds = [...placed,...groups];
      const width = Math.max(...bounds.map(n=>n.x+n.width))+30, height = Math.max(...bounds.map(n=>n.y+n.height))+30;
      if (framed) return {nodes:placed,groups,fanRoutes,width,height,project,framed};
      if (forceNative || hasMostlySavedRoutes || width*height <= 12*placed.reduce((a,n)=>a+n.width*n.height,0))
        return {nodes:placed,groups,fanRoutes,width,height,project};
    }
  }
  for (const {namespace,members} of sections) {
    const top = y;
    const positioned = members.every(item => positions.has(item.id));
    const rows = [];
    let minX = 0, xScale = 0;
    if (positioned) {
      minX = Math.min(...members.map(item => positions.get(item.id)[0]));
      let rowY = -Infinity;
      for (const item of [...members].sort((a,b) => positions.get(a.id)[1] - positions.get(b.id)[1])) {
        const itemY = positions.get(item.id)[1];
        // Slight native offsets are common even for classes on the same row.
        if (itemY - rowY > 96) { rows.push([]); rowY = itemY; }
        rows.at(-1).push(item);
      }
      for (const row of rows) row.sort((a,b) => positions.get(a.id)[0] - positions.get(b.id)[0]);
      const span = Math.max(...members.map(item => positions.get(item.id)[0])) - minX;
      // Keep relative branch positions, but don't reserve empty native columns.
      const slots = Math.max(2, ...rows.map(row => row.length));
      xScale = span ? Math.min(.32, (slots - 1) * (minWidth + columnGap) / span) : 0;
    } else {
      for (let start = 0; start < members.length; start += 2) rows.push(members.slice(start, start + 2));
    }
    const heightOf = item => heights.get(item);
    const sectionHeight = rows.reduce((sum, row) => sum + Math.max(...row.map(heightOf)) + rowGap, 0);
    const rowWidth = row => row.reduce((sum,item) => sum + widths.get(item) + columnGap, 0);
    const wrap = rows.length >= 6 && sectionHeight > Math.max(2 * (minWidth + columnGap), ...rows.map(rowWidth)) * 1.3;
    let displayRows = rows;
    if (wrap) {
      // Keep the opening branch intact; fold the remaining levels across the page.
      const count = Math.min(5, Math.max(3, Math.ceil(Math.sqrt(members.length / 1.5))));
      displayRows = rows.slice(0, 2);
      const tail = rows.slice(2).flat();
      for (let i = 0; i < tail.length; i += count) {
        const band = tail.slice(i, i + count);
        displayRows.push(i / count % 2 ? band.reverse() : band);
      }
    }
    const treeX = new Map();
    const treeRows = [];
    for (const {levels,slots,leaves} of branchTrees(rows,data.edges ?? [])) {
      treeRows.push(...levels);
      // Pack leaf columns by their own widths; one wide box must not stretch every gap.
      const centers = [];
      let right = 0;
      for (const m of leaves) {
        centers.push(right+widths.get(m)/2);
        right += widths.get(m)+columnGap;
      }
      const left = item => {
        const slot = slots.get(item), lo = Math.max(0,Math.min(centers.length-2,Math.floor(slot)));
        return centers[lo] + (slot-lo)*(centers[lo+1]-centers[lo]) - widths.get(item)/2;
      };
      const origin = Math.min(...Array.from(slots.keys(),left));
      for (const item of slots.keys()) treeX.set(item,45 + left(item) - origin);
    }
    if (treeRows.length) displayRows = [...treeRows,
      ...displayRows.map(row => row.filter(m => !treeX.has(m))).filter(row => row.length)];
    const rowOf = new Map(displayRows.flatMap((row,i) => row.map(m => [m,i])));
    const fans = new Map(), arrivals = new Map(), trackStep = 24;
    for (const edge of data.edges ?? []) {
      const [a,b] = edgeNodes(edge,members);
      if (!a || !b || Math.abs(rowOf.get(a)-rowOf.get(b)) !== 1) continue;
      const [parent,child] = rowOf.get(a)<rowOf.get(b) ? [a,b] : [b,a];
      if (!fans.has(parent)) fans.set(parent,[]);
      const link = {edge,parent,child,reverse:parent!==a};
      fans.get(parent).push(link);
      if (!arrivals.has(child)) arrivals.set(child,[]);
      arrivals.get(child).push(link);
    }
    let sectionRight = 0;
    const placed = new Map();
    for (const [rowIndex, row] of displayRows.entries()) {
      let rowHeight = 0;
      let nextX = 45;
      for (const item of row) {
        const height = heightOf(item);
        const baseWidth = widths.get(item);
        const links = fans.get(item) ?? [];
        // Even unlabeled branches need distinct, easy-to-follow exits.
        const portSpacing = Math.max(40,...links.map(({edge,reverse}) => {
          const end = edge.ends?.[reverse ? 1 : 0];
          return end ? Math.ceil(measure(endCaption(end),'13px Arial')) + 20 : 0;
        }));
        const width = Math.max(baseWidth,(links.length+1)*portSpacing);
        const desiredX = treeX.has(item) ? treeX.get(item) :
          positioned && !(wrap && rowIndex >= 2) ? Math.max(nextX, 45 + (positions.get(item.id)[0] - minX) * xScale) : nextX;
        const x = Math.max(nextX, desiredX - (width-baseWidth)/2);
        const node = { ...item, x, y, width, height, memberRows:memberRows.get(item) };
        nodes.push(node);
        placed.set(item,node);
        sectionRight = Math.max(sectionRight, x + width);
        nextX = x + width + columnGap;
        rowHeight = Math.max(rowHeight, height);
      }
      const count = Math.max(...row.map(item => fans.get(item)?.length ?? 0),
        ...(displayRows[rowIndex+1] ?? []).map(item => arrivals.get(item)?.length ?? 0));
      y += rowHeight + rowGap + Math.max(0,count-1)*trackStep;
    }
    for (const list of arrivals.values()) list.sort((a,b) =>
      placed.get(a.parent).x-placed.get(b.parent).x || branchNumber(a.edge)-branchNumber(b.edge));
    for (const [parent,links] of fans) {
      const p = placed.get(parent);
      links.sort((a,b) => branchNumber(a.edge)-branchNumber(b.edge) || placed.get(a.child).x - placed.get(b.child).x);
      const routes = links.map((link,i) => {
        const {edge,child,reverse} = link, c = placed.get(child);
        const incoming = arrivals.get(child), j = incoming.indexOf(link);
        const start = [p.x+p.width*(i+1)/(links.length+1), p.y+p.height];
        const end = [c.x+c.width*(j+1)/(incoming.length+1), c.y];
        return {edge,reverse,start,end,arrivalLane: incoming.length-1-j, crowded:incoming.length>1};
      });
      // The outermost links turn first, so inner links do not cross them.
      routes.sort((a,b) => Math.abs(b.end[0]-b.start[0])-Math.abs(a.end[0]-a.start[0]));
      routes.forEach(({edge,reverse,start,end,arrivalLane,crowded},i) => {
        const rank = crowded && links.length < 3 ? arrivalLane : routes.length-1-i;
        const lane = Math.max(start[1]+12, end[1]-rowGap/2-rank*trackStep);
        const path = [start,[start[0],lane],[end[0],lane],end];
        fanRoutes.set(edge,reverse ? path.reverse() : path);
      });
    }
    if (namespace) groups.push({ name: namespace, x: 20, y: top - 35, width: sectionRight + 5, height: y - top - rowGap + 48 });
  }
  return { nodes, groups, fanRoutes, width: Math.max(500, ...nodes.map(node => node.x + node.width + 90)), height: y + 40 };
}

export function numberedRows(rows,symbols) {
  const steps=new Map(symbols.map(s=>[s.id,String(s.fields?.StepType)]));
  const levels=[{prefix:'',counter:0,depth:0}],placed=new Map();
  return rows.map(r=>{
    if(r.kind!=='note')return {...r,depth:placed.get(r.stepId)??r.depth};
    const rawDepth=r.depth??0, level=levels[rawDepth],type=steps.get(r.id);
    const branch=type==='4', end=['2','5','7'].includes(type);
    const number=branch||end?'':`${level.prefix}${++level.counter}`;
    const depth=number?level.depth:Math.max(0,level.depth-1);
    levels[rawDepth+1]=branch?level:{prefix:number?`${number}.`:level.prefix,counter:0,depth:depth+1};
    placed.set(r.id,depth);
    return {...r,depth,number};
  });
}

const sequenceLineHeight = 16;
const sequenceTopPadding = 1;
export const sequenceWidth = width => Math.max(240, Math.min(2400, width));

export function sequenceLayout(data, { detailedSteps = false, symbols = [], stepWidth } = {}) {
  const ordered = symbols.some(s=>s.fields?.StepType != null) ? numberedRows(data.rows,symbols) : data.rows;
  const sourceRows = [...ordered,...(data.unplaced ?? [])];
  const descriptionX = Math.max(112, ...sourceRows.map(row => 26 + (row.number?.length ?? 0) * 7));
  let descriptionWidth = Number.isFinite(stepWidth) ? sequenceWidth(stepWidth) : 550;
  if (!Number.isFinite(stepWidth)) for (const row of sourceRows) {
    if (descriptionWidth >= 1200) break;
    if (row.kind !== 'note') continue;
    for (const line of String(row.text).split(/\r?\n/))
      descriptionWidth = Math.min(1200, Math.max(descriptionWidth, line.length * 6.4 + Math.min(row.depth ?? 0,10)*18));
  }
  const laneStart = descriptionX + descriptionWidth + 40;
  const first = data.participants[0]?.x ?? 0;
  const position = value => laneStart + (value - first) * .3;
  const participants = data.participants.map((participant, index) => ({ ...participant,
    x: Number.isFinite(participant.x) ? position(participant.x) : laneStart + index * 160 }));
  const boundaries = (data.boundaries ?? []).map(position);
  let y = 96 + sequenceTopPadding, step, stepY;
  const rows = sourceRows.map((row,index) => {
    const startsUnplaced = index === data.rows.length;
    if (startsUnplaced) { y += 36; step = undefined; }
    const indent = Math.min(row.depth ?? 0, 10) * 18;
    const label = row.kind === 'probe' ? `↗ ${row.label.replace(/^«probe»\s*/, '')}` : row.label;
    const columns = Math.floor((descriptionWidth - indent) / 6.4 + 1e-9);
    let labelLines = lines(row.kind === 'note' ? row.text : label, row.kind === 'note' ? columns : 72);
    if (row.kind === 'note') labelLines = labelLines.flatMap(line => {
      const parts = [];
      for (let i=0; i<line.length; i+=columns) parts.push(line.slice(i,i+columns));
      return parts.length ? parts : [''];
    });
    if (row.kind === 'note' && !detailedSteps && labelLines.length > 3) labelLines = [...labelLines.slice(0, 2), '… full text in step details'];
    const height = sequenceTopPadding + labelLines.length * sequenceLineHeight + (row.kind === 'note' ? 4 : 12);
    const shared = row.kind !== 'note' && row.stepId && row.stepId === step;
    const top = shared ? stepY : y;
    const result = { ...row, startsUnplaced, indent, y: top, height, lines: labelLines };
    if (row.kind === 'note') { step = row.stepId; stepY = y; }
    if (shared) stepY += height;
    y = Math.max(y, top + height);
    return result;
  });
  sequenceGuides(rows);
  return { participants, rows, boundaries, descriptionX, descriptionWidth, width: Math.max(800, laneStart, ...participants.map(p => p.x + 185), ...boundaries.map(x => x + 20)), height: y + 40 };
}

function sequenceGuides(rows) {
  // Close each branch at the last description in its subtree, not at an attached message.
  const ancestors = [];
  let lastNote;
  for (const row of [...rows, null]) {
    if (row && row.kind !== 'note' && !row.startsUnplaced) continue;
    while (ancestors.length && (!row || row.startsUnplaced || (ancestors.at(-1).depth ?? 0) >= (row.depth ?? 0))) {
      const parent = ancestors.pop();
      if (parent !== lastNote) parent.guideEnd = lastNote.y + (lastNote.lines.length-1)*sequenceLineHeight + 2;
    }
    if (row?.kind === 'note') { ancestors.push(row); lastNote = row; }
  }
}

export function comparisonSequenceLayouts(left,right,aliases=[],symbols=[]) {
  const layouts=[left,right].map((data,i)=>sequenceLayout(data,{detailedSteps:true,symbols:symbols[i]}));
  const [a,b]=layouts.map(layout=>{
    const blocks=[];
    for(const row of layout.rows) {
      let block=blocks.at(-1);
      if(!block || row.startsUnplaced || row.kind==='note' || !row.stepId || block.id!==row.stepId) {
        block={id:row.id,y:row.y,height:0,heading:row.startsUnplaced?36:0,rows:[]};
        blocks.push(block);
      }
      block.rows.push(row);
      block.height=Math.max(block.height,row.y-block.y+row.height);
    }
    return blocks;
  });
  // Stable step identities make an increasing subsequence of right-side indices
  // the longest set of matches that preserves both diagrams' stored order.
  const alias=new Map(aliases), positions=new Map(b.map((block,i)=>[block.id,i]));
  const tails=[], previous=[];
  const rightIndex=i=>positions.get(alias.get(a[i].id)??a[i].id);
  for(let i=0;i<a.length;i++) {
    const j=rightIndex(i);
    if(j===undefined)continue;
    let lo=0, hi=tails.length;
    while(lo<hi) {
      const mid=(lo+hi)>>>1;
      if(rightIndex(tails[mid])<j)lo=mid+1; else hi=mid;
    }
    previous[i]=lo?tails[lo-1]:-1;
    tails[lo]=i;
  }
  const matches=[];
  for(let i=tails.at(-1);i>=0;i=previous[i])matches.push([i,rightIndex(i)]);
  matches.reverse().push([a.length,b.length]);
  let y=96 + sequenceTopPadding, i=0, j=0;
  const place=(...blocks)=>{
    y+=Math.max(...blocks.map(block=>block.heading));
    for(const block of blocks)for(const row of block.rows)row.y+=y-block.y;
    y+=Math.max(...blocks.map(block=>block.height));
  };
  for(const [ai,bj] of matches) {
    while(i<ai)place(a[i++]);
    while(j<bj)place(b[j++]);
    if(i<a.length)place(a[i++],b[j++]);
  }
  for(const layout of layouts){ layout.height=y+40; sequenceGuides(layout.rows); }
  return layouts;
}

export function memberLabel(member, operation, signature) {
  if (!operation) return `${member.name}${member.type ? `: ${member.type}` : ''}${member.initial || member.defaultValue ? ` = ${member.initial || member.defaultValue}` : ''}${member.optional ? ' {optional}' : ''}`;
  return `${member.name}${signature ? `(${member.parameters.join(', ')})${member.type ? `: ${member.type}` : ''}` : '()'}`;
}

const attributeVisibilityFields = {
  0: 'ViewPrivateAttributes',
  1: 'ViewProtectedAttributes',
  2: 'ViewPackagedAttributes',
  3: 'ViewPublicAttributes',
};

export function visibleClassAttribute(attribute,fields,showAssociatedAttributes) {
  if (showAssociatedAttributes) return true;
  return !attribute.isAssociated && fields[attributeVisibilityFields[attribute.access]] !== 'false';
}

// A shared vertical span allows side-to-side ports, even when the tops differ.
// A stored bend can also join the side of one class to the top/bottom of another.
function nativeRoute(a,b,waypoints,project) {
  if (a===b) return;
  const coords = waypoints?.trim().split(/\s+/).map(Number);
  if (coords?.length >= 2 && coords.length % 2 === 0 && coords.every(Number.isFinite)) {
    const points = Array.from({length:coords.length/2},(_,i)=>
      project(coords.slice(i*2,i*2+2),a,b,(i+1)/(coords.length/2+1)));
    if (points.some(point=>!point || !point.every(Number.isFinite))) return;
    const distance = (node,[x,y]) => Math.max(node.x-x,0,x-node.x-node.width) +
      Math.max(node.y-y,0,y-node.y-node.height);
    if (distance(a,points[0])+distance(b,points.at(-1)) >
        distance(a,points.at(-1))+distance(b,points[0])) points.reverse();
    const port = (node,[x,y]) => {
      const dx=x-(node.x+node.width/2), dy=y-(node.y+node.height/2);
      if (Math.abs(dx)-node.width/2>=Math.abs(dy)-node.height/2) return {
        point:[dx<0?node.x:node.x+node.width,Math.max(node.y+4,Math.min(node.y+node.height-4,y))],
        horizontal:true,
      };
      return {
        point:[Math.max(node.x+4,Math.min(node.x+node.width-4,x)),dy<0?node.y:node.y+node.height],
        horizontal:false,
      };
    };
    const start=port(a,points[0]), end=port(b,points.at(-1)), path=[start.point];
    const append=(point,horizontal) => {
      const last=path.at(-1);
      if (last[0]!==point[0] && last[1]!==point[1])
        path.push(horizontal?[point[0],last[1]]:[last[0],point[1]]);
      path.push(point);
    };
    append(points[0],start.horizontal);
    for (let i=1;i<points.length;i++) {
      const previous=points[i-1], point=points[i];
      append(point,Math.abs(point[0]-previous[0])>=Math.abs(point[1]-previous[1]));
    }
    append(end.point,!end.horizontal);
    return path;
  }
  const top = Math.max(a.y,b.y), bottom = Math.min(a.y+a.height,b.y+b.height);
  if (bottom-top >= 8 && (a.x+a.width <= b.x || b.x+b.width <= a.x)) {
    const lane = (top+bottom)/2;
    return [[a.x<b.x?a.x+a.width:a.x,lane],[a.x<b.x?b.x:b.x+b.width,lane]];
  }
  const left = Math.max(a.x,b.x), right = Math.min(a.x+a.width,b.x+b.width);
  if (right-left >= 8 && (a.y+a.height <= b.y || b.y+b.height <= a.y)) {
    const lane = (left+right)/2;
    return [[lane,a.y<b.y?a.y+a.height:a.y],[lane,a.y<b.y?b.y:b.y+b.height]];
  }
}

export function classRoute(a, b, boxes, used = [], gutters = [], preferred, keepPorts = false, framed = false) {
  let best, bestCost = Infinity, bestConflicts = Infinity, bestOverlap = Infinity;
  const cx = n => n.x + n.width / 2, cy = n => n.y + n.height / 2;
  const length = (p,q) => Math.abs(p[0]-q[0]) + Math.abs(p[1]-q[1]);
  const consider = (...raw) => {
    const path = [];
    for (const point of raw) {
      const last = path.at(-1), prev = path.at(-2);
      if (last && !length(last,point)) continue;
      if (prev && length(prev,point) === length(prev,last)+length(last,point) &&
          (prev[0]===point[0] || prev[1]===point[1])) path.pop();
      path.push(point);
    }
    let cost = 12 * path.length, conflicts = 0, overlap = 0;
    for (let i=1; i<path.length; i++) {
      const p = path[i-1], q = path[i];
      const x = Math.min(p[0],q[0]), X = Math.max(p[0],q[0]);
      const y = Math.min(p[1],q[1]), Y = Math.max(p[1],q[1]);
      // Only the first/last segment may touch its port; never enter a box.
      for (const box of boxes) {
        const pad = (box === a && i === 1) || (box === b && i === path.length-1) ? 0 : 4;
        if (X > box.x-pad && x < box.x+box.width+pad &&
            Y > box.y-pad && y < box.y+box.height+pad) return;
      }
      for (const [r,s] of used) {
        const loX = Math.min(r[0],s[0]), hiX = Math.max(r[0],s[0]);
        const loY = Math.min(r[1],s[1]), hiY = Math.max(r[1],s[1]);
        if (x===X && loX===hiX && x===loX) {
          const shared = Math.min(Y,hiY)-Math.max(y,loY);
          if (shared>0) { conflicts++; overlap+=shared; }
        } else if (y===Y && loY===hiY && y===loY) {
          const shared = Math.min(X,hiX)-Math.max(x,loX);
          if (shared>0) { conflicts++; overlap+=shared; }
        } else if (X>=loX && x<=hiX && Y>=loY && y<=hiY &&
            ![p,q].some(t => !length(t,r) || !length(t,s))) conflicts++;
      }
      if (overlap > bestOverlap || (overlap===bestOverlap && conflicts>bestConflicts)) return;
      cost += length(p,q);
    }
    if (overlap < bestOverlap || (overlap===bestOverlap &&
        (conflicts<bestConflicts || (conflicts===bestConflicts && cost<bestCost)))) {
      best = path; bestCost = cost; bestConflicts = conflicts; bestOverlap = overlap;
    }
  };
  if (preferred) consider(...preferred);
  if (framed && a!==b && (!best || bestOverlap) && (a.x+a.width<=b.x || b.x+b.width<=a.x)) {
    const right = a.x < b.x, ax = right ? a.x+a.width : a.x, bx = right ? b.x : b.x+b.width;
    const top = Math.max(a.y,b.y)+6, bottom = Math.min(a.y+a.height,b.y+b.height)-6;
    for (let y=top; y<=bottom; y+=12) consider([ax,y],[bx,y]);
    // A tall class can also leave horizontally towards a shorter class above/below a bend.
    for (const [hub,peer,hx,px,reverse] of [[a,b,ax,bx,false],[b,a,bx,ax,true]]) {
      if (hub.height<=peer.height) continue;
      for (let y=hub.y+10; y<hub.y+hub.height-6; y+=16) {
        const peerY = Math.max(peer.y+6,Math.min(peer.y+peer.height-6,y));
        const path = [[hx,y],[(hx+px)/2,y],[(hx+px)/2,peerY],[px,peerY]];
        consider(...(reverse ? path.reverse() : path));
        if (y>=peer.y && y<=peer.y+peer.height) continue;
        const endY = y<peer.y ? peer.y : peer.y+peer.height;
        const bend = [[hx,y],[cx(peer),y],[cx(peer),endY]];
        consider(...(reverse ? bend.reverse() : bend));
      }
    }
  }
  if (best && bestOverlap===0 && (framed || keepPorts || !bestConflicts ||
      (a !== b && a.y === b.y && preferred?.[0][1] === a.y+a.height))) {
    // Keep reserved tracks even when a shorter generic path exists.
  } else if (a === b) {
    for (const sign of [1,-1]) {
      const x = a.x + (sign===1 ? a.width : 0), y = a.y+a.height/3, Y = a.y+a.height*2/3;
      consider([x,y],[x+20*sign,y],[x+20*sign,Y],[x,Y]);
    }
  } else if (keepPorts && preferred) {
    const start = preferred[0], end = preferred.at(-1), down = cy(b) >= cy(a);
    const minX = Math.min(...boxes.map(n=>n.x)), maxX = Math.max(...boxes.map(n=>n.x+n.width));
    const lanes = new Set([a.x-16,a.x+a.width+16,b.x-16,b.x+b.width+16,...gutters,minX-16,maxX+16]);
    const outerTracks = Math.min(16,Math.ceil(used.length/8)+1);
    for (let i=1;i<=outerTracks;i++) {
      lanes.add(minX-16-i*12);
      lanes.add(maxX+16+i*12);
    }
    for (const gap of [12,24]) {
      for (let track=0;track<=outerTracks;track++) {
        const offset = track*12;
        const startLane = start[1]+(down?gap+offset:-gap-offset);
        const endLane = end[1]+(down?-gap-offset:gap+offset);
        consider(start,[start[0],startLane],[end[0],startLane],end);
        for (const lane of lanes)
          consider(start,[start[0],startLane],[lane,startLane],[lane,endLane],[end[0],endLane],end);
      }
    }
  } else {
    const right = cx(b) >= cx(a), down = cy(b) >= cy(a);
    const sideA = [a.x+(right?a.width:0),cy(a)], sideB = [b.x+(right?0:b.width),cy(b)];
    const midX = (sideA[0]+sideB[0])/2;
    consider(sideA,[midX,sideA[1]],[midX,sideB[1]],sideB);
    const port = (n,other) => cx(n) + Math.max(-n.width/4,Math.min(n.width/4,(cx(other)-cx(n))/2));
    const x = port(a,b), X = port(b,a);
    const y = a.y+(down?a.height:0), Y = b.y+(down?0:b.height);
    const ports = (n,base) => {
      const count = Math.min(64,Math.max(1,Math.floor((n.width-16)/12)+1));
      const slots = Array.from({length:count},(_,i) =>
        n.x+8+(count===1 ? (n.width-16)/2 : (n.width-16)*i/(count-1)));
      return [...new Set([base,...slots].map(value =>
        Math.max(n.x+4,Math.min(n.x+n.width-4,value))))].sort((u,v)=>Math.abs(u-base)-Math.abs(v-base));
    };
    const startY = keepPorts && preferred ? preferred[0][1] : y;
    const endY = keepPorts && preferred ? preferred.at(-1)[1] : Y;
    const startPorts = keepPorts && preferred ? [preferred[0][0]] : ports(a,x);
    const endPorts = keepPorts && preferred ? [preferred.at(-1)[0]] : ports(b,X);
    const portPairs = startPorts.slice(0,40).flatMap(startX =>
      endPorts.slice(0,40).map(endX=>[startX,endX]));
    const baseLanes = [(startY+endY)/2,startY+(down?16:-16),endY+(down?-16:16)];
    const laneTracks = Math.min(8,Math.ceil(used.length/16));
    const extendedLanes = new Set(baseLanes);
    for (let track=1;track<=laneTracks;track++) for (const lane of baseLanes) {
      extendedLanes.add(lane-track*12);
      extendedLanes.add(lane+track*12);
    }
    for (const [index,[startX,endX]] of portPairs.entries()) {
      const lanes = index===0 ? extendedLanes : baseLanes;
      for (const lane of lanes) {
        consider([startX,startY],[startX,lane],[endX,lane],[endX,endY]);
      }
    }
    consider([x,y],[x,sideB[1]],sideB);
    // Every class row has a free gutter above it. Join two such gutters via
    // a nearby column gap, or via the outside of the diagram for long edges.
    const minX = Math.min(...boxes.map(n=>n.x)), maxX = Math.max(...boxes.map(n=>n.x+n.width));
    const lanes = new Set([a.x-16,a.x+a.width+16,b.x-16,b.x+b.width+16,...gutters,minX-16,maxX+16]);
    const outerTracks = Math.min(16,Math.ceil(used.length/8)+1);
    for (let i=1;i<=outerTracks;i++) {
      lanes.add(minX-16-i*12);
      lanes.add(maxX+16+i*12);
    }
    for (const gap of [12,24]) {
      const topA = a.y-gap, topB = b.y-gap;
      if (topA === topB) consider([x,a.y],[x,topA],[X,topB],[X,b.y]);
      for (const lane of lanes) {
        consider([x,a.y],[x,topA],[lane,topA],[lane,topB],[X,topB],[X,b.y]);
        consider([x,a.y],[x,topA],[lane,topA],[lane,sideB[1]],sideB);
      }
    }
  }
  if (!best && a !== b) {
    // A tall class between the endpoints may block every route through their row gutters.
    for (const obstacle of boxes) for (const lane of [obstacle.y-16,obstacle.y+obstacle.height+16]) {
      const yA = lane<cy(a) ? a.y : a.y+a.height, yB = lane<cy(b) ? b.y : b.y+b.height;
      consider([cx(a),yA],[cx(a),lane],[cx(b),lane],[cx(b),yB]);
    }
  }
  if (!best && keepPorts && preferred && a !== b) {
    const down = cy(b)>=cy(a), startY = down?a.y+a.height:a.y, endY = down?b.y:b.y+b.height;
    const ports = n => Array.from({length:9},(_,i)=>n.x+4+(n.width-8)*i/8);
    const lanes = new Set(boxes.flatMap(box=>[box.y-16,box.y+box.height+16]));
    for (const lane of lanes) for (const startX of ports(a)) for (const endX of ports(b))
      consider([startX,startY],[startX,lane],[endX,lane],[endX,endY]);
  }
  // Notes and association-class anchors can also need more than two gutters.
  // Endpoints are not necessarily obstacle boxes, so include them in the grid.
  if (!best && a!==b) {
    const axis = values=>[...new Set(values)].sort((u,v)=>u-v);
    const anchors=[...boxes,a,b];
    const xs=axis([cx(a),cx(b),...anchors.flatMap(n=>[n.x-8,n.x+n.width+8])]);
    const ys=axis([cy(a),cy(b),...anchors.flatMap(n=>[n.y-8,n.y+n.height+8])]);
    const ports=n=>[[[cx(n),n.y-8],[cx(n),n.y]],[[cx(n),n.y+n.height+8],[cx(n),n.y+n.height]],
      [[n.x-8,cy(n)],[n.x,cy(n)]],[[n.x+n.width+8,cy(n)],[n.x+n.width,cy(n)]]];
    const key=([x,y])=>ys.indexOf(y)*xs.length+xs.indexOf(x);
    const point=k=>[xs[k%xs.length],ys[Math.floor(k/xs.length)]];
    const starts=new Map(ports(a).map(([p,port])=>[key(p),port]));
    const ends=new Map(ports(b).map(([p,port])=>[key(p),port]));
    const queue=[...starts.keys()], previous=new Map(queue.map(k=>[k,-1]));
    for (let i=0;i<queue.length && !best;i++) {
      const k=queue[i], [x,y]=point(k);
      if (ends.has(k)) {
        const path=[ends.get(k)];
        let j=k;
        while (previous.get(j)!==-1) { path.push(point(j)); j=previous.get(j); }
        path.push(point(j),starts.get(j));
        consider(...path.reverse());
      }
      for (const next of [k-xs.length,k+xs.length,k%xs.length ? k-1 : -1,
        k%xs.length===xs.length-1 ? -1 : k+1]) {
        if (next<0 || next>=xs.length*ys.length || previous.has(next)) continue;
        const [X,Y]=point(next);
        if (boxes.some(n=>Math.max(x,X)>n.x-4 && Math.min(x,X)<n.x+n.width+4 &&
          Math.max(y,Y)>n.y-4 && Math.min(y,Y)<n.y+n.height+4)) continue;
        previous.set(next,k); queue.push(next);
      }
    }
  }
  if (!best) throw new Error('No clear route was found between diagram elements.');
  const sharedLength = (p,q,r,s) => p[0]===q[0] && r[0]===s[0] && p[0]===r[0] ?
    Math.max(0,Math.min(Math.max(p[1],q[1]),Math.max(r[1],s[1]))-
      Math.max(Math.min(p[1],q[1]),Math.min(r[1],s[1]))) :
    p[1]===q[1] && r[1]===s[1] && p[1]===r[1] ?
      Math.max(0,Math.min(Math.max(p[0],q[0]),Math.max(r[0],s[0]))-
        Math.max(Math.min(p[0],q[0]),Math.min(r[0],s[0]))) : 0;
  const maxOffset = Math.min(1200,Math.max(160,...boxes.map(box=>Math.max(box.width,box.height))));
  const offsets = Array.from({length:Math.ceil(maxOffset/8)},(_,index)=>(index+1)*8).flatMap(offset=>[-offset,offset]);
  const route = [best[0]];
  for (let i=1;i<best.length;i++) {
    const p=best[i-1], q=best[i], shared=used.some(([r,s])=>sharedLength(p,q,r,s)>6);
    let detour;
    if (shared) {
      const obstacles = [...used,...route.slice(1).map((point,index)=>[route[index],point])];
      const overlap = segments => segments.reduce((total,[u,v]) =>
        total+obstacles.reduce((sum,[r,s])=>sum+sharedLength(u,v,r,s),0),0);
      let leastOverlap = overlap([[p,q]]);
      for (const offset of offsets) {
        const start = p[0]===q[0] ? [p[0]+offset,p[1]] : [p[0],p[1]+offset];
        const end = p[0]===q[0] ? [q[0]+offset,q[1]] : [q[0],q[1]+offset];
        const candidate = [[p,start],[start,end],[end,q]];
        const clear = candidate.every(([u,v]) => {
          const x=Math.min(u[0],v[0]),X=Math.max(u[0],v[0]),y=Math.min(u[1],v[1]),Y=Math.max(u[1],v[1]);
          for (const box of boxes) {
            const pad = (box===a && i===1) || (box===b && i===best.length-1) ? 0 : 4;
            if (X>box.x-pad && x<box.x+box.width+pad &&
                Y>box.y-pad && y<box.y+box.height+pad) return false;
          }
          return true;
        });
        if (!clear) continue;
        const candidateOverlap = overlap(candidate);
        if (candidateOverlap < leastOverlap) { detour=candidate; leastOverlap=candidateOverlap; }
        if (!candidateOverlap) break;
      }
    }
    for (const [u,v] of detour ?? [[p,q]]) if (route.at(-1)[0]!==v[0] || route.at(-1)[1]!==v[1]) route.push(v);
  }
  route.slice(1).forEach((q,i) => used.push([route[i],q]));
  return route;
}

// Leave a short break at a transverse crossing, never at a port or a bend.
export function crossingPath(points, previous) {
  let d = `M${points[0]}`;
  for (let i=1;i<points.length;i++) {
    const a=points[i-1], b=points[i], axis=a[0]===b[0]?1:0, fixed=1-axis;
    const sign=Math.sign(b[axis]-a[axis]), length=Math.abs(b[axis]-a[axis]);
    const cuts=[];
    for (const [p,q] of previous) {
      const t=sign*(p[axis]-a[axis]);
      if (p[axis]===q[axis] && t>6 && t<length-6 &&
          Math.min(p[fixed],q[fixed])<a[fixed] && a[fixed]<Math.max(p[fixed],q[fixed])) cuts.push(t);
    }
    const point=t=>axis===0?[a[0]+sign*t,a[1]]:[a[0],a[1]+sign*t];
    let resume=0;
    for (const t of cuts.sort((u,v)=>u-v)) {
      if (t-4>resume) d+=` L${point(t-4)}`;
      resume=t+4;
      d+=` M${point(resume)}`;
    }
    d+=` L${b}`;
  }
  return d;
}

function classDiagram(svg, data, onOpen, symbols) {
  const ctx = document.createElement('canvas').getContext('2d');
  const measure = (value,font) => { ctx.font=font; return ctx.measureText(value).width; };
  data = {...data, edges:data.edges.map(edge => ({...edge, ends: displayedAssociationEnds(edge)}))};
  const layout = classLayout(data,measure,symbols), missing = [], occupied = [];
  const defs = element('defs');
  for (const [id, path, fill] of [
    ['uml-inheritance', 'M 0 0 L 12 6 L 0 12 Z', '#fff'],
    ['uml-dependency', 'M 0 0 L 12 6 L 0 12', 'none'],
  ]) {
    const marker = element('marker', { id, viewBox: '0 0 12 12', refX: 12, refY: 6, markerWidth: 12, markerHeight: 12, orient: 'auto', markerUnits: 'userSpaceOnUse' });
    marker.append(element('path', { d: path, fill, stroke: '#315b73', 'stroke-width': 1.4 }));
    defs.append(marker);
  }
  svg.append(defs);
  for (const group of layout.groups) {
    svg.append(element('rect', { x: group.x, y: group.y, width: group.width, height: group.height, fill: '#f2f7fa', stroke: '#9ab3c1', rx: 8 }));
    text(svg, group.name, group.x + 12, group.y + 24, { 'font-weight': 600, 'text-anchor': 'start' });
  }
  const used = [], captions = [], associations = new Map();
  const edgeFields = new Map(symbols.map(s=>[s.id,s.fields]));
  const gutters = [Math.min(...layout.nodes.map(n=>n.x))-16,Math.max(...layout.nodes.map(n=>n.x+n.width))+16];
  function drawEdge(edge, boxes) {
    const ends = edgeNodes(edge, layout.nodes);
    if (ends.length !== 2 || ends.some(end => !end)) { missing.push(edge.id); return; }
    const fields = edgeFields.get(edge.id) ?? {};
    let preferred = layout.project ? nativeRoute(...ends,fields.Waypoints,layout.project) : layout.fanRoutes.get(edge);
    if (!layout.project && !preferred && edge.ends && ends[0] !== ends[1] && ends[0].y === ends[1].y) {
      const [a,b] = ends, right = b.x > a.x;
      const x = a.x+a.width*(right ? .85 : .15), side = right ? b.x : b.x+b.width;
      const lane = Math.max(...layout.nodes.filter(n => n.y===a.y &&
        n.x>=Math.min(a.x,b.x) && n.x<=Math.max(a.x,b.x)).map(n=>n.y+n.height)) + 24;
      const endY = b.y + b.height/2, bend = side + (right ? -16 : 16);
      preferred = [[x,a.y+a.height],[x,lane],[bend,lane],[bend,endY],[side,endY]];
    }
    const previous = used.length;
    const path = classRoute(...ends, boxes, used, gutters, preferred,
      layout.fanRoutes.has(edge) && Number.isFinite(branchNumber(edge)),layout.framed);
    const group = element('g', { class: 'symbol uml-association',role:'button',tabindex:0,
      'aria-label':[ends[0].name,edge.label,ends[1].name].filter(Boolean).join(' → ') });
    if (edge.type === 'association') associations.set(edge.id,{group,path});
    group.dataset.symbolId=edge.id;
    group.dataset.text = normalize([edge.label, ...(edge.ends ?? []).map(end => `${end.name} ${end.multiplicity}`)].join(' '));
    interactive(group, edge.target, onOpen);
    group.append(element('path', { class:'association-line', d: crossingPath(path,used.slice(0,previous)),
      fill: 'none', stroke: '#315b73', 'stroke-width': 1.5,
      ...(edge.type === 'dependency' ? { 'stroke-dasharray': '6 4', 'marker-end': 'url(#uml-dependency)' } :
        edge.type === 'generalization' ? { 'marker-end': 'url(#uml-inheritance)' } : {}) }));
    group.append(element('path',{class:'association-hit',d:path.map(([x,y],i)=>`${i?'L':'M'}${x},${y}`).join(' '),
      fill:'none','aria-hidden':'true'}));
    if (edge.ends) {
      const [a,b] = edge.ends;
      const title = element('title');
      title.textContent = `${ends[0].name} (${endCaption(a)||'–'}) → ${ends[1].name} (${endCaption(b)||'–'})` +
        (edge.label ? ` · ${edge.label}` : '');
      group.append(title);
      for (const [i,end] of edge.ends.entries()) {
        if (!endCaption(end)) continue;
        const [x,y] = i ? path.at(-1) : path[0], [u,v] = i ? path.at(-2) : path[1];
        const value = endCaption(end), width = measure(value,'13px Arial');
        const candidates = [];
        for (const distance of [0,12,24,36,48,60,72]) {
          if (x===u) {
            const baseline = y+(v>y ? 16+distance : -6-distance);
            candidates.push([x+6,baseline],[x-6-width,baseline]);
          } else {
            const left = x+(u<x ? -6-width-distance : 6+distance);
            candidates.push([left,y-6],[left,y+16]);
          }
        }
        captions.push({group,value,width,candidates,end:true});
      }
    }
    if (edge.label && (!layout.project || fields.ViewShowName !== 'false')) {
      const label = edge.label === 'Aggregates' ? 'Aggregation' : edge.label;
      const segments = path.slice(1).map((p,i)=>[path[i],p]).sort(([a,b],[c,d])=>
        Math.hypot(c[0]-d[0],c[1]-d[1])-Math.hypot(a[0]-b[0],a[1]-b[1]));
      const width = measure(label,'600 14px Arial'), candidates = [];
      for (const [[x1,y1],[x2,y2]] of segments) for (const t of [.5,.35,.65,.2,.8]) {
        const x=x1+(x2-x1)*t, y=y1+(y2-y1)*t;
        if (x1===x2) candidates.push([x+8,y+4],[x-width-8,y+4]);
        else candidates.push([x-width/2,y-7],[x-width/2,y+18]);
      }
      captions.push({group,value:label,width,candidates,end:false});
    }
    svg.append(group);
  }
  const nodesById = new Map(layout.nodes.map(node => [node.id, node]));
  const noteTargets = new Map();
  for (const symbol of symbols) {
    if (symbol.nativeClass !== '_Ent2_NoteLink') continue;
    const note = symbol.relations.find(r => r.role === '_Ent2_NoteLink_To_Note')?.item;
    const target = symbol.relations.find(r => r.role === '_Ent2_AttachedNoteLink_To_Symbol')?.item;
    const node = nodesById.get(target?.id);
    if (!note || !node) continue;
    if (!noteTargets.has(note.id)) noteTargets.set(note.id, new Set());
    noteTargets.get(note.id).add(node);
  }
  const noteBoxes = [];
  let nextY = 25, left = 0, right = layout.width;
  const firstColumn = Math.min(...layout.nodes.map(node => node.x));
  const centerY = node => node.y + node.height / 2;
  const attached = data.notes.filter(note => noteTargets.has(note.id)).map(note => ({
    note, nodes: [...noteTargets.get(note.id)],
    preferredY: Math.min(...[...noteTargets.get(note.id)].map(centerY)),
  })).sort((a, b) => a.preferredY - b.preferredY);
  for (const { note, nodes, preferredY } of attached) {
    const wrapped = lines(note.text, 48), height = wrapped.length * 20 + 30;
    const y = Math.max(nextY, preferredY - height / 2);
    const boxWidth = Math.max(100, ...wrapped.map(line => measure(line, '14px Arial') + 30));
    const onLeft = nodes.every(node => node.x === firstColumn);
    const x = onLeft ? -boxWidth - 25 : layout.width;
    noteBoxes.push({ x, y, width: boxWidth, height, wrapped, nodes });
    nextY = y + height + 25;
    left = Math.min(left, x - 25);
    right = Math.max(right, x + boxWidth + 25);
  }
  const boxes = [...layout.nodes,...noteBoxes];
  for (const edge of layout.fanRoutes.keys()) drawEdge(edge, boxes);
  for (const edge of data.edges) if (!layout.fanRoutes.has(edge)) drawEdge(edge, boxes);
  for (const symbol of symbols) {
    if (symbol.nativeClass !== '_Ent2_CDAssociationLink') continue;
    const target = suffix => symbol.relations?.find(r=>r.role===`_Ent2_CDAssociationLink_To_${suffix}`)?.item.id;
    const association = associations.get(target('CDAssociation')), node = nodesById.get(target('CDClass'));
    if (!association || !node) { missing.push(symbol.id); continue; }
    // Attach to a segment interior, not a class endpoint or a corner.
    const {group,path} = association, cx = node.x+node.width/2, cy = node.y+node.height/2;
    const anchors = path.slice(1).map(([x,y],i)=>[(x+path[i][0])/2,(y+path[i][1])/2]);
    const distance = ([x,y]) => Math.hypot(x-cx,y-cy);
    const [x,y] = anchors.sort((a,b)=>distance(a)-distance(b))[0];
    const port = x>=node.x && x<=node.x+node.width ? [x,y<cy?node.y:node.y+node.height] :
      y>=node.y && y<=node.y+node.height ? [x<cx?node.x:node.x+node.width,y] : null;
    const previous = used.length;
    const route = classRoute(node,{x,y,width:0,height:0},boxes,used,gutters,port && [port,[x,y]]);
    const d = crossingPath(route,used.slice(0,previous));
    group.append(element('path',{class:'association-line',d,fill:'none',stroke:'#315b73','stroke-width':1.5,'stroke-dasharray':'8 5'}));
    group.append(element('path',{class:'association-hit',d,fill:'none','aria-hidden':'true'}));
  }
  for (const [index,box] of noteBoxes.entries()) {
    for (const node of box.nodes) {
      const points = classRoute(node,box,boxes,used,gutters).map(p=>p.join(',')).join(' ');
      const connection = {'data-connection':`class-note-${index}-${node.id}`};
      svg.append(element('polyline', {points,fill:'none',stroke:'#738796','stroke-width':1.5,
        'stroke-dasharray':'6 4',class:'edge',role:'button',tabindex:0,'aria-label':'Note connection',...connection}));
      svg.append(element('polyline',{points,class:'connection-hit','aria-hidden':'true',...connection}));
    }
  }
  // Place end labels first, after all connector geometry is known.
  for (const {group,value,width,candidates,end} of captions.sort((a,b)=>Number(b.end)-Number(a.end))) {
    let best, min = Infinity;
    const consider = (x,y) => {
      const l=x-2, r=x+width+2, t=y-15, b=y+4;
      const intersects = (x1,y1,x2,y2) => x1<r && x2>l && y1<b && y2>t;
      const score = boxes.filter(n=>intersects(n.x,n.y,n.x+n.width,n.y+n.height)).length*1000 +
        occupied.filter(n=>intersects(...n)).length*100 +
        used.filter(([p,q])=>intersects(Math.min(p[0],q[0]),Math.min(p[1],q[1]),
          Math.max(p[0],q[0]),Math.max(p[1],q[1]))).length;
      if (score<min) { min=score; best=[x,y]; }
    };
    for (const [x,y] of candidates) {
      consider(x,y);
      if (!min) break;
    }
    for (let distance=20; distance<=240 && min>=100; distance+=20) {
      for (const [x,y] of candidates) {
        for (const [dx,dy] of [[0,-distance],[0,distance],[-distance,0],[distance,0]])
          consider(x+dx,y+dy);
        if (min<100) break;
      }
    }
    const [x,y]=best;
    occupied.push([x-2,y-15,x+width+2,y+4]);
    text(group,value,x,y,{'text-anchor':'start',...(end ? {'font-size':13,class:'association-caption'} : {'font-weight':600})});
  }
  for (const node of layout.nodes) {
    const group = element('g', { class: 'symbol uml-class', 'aria-label': node.name });
    group.dataset.symbolId=node.id;
    group.dataset.copyText = [node.stereotype && `«${node.stereotype}»`,node.name,
      ...node.attributes.map(member=>memberLabel(member,false,node.signature)),
      ...node.operations.map(member=>memberLabel(member,true,node.signature))].filter(Boolean).join('\n');
    group.dataset.text = normalize([node.name, ...node.attributes.map(item => memberLabel(item, false)), ...node.operations.map(item => memberLabel(item, true, true))].join(' '));
    interactive(group, node.target, onOpen);
    const palette = stereotypePalette(node.kind);
    group.append(element('rect', { x: node.x, y: node.y, width: node.width, height: node.height, fill: node.kind==='business' ? '#00d6dc' : palette.fill, stroke: node.kind==='business' ? '#315cce' : '#111', 'stroke-width': 1.5 }));
    if (node.kind === 'interface') group.classList.add('interface-class');
    if (node.stereotype) text(group, `«${node.stereotype}»`, node.x + node.width / 2, node.y + 16, { 'font-size': 13 });
    text(group, node.name, node.x + node.width / 2, node.y + (node.stereotype ? 37 : 28), { 'font-size': 16, 'font-weight': 600, 'font-style': node.isAbstract ? 'italic' : 'normal' });
    let y = node.y + 49;
    if (node.attributes.length || node.operations.length) group.append(element('line', { x1: node.x, y1: y, x2: node.x + node.width, y2: y, stroke: '#8fa7b4' }));
    const drawMembers = section => node[section].forEach((member,i) => {
      const x = node.x + 10, rows = node.memberRows[section][i];
      const label = text(group, rows.length === 1 ? rows[0] : '', x, y += 21, {
        'text-anchor':'start', 'font-style':section === 'operations' && member.isAbstract ? 'italic' : 'normal',
        'text-decoration':member.isStatic ? 'underline' : 'none' });
      label.dataset.copyText = memberLabel(member,section==='operations',node.signature);
      if (section==='attributes') label.dataset.attributeName = member.name;
      if (rows.length > 1) {
        label.dataset.wrapped = 'true';
        label.setAttribute('style','white-space:pre');
        rows.forEach((line,j) => {
          if (j) {
            y += 18;
            group.append(element('path',{d:`M${x+7} ${y-12} v7 h10`,fill:'none',stroke:'#8fa7b4','pointer-events':'none','aria-hidden':'true'}));
          }
          const span = element('tspan',{x:x+(j ? continuationIndent : 0),y});
          span.textContent = line;
          label.append(span);
        });
      }
      interactive(label, member.target, onOpen);
    });
    drawMembers('attributes');
    if (node.attributes.length && node.operations.length) {
      y += 15;
      group.append(element('line', { x1: node.x, y1: y, x2: node.x + node.width, y2: y, stroke: '#8fa7b4' }));
    }
    drawMembers('operations');
    svg.append(group);
  }
  let y = Math.max(layout.height, nextY);
  for (const note of data.notes) {
    if (noteTargets.has(note.id)) continue;
    const wrapped = lines(note.text, 110);
    noteBoxes.push({ x: 25, y, width: layout.width - 50, height: wrapped.length * 20 + 30, wrapped });
    y += wrapped.length * 20 + 55;
  }
  for (const { x, y, width, height, wrapped } of noteBoxes) {
    svg.append(element('rect', { x, y, width, height, fill: '#fffbe8', stroke: '#c4b878' }));
    const caption = text(svg,'',x+15,y+24,{'text-anchor':'start'});
    caption.dataset.wrapped = 'true';
    wrapped.forEach((line,index)=>{
      const span = element('tspan',{x:x+15,y:y+24+index*20});
      span.textContent = line;
      caption.append(span);
    });
  }
  let top = 0, bottom = y + 20;
  for (const [a,b] of used) {
    left = Math.min(left,a[0],b[0]);
    right = Math.max(right,a[0],b[0]);
    top = Math.min(top,a[1],b[1]);
    bottom = Math.max(bottom,a[1],b[1]);
  }
  for (const [l,t,r,b] of occupied) {
    left = Math.min(left,l-8);
    right = Math.max(right,r+8);
    top = Math.min(top,t-8);
    bottom = Math.max(bottom,b+8);
  }
  return { box: [left, top, right - left, bottom - top],
    notice: missing.length ? `${missing.length} connections do not have both endpoints displayed.` : '' };
}

function stereotypePalette(stereotype) {
  return { fill: stereotype === 'interface' ? '#0000c0' : stereotype === 'user' ? '#00df00' : 'white' };
}

function sequenceDiagram(svg, data, onOpen, options) {
  const layout = options.sequenceLayout ?? sequenceLayout(data, options), positions = new Map(layout.participants.map(participant => [participant.id, participant.x]));
  const captions = document.createElement('canvas').getContext('2d');
  captions.font = '12px Arial, sans-serif';
  let width = layout.width;
  const caption = (group, line, x, y) => {
    text(group, line, x, y, { 'font-size': 12, 'text-anchor': 'start' });
    width = Math.max(width, x + captions.measureText(line).width + 12);
  };
  const defs = element('defs');
  const marker = element('marker', { id: 'uml-message-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  marker.append(element('path', { d: 'M 0 0 L 10 5 L 0 10 Z', fill: '#111' }));
  defs.append(marker);
  const eventMarker = element('marker', { id: 'uml-event-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  eventMarker.append(element('path', { d: 'M 0 0 L 10 5 L 0 10', fill: 'none', stroke: '#315b73' }));
  defs.append(eventMarker);
  for (const event of [false,true]) {
    const traced = element('marker',{id:event ? 'uml-event-arrow-traced' : 'uml-message-arrow-traced',
      viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:7,markerHeight:7,orient:'auto-start-reverse'});
    traced.append(element('path',{d:event ? 'M 0 0 L 10 5 L 0 10' : 'M 0 0 L 10 5 L 0 10 Z',
      class:event ? 'connection-marker-open' : 'connection-marker-filled'}));
    defs.append(traced);
  }
  svg.append(defs);
  const heading = text(svg, data.title ?? '', 12, 19, { 'text-anchor': 'start', 'text-decoration': 'underline', 'font-weight': 'bold' });
  interactive(heading, { id: 'current' }, onOpen, 'callers');
  svg.append(element('rect', { x: layout.descriptionX, y: 58, width: 76, height: 18, fill: 'white', stroke: '#222' }));
  text(svg, 'Description', layout.descriptionX + 38, 72, { 'font-size': 12 });
  for (const x of layout.boundaries)
    svg.append(element('line', { x1: x, x2: x, y1: 76, y2: layout.height, stroke: '#555', 'stroke-dasharray': '16 7' }));
  for (const [index, participant] of layout.participants.entries()) {
    svg.append(element('line', { x1: participant.x, y1: 76, x2: participant.x, y2: layout.height - 12, stroke: '#222' }));
    if (participant.systemBoundary) {
      svg.append(element('rect', { x: participant.x - 3, y: 76, width: 6, height: layout.height - 88, fill: '#ccc', stroke: '#222' }));
      continue;
    }
    const group = element('g', { class: 'symbol uml-lifeline', 'aria-label': participant.name });
    group.dataset.text = normalize(participant.name);
    group.dataset.symbolId=participant.id;
    interactive(group, participant.target, onOpen, participant.target?.nativeClass === '_Ent2_Class' ? 'class' : undefined);
    const labels = [...[participant.stereotype, ...(participant.custom ?? [])].filter(Boolean).map(s => `«${s}»`),
      ...(participant.instance ? [participant.instance] : []), `:${participant.target?.name ?? participant.name}`];
    group.dataset.copyText = labels.join('\n');
    const gap = Math.min(participant.x - (layout.participants[index - 1]?.x ?? -Infinity),
      (layout.participants[index + 1]?.x ?? Infinity) - participant.x);
    const width = Math.max(28, Math.min(gap - 4, Math.max(...labels.map(s => s.length * 7 + 10))));
    const height = labels.length * 14 + 4, top = 76 - height;
    const { fill } = stereotypePalette(participant.stereotype);
    group.append(element('rect', { x: participant.x - width / 2, y: top, width, height, fill, stroke: '#111' }));
    labels.forEach((line, i) => text(group, line, participant.x, top + 13 + i * 14, {
      class: participant.stereotype === 'interface' ? 'interface-label' : 'participant-label', 'font-size': 12,
      'text-decoration': i >= labels.length - 2 ? 'underline' : 'none',
      ...(line.length * 6.5 > width - 4 ? { textLength: width - 4, lengthAdjust: 'spacingAndGlyphs' } : {}) }));
    svg.append(group);
  }
  if (!options.comparison && layout.participants.length) {
    const x = layout.participants[0].x;
    const divider = element('line', { class:'sequence-divider', x1:x, x2:x, y1:76, y2:layout.height-12 });
    const title = element('title');
    title.textContent = 'Drag to resize step descriptions';
    divider.append(title);
    svg.append(divider);
  }
  const chunks=[], stepGuides=new Map();
  let layer=svg, step;
  for (const [rowIndex,row] of layout.rows.entries()) {
    if(options.comparison && layout.rows.length>100) {
      if(!chunks.length || row.y-chunks.at(-1).top>=640) {
        layer=element('g',{class:'sequence-chunk'});
        svg.append(layer);
        chunks.push({node:layer,top:row.y-40,bottom:row.y});
      }
      const chunk=chunks.at(-1);
      chunk.bottom=Math.max(chunk.bottom,row.y+row.height+32);
    }
    if (row.startsUnplaced)
      text(layer, `Steps without verified order (${data.unplacedCount})`, 12, row.y - 22,
        { 'text-anchor': 'start', 'font-size': 14, 'font-weight': 'bold' });
    const group = element('g', { class: `symbol uml-sequence-${row.kind}` });
    group.dataset.symbolId=row.id;
    if (row.kind !== 'note') {
      group.setAttribute('data-connection',`sequence-${row.id ?? rowIndex}`);
      group.setAttribute('role','button');
      group.setAttribute('tabindex','0');
      group.setAttribute('aria-label',row.label || 'Connection');
    }
    group.dataset.text = normalize(row.kind === 'note' ? row.text : row.label);
    group.dataset.copyText = row.kind==='note' ? row.text : row.label?.replace(/^«probe»\s*/,'') ?? '';
    let endpointX, endpointY;
    if (row.kind === 'note') {
      if (step && !row.startsUnplaced) {
        const y = row.y - 13 - sequenceTopPadding;
        layer.append(element('line', { class:'sequence-step-separator', x1:12, y1:y,
          x2:layout.descriptionX + layout.descriptionWidth + 32, y2:y, 'aria-hidden':'true' }));
      }
      interactive(group, { id: row.id }, onOpen);
      const title = element('title');
      title.textContent = row.text;
      group.append(title);
      const x = layout.descriptionX + row.indent;
      step = {id:row.id, group, x, y:row.y-6, lines:row.lines};
      text(group, row.number ?? '', 12, row.y, { class: 'sequence-step-number', 'text-anchor': 'start', 'font-size': 12 });
      row.lines.forEach((line, index) => text(group, line, x, row.y + index * sequenceLineHeight, { 'text-anchor': 'start', 'font-size': 12 }));
    } else if (row.kind === 'probe') {
      const x = positions.get(row.participant);
      if (x === undefined) throw new Error('Missing verified probe participant.');
      endpointX=x; endpointY=row.y-6;
      interactive(group, row.target, onOpen, 'sequence');
      group.append(element('line', { x1: x, y1: row.y - 6, x2: x + 145, y2: row.y - 6, stroke: '#111' }),
        element('circle', { cx: x + 145, cy: row.y - 6, r: 4, fill: 'white', stroke: '#111' }));
      group.append(element('line',{x1:x,y1:row.y-6,x2:x+145,y2:row.y-6,class:'connection-hit','aria-hidden':'true'}));
      row.lines.forEach((line, index) => caption(group, line, x + 35, row.y + 8 + index * sequenceLineHeight));
    } else {
      const source = positions.get(row.source), destination = positions.get(row.destination);
      if (source === undefined || destination === undefined) throw new Error('Missing verified sequence participant.');
      endpointX=Math.min(source,destination); endpointY=row.y;
      interactive(group, row.target, onOpen, 'message');
      const arrow = row.event ? 'url(#uml-event-arrow)' : 'url(#uml-message-arrow)';
      if (source === destination) group.append(element('polyline', { points: `${source},${row.y} ${source + 90},${row.y} ${source + 90},${row.y + 28} ${source},${row.y + 28}`,
        stroke: '#315b73', fill: 'none', 'marker-end': arrow, 'stroke-width': 1.5,
        class:`sequence-message-line${row.event ? ' sequence-event-line' : ''}` }));
      else group.append(element('line', { x1: source, y1: row.y, x2: destination, y2: row.y, stroke: '#111',
        'marker-end': arrow, 'stroke-width': 1.5,class:`sequence-message-line${row.event ? ' sequence-event-line' : ''}` }));
      group.append(source === destination
        ? element('polyline',{points:`${source},${row.y} ${source+90},${row.y} ${source+90},${row.y+28} ${source},${row.y+28}`,class:'connection-hit','aria-hidden':'true'})
        : element('line',{x1:source,y1:row.y,x2:destination,y2:row.y,class:'connection-hit','aria-hidden':'true'}));
      if (!row.event) group.append(element('rect', { x: destination - 3, y: row.y, width: 6, height: 10, fill: '#ccc', stroke: '#222' }));
      const captionX = source === destination ? source + 45 : (source + destination) / 2;
      row.lines.forEach((line, index) => caption(group, line, captionX, row.y + 13 + index * sequenceLineHeight));
    }
    layer.append(group);
    if (endpointX !== undefined && row.stepId && row.stepId === step?.id) {
      step.right ??= step.lines.reduce((right,line)=>Math.max(right,step.x+captions.measureText(line).width),step.x);
      const guide=element('line',{class:'sequence-step-guide',x1:Math.min(step.right+5,endpointX),y1:step.y,
        x2:endpointX,y2:endpointY,'aria-hidden':'true'});
      layer.append(guide);
      if (!stepGuides.has(step.group)) stepGuides.set(step.group,[]);
      stepGuides.get(step.group).push(guide);
      stepGuides.set(group,[guide]);
    }
    if (row.guideEnd !== undefined) {
      const x = layout.descriptionX + Math.min(row.indent + 18, 180) - 10;
      layer.append(element('line', { class: 'sequence-branch-guide', x1:x, x2:x,
        y1:row.y + row.height - 12, y2:row.guideEnd, 'aria-hidden':'true' }));
    }
  }
  return { box: [0, 0, width, layout.height], chunks, stepGuides, layout,
    notice: '' };
}

export function renderUml(svg, data, onOpen, options = {}) {
  if (data.kind === 'class') {
    const showAssociatedAttributes = options.showAssociatedAttributes !== false;
    const symbols = new Map((options.symbols ?? []).map(symbol => [symbol.id, symbol.fields ?? {}]));
    const visible = {...data, classes:data.classes.map(c => {
      const fields = symbols.get(c.id) ?? {};
      const attributes = c.attributes.filter(attribute => visibleClassAttribute(attribute,fields,showAssociatedAttributes));
      return {...c, attributes, operations:options.showOperations === false ? [] : c.operations};
    })};
    return classDiagram(svg, visible, onOpen, options.symbols ?? []);
  }
  if (data.kind === 'sequence') return sequenceDiagram(svg, data, onOpen, options);
  throw new Error('Unsupported UML diagram representation.');
}
