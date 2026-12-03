import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, rename, readdir, unlink, writeFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { diagramLabel, tableColumnLabel, textMatches } from './web/diagram.mjs';
import { displayedAssociationEnds, memberLabel, sequenceLayout, visibleClassAttribute } from './web/uml.mjs';

export function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('sk');
}

export function identity(selection) {
  return createHash('sha256').update(JSON.stringify([
    selection.server.toLowerCase(), selection.repository, selection.model,
    ...(selection.modelId ? [selection.modelId] : []),
    ...(selection.copyId ? [selection.copyId] : []),
  ])).digest('hex');
}

export function isDiagram(type) {
  return /\bdiagram\b/i.test(type);
}

export function readyToCompare(copy) {
  if (copy?.complete !== true) return false;
  const details=new Map(copy.details);
  return copy.entries.every(e=>!isDiagram(e.type) || Array.isArray(details.get(e.id)?.diagram?.symbols));
}

const textIndex = new WeakMap();
const diagramIndex = new WeakMap();
const compact = value => normalize(value).replace(/\s+/g, '');

function* diagramLabels({uml, symbols = [], tableData},showAttributes,showOperations) {
  if (uml?.kind === 'sequence') {
    const layout = sequenceLayout(uml, {detailedSteps:true,symbols});
    for (const p of layout.participants) if (!p.systemBoundary) {
      for (const s of [p.stereotype,...(p.custom ?? [])]) if (s) yield `«${s}»`;
      yield p.instance;
      yield `:${p.target?.name ?? p.name}`;
    }
    for (const row of layout.rows) {
      if (row.kind === 'note') yield row.number;
      yield* row.lines;
    }
    for (const symbol of symbols) if (symbol.nativeClass === '_Ent2_Note')
      yield symbol.fields.Text || symbol.fields.Description?.replace(/<[^>]+>/g,' ');
    return;
  }
  if (uml?.kind === 'class') {
    const fields = new Map(symbols.map(s=>[s.id,s.fields]));
    for (const c of uml.classes) {
      yield c.name;
      const f = fields.get(c.id) ?? {};
      if (f.ViewShowStereotype !== 'false' && c.stereotype) yield `«${c.stereotype}»`;
      if (f.ViewShowCustomStereotype === 'true') for (const s of c.custom ?? []) yield `«${s}»`;
      for (const a of c.attributes) if (visibleClassAttribute(a,f,showAttributes)) yield memberLabel(a,false);
      if (showOperations) for (const o of c.operations) yield memberLabel(o,true,c.signature);
    }
    for (const edge of uml.edges) {
      yield edge.label === 'Aggregates' ? 'Aggregation' : edge.label;
      for (const end of displayedAssociationEnds(edge) ?? []) yield [end.name,end.multiplicity].filter(Boolean).join(' ');
    }
    for (const note of uml.notes) yield note.text;
    return;
  }
  const tables = new Map(tableData?.tables.map(t=>[t.id,t]));
  for (const {id,fields:f,nativeClass:cls = '',eventActionText,target,relations} of symbols) {
    if (!f || cls === '_Ent2_FrameBox' || cls === '_Ent2_SDSynchronizationBar' || cls === '_Ent2_NoteLink') continue;
    const table = tables.get(id);
    if (table) {
      if (f.ViewShowName !== 'false') yield table.name;
      if (f.ViewShowColumns !== 'false') for (const column of table.columns) yield tableColumnLabel(column,f);
    } else if (cls.startsWith('_Ent2_BPMN') || cls === '_Ent2_SDTransition' || cls === '_Ent2_TRDRelationship') {
      yield diagramLabel(f);
      if (cls === '_Ent2_SDTransition' && f.ViewShowEAB !== 'false') yield eventActionText;
    } else if (f.ViewShowName !== 'false' || cls === '_Ent2_Note') {
      const stateName = cls.startsWith('_Ent2_SD') && (target?.name || relations?.find(r=>r.role === '_Ent2_SDBasicState_To_State')?.item.name);
      yield stateName || f['Dictionary Item Name'] || f.Text || f.Description?.replace(/<[^>]+>/g,' ').replace(/&nbsp;/gi,' ') ||
        (!f.Name?.includes('::') && f.Name);
    }
  }
}

function contentMatch(diagram, needle, query, showAttributes, showOperations) {
  if (!diagram) return null;
  const key = diagram.uml?.kind === 'class' ? `${showAttributes}:${showOperations}` : '';
  let index = diagramIndex.get(diagram);
  if (index?.key !== key) {
    const labels = Array.from(diagramLabels(diagram,showAttributes,showOperations)).filter(Boolean).map(label=>[String(label),compact(label)]);
    diagramIndex.set(diagram,index = {key,labels});
  }
  let count = 0, snippet;
  for (const [label,text] of index.labels) {
    for (let i=text.indexOf(needle); i!==-1; i=text.indexOf(needle,i+needle.length)) {
      count++;
      if (snippet === undefined) {
        const [start,end] = textMatches(label,query)[0];
        snippet = (start > 32 ? '…' : '') + label.slice(Math.max(0,start-32),end+49) + (end+49 < label.length ? '…' : '');
      }
    }
  }
  return count ? {count,snippet} : null;
}

function searchableName(entry) {
  return normalize(entry.name).replace(/\s+/g, '');
}

export function searchable(entry, detail) {
  const cached = textIndex.get(entry);
  if (cached && cached.detail === detail) return cached.text;
  const text = [entry.name, entry.path, entry.type,
    ...Object.values(detail?.attributes ?? {}),
  ].map(value=>normalize(value).replace(/\s+/g, '')).join('\n');
  textIndex.set(entry, { detail, text });
  return text;
}

export function search(entries, details, { query = '', kind = '', type = '', offset = 0, limit = 80, showAttributes = true, showOperations = true } = {}) {
  const words = normalize(query).trim().split(/\s+/).filter(Boolean);
  const matches = [];
  const grouped = kind === 'diagrams' && words.length > 0;
  const content = new Map(), needle = words.join('');
  for (const entry of entries.values()) {
    if (kind === 'diagrams' && !isDiagram(entry.type)) continue;
    if (kind === 'dictionary' && isDiagram(entry.type)) continue;
    if (type && entry.type !== type) continue;
    if (words.length) {
      const text = kind === 'diagrams' ? searchableName(entry) : searchable(entry, details.get(entry.id));
      const byName = words.every(word => text.includes(word));
      if (grouped) {
        const hit = contentMatch(details.get(entry.id)?.diagram,needle,query,showAttributes,showOperations);
        if (hit) content.set(entry.id,{...hit,byName});
        if (!hit && !byName) continue;
      } else if (!byName) continue;
    }
    matches.push(entry);
  }
  matches.sort((a, b) => a.name.localeCompare(b.name, 'sk') || a.id.localeCompare(b.id));
  const items = matches.slice(offset, offset + limit);
  return { total: matches.length, items, ...(grouped ? {content:Object.fromEntries(items.filter(e=>content.has(e.id)).map(e=>[e.id,content.get(e.id)]))} : {}) };
}

export class Cache {
  constructor(directory) {
    this.directory = directory;
    this.writes = Promise.resolve();
    this.generations = new Map();
  }
  filename(selection) { return path.join(this.directory, `${identity(selection)}.json`); }
  enqueue(action) {
    const operation = this.writes.then(action);
    this.writes = operation.catch(() => {});
    return operation;
  }
  parts(file, generation) {
    if(generation!=='legacy' && !/^[0-9a-f-]{36}$/.test(generation)) throw new Error('Invalid local copy generation.');
    return path.join(`${file}.parts`,generation);
  }
  partName(id) { return createHash('sha256').update(id).digest('hex')+'.json'; }
  async writePart(dir,id,detail,extra,updatedAt) {
    const file=path.join(dir,this.partName(id));
    await writeFile(file+'.tmp',JSON.stringify({id,detail,extra,updatedAt}),{mode:0o600});
    await rename(file+'.tmp',file);
  }
  remove(selection) {
    const file=this.filename(selection);
    return this.enqueue(async()=>{
      await unlink(file);
      this.generations.delete(file);
      await rm(file+'.parts',{recursive:true,force:true});
    });
  }
  async listParts(dir) {
    try {return (await readdir(dir)).filter(f=>/^[a-f0-9]{64}\.json$/.test(f));}
    catch(e){if(e.code==='ENOENT' && path.basename(dir)==='legacy')return []; throw e;}
  }
  load(selection) {return this.enqueue(()=>this.readCopy(selection));}
  loadDiagram(selection,id) {
    return this.enqueue(async()=>{
      const file=this.filename(selection);
      const generation=this.generations.get(file);
      if (!generation) throw new Error('Local copy changed. Compare the copies again.');
      const part=path.join(this.parts(file,generation),this.partName(id));
      let detail;
      try { detail=JSON.parse(await readFile(part,'utf8')).detail; }
      catch(error) {
        if(error.code!=='ENOENT'||generation!=='legacy')throw error;
        detail=new Map(JSON.parse(await readFile(file,'utf8')).details).get(id);
      }
      if(!detail?.diagram)throw new Error('The saved diagram is unavailable.');
      return {...detail.diagram,relations:detail.relations??[]};
    });
  }
  async readCopy(selection) {
    const file=this.filename(selection);
    let text;
    try {text=await readFile(file,'utf8');}
    catch(e){if(e.code==='ENOENT')return null;throw e;}
    try {
      const data = JSON.parse(text);
      if (![1,2].includes(data.version) || identity(data.selection) !== identity(selection) || !Array.isArray(data.entries) ||
          !Array.isArray(data.details)) throw new Error('Invalid local model copy format.');
      const generation=data.version===1?'legacy':data.generation,dir=this.parts(file,generation);
      const entries=new Map(data.entries.map(e=>[e.id,e])),details=new Map(data.details);
      for(const name of await this.listParts(dir)){
        const part=JSON.parse(await readFile(path.join(dir,name),'utf8'));
        if(name!==this.partName(part.id) || !part.detail)throw new Error('Invalid saved detail.');
        details.set(part.id,part.detail);
        for(const entry of part.extra)if(!entries.has(entry.id))entries.set(entry.id,entry);
        if(part.updatedAt && (!data.updatedAt || part.updatedAt>data.updatedAt))data.updatedAt=part.updatedAt;
      }
      this.generations.set(file,generation);
      data.version=1;delete data.generation;
      data.entries=[...entries.values()];data.details=[...details];
      return data;
    } catch (error) {
      throw new Error(`Cannot load the local copy: ${error.message}`, { cause: error });
    }
  }
  saveDetail(selection,id,detail,extra,updatedAt) {
    const file=this.filename(selection);
    return this.enqueue(async()=>{
      const generation=this.generations.get(file);
      if(!generation)throw new Error('No saved catalog for diagram data.');
      const dir=this.parts(file,generation);
      if(generation==='legacy')await mkdir(dir,{recursive:true});
      await this.writePart(dir,id,detail,extra,updatedAt);
    });
  }
  save(data) {
    const file=this.filename(data.selection);
    return this.enqueue(async()=>{
      const previous=this.generations.get(file);
      const generation=randomUUID(),dir=this.parts(file,generation);
      await mkdir(dir,{recursive:true});
      try {
        for(const [id,detail] of data.details)await this.writePart(dir,id,detail,[],data.updatedAt);
        await writeFile(file+'.tmp',JSON.stringify({...data,version:2,generation,details:[]}),{mode:0o600});
        await rename(file+'.tmp',file);
      } catch(error){await rm(dir,{recursive:true,force:true});throw error;}
      this.generations.set(file,generation);
      if(previous)await rm(this.parts(file,previous),{recursive:true,force:true});
    });
  }
  history() {return this.enqueue(()=>this.readHistory());}
  async loadCopyVersions() {
    if (this.copyVersions) return this.copyVersions;
    return this.enqueue(async () => {
      if (this.copyVersions) return this.copyVersions;
      const versions = new Map(), counts = new Map();
      await mkdir(this.directory, { recursive: true });
      for (const file of await readdir(this.directory)) {
        if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
        const { selection } = JSON.parse(await readFile(path.join(this.directory, file), 'utf8'));
        const prefix = `${selection.repository} / ${selection.model} _`;
        const name = selection.downloadName ?? selection.localName;
        if (!selection.copyId || !name?.startsWith(prefix)) continue;
        const match = /^(\d{6})(?:_v([1-9]\d*))?$/.exec(name.slice(prefix.length));
        if (!match) continue;
        const key = `${identity({ ...selection, copyId: undefined })}:${match[1]}`;
        // Earlier releases gave repeated downloads the same unsuffixed name.
        const count = (counts.get(key) ?? 0) + 1;
        counts.set(key, count);
        versions.set(key, Math.max(count, versions.get(key) ?? 0, Number(match[2] ?? 1)));
      }
      this.copyVersions = versions;
      return versions;
    });
  }
  renameCopy(selection, name) {
    return this.enqueue(async () => {
      const source = this.filename(selection);
      const data = JSON.parse(await readFile(source, 'utf8'));
      const renamed = { ...data.selection, copyId: selection.copyId ?? randomUUID(), localName: name };
      const target = this.filename(renamed);
      const generation = data.version === 1 ? 'legacy' : data.generation;
      try {
        if (source !== target) {
          const parts = this.parts(source, generation);
          const files = await this.listParts(parts);
          if (files.length || generation !== 'legacy') {
            await cp(parts, this.parts(target, generation), { recursive: true });
            if (files.length) data.updatedAt = (await stat(parts)).mtime.toISOString();
          }
        }
        await writeFile(target + '.tmp', JSON.stringify({ ...data, selection: renamed }), { mode: 0o600 });
        await rename(target + '.tmp', target);
      } catch (error) {
        await rm(target + '.tmp', { force: true });
        if (source !== target) await rm(target + '.parts', { recursive: true, force: true });
        throw error;
      }
      if (source !== target) {
        await unlink(source);
        this.generations.delete(source);
        await rm(source + '.parts', { recursive: true, force: true });
      }
      return renamed;
    });
  }
  async readHistory() {
    let files;
    try { files = await readdir(this.directory); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const result = [];
    for (const file of files.filter(file => /^[a-f0-9]{64}\.json$/.test(file))) {
      const data = JSON.parse(await readFile(path.join(this.directory, file), 'utf8'));
      if (![1,2].includes(data.version)) throw new Error(`Unsupported local copy version: ${file}`);
      if (data.complete !== true) continue;
      const dir=this.parts(path.join(this.directory,file),data.version===1?'legacy':data.generation);
      const parts=new Set(await this.listParts(dir)),inline=new Map(data.details);
      const comparable=data.entries.every(e=>!isDiagram(e.type) || parts.has(this.partName(e.id)) || Array.isArray(inline.get(e.id)?.diagram?.symbols));
      const updatedAt=parts.size && !data.selection.copyId?(await stat(dir)).mtime.toISOString():data.updatedAt;
      result.push({ selection: data.selection, updatedAt, count: data.entries.length, complete: data.complete, comparable });
    }
    return result.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }
}

export function validateSelection(input) {
  if (!input || typeof input !== 'object') throw new Error('Missing model selection.');
  const result = {};
  for (const field of ['server', 'repository', 'model']) {
    const value = input[field];
    if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\u0000-\u001f\\/]/.test(value)) {
      throw new Error(`Invalid parameter ${field}.`);
    }
    if (input.modelId !== undefined) {
      if (typeof input.modelId !== 'string' || !/^[a-f0-9]{16}$/i.test(input.modelId)) throw new Error('Invalid parameter modelId.');
      result.modelId = input.modelId.toLowerCase();
    }
    result[field] = value.trim();
  }
  if (input.copyId !== undefined) {
    if (typeof input.copyId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.copyId))
      throw new Error('Invalid parameter copyId.');
    result.copyId = input.copyId;
  }
  return result;
}

export function validateId(id) {
  if (!/^[a-f0-9-]{1,80}$/i.test(id)) throw new Error('Invalid object identifier.');
  return id;
}
