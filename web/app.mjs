import { Diagram, textMatches } from './diagram.mjs';
import { comparisonSequenceLayouts, descriptionText } from './uml.mjs';
import { groupRelationshipCategories, groupRelationshipChildren, sequenceOwners, sequenceProbes } from './relationships.mjs';
import { searchableSelect } from './searchable-select.mjs';
import { renderChangelog } from './changelog.mjs';
import { orderedTabs, tabDropOrder } from './tab-order.mjs';

const $ = id => document.getElementById(id);
const diagramSearches = new WeakMap();
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = (localStorage.getItem('select-reader:theme') ?? (systemTheme.matches ? 'dark' : 'light')) === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('theme-toggle').checked = dark;
}
$('theme-toggle').addEventListener('change', () => {
  localStorage.setItem('select-reader:theme', $('theme-toggle').checked ? 'dark' : 'light');
  applyTheme();
});
systemTheme.addEventListener('change', applyTheme);
applyTheme();
  function setupDivider(id, paneId, variable, direction, scope=document.documentElement, suffix='') {
    const divider = $(id), pane = $(paneId);
    const bottom = () => divider.getAttribute('aria-orientation') === 'horizontal';
    const sizeVar = () => bottom() ? '--inspector-height' : variable;
    const key = name => `select-reader:${name}${suffix}`;
    for (const name of direction === 1 ? [variable] : [variable,'--inspector-height']) {
      const saved = Number(localStorage.getItem(key(name)));
      if (Number.isFinite(saved) && saved > 0) scope.style.setProperty(name,`${saved}px`);
    }
    const setWidth = width => scope.style.setProperty(sizeVar(), `${width}px`);
    const width = () => Math.round(pane.getBoundingClientRect()[bottom()?'height':'width']);
    const coordinate = event => bottom() ? event.clientY : event.clientX;
    const resize = next => {
      setWidth(Math.max(1,next));
      setWidth(width()); // Use the responsive CSS limits, including after a viewport resize.
    };
    new ResizeObserver(() => {
      const w=width(), available=divider.parentElement[bottom()?'clientHeight':'clientWidth'];
      if (!w) return;
      divider.setAttribute('aria-valuemin', String(direction===1 ? 180 : Math.round(Math.min(bottom()?100:160,available*.45))));
      divider.setAttribute('aria-valuemax', String(Math.round(available*(direction===1 ? .55 : .65))));
      divider.setAttribute('aria-valuenow',String(w));
      divider.setAttribute('aria-valuetext',`${w} px`);
    }).observe(pane);
    let drag;
    divider.addEventListener('pointerdown', e => {
      if (e.button!==0 || !e.isPrimary) return;
      drag={id:e.pointerId,x:coordinate(e),width:width()};
      divider.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    divider.addEventListener('pointermove', e => {
      if (drag?.id===e.pointerId) resize(drag.width+direction*(coordinate(e)-drag.x));
    });
    divider.addEventListener('lostpointercapture', () => {
      if (drag) localStorage.setItem(key(sizeVar()),String(width()));
      drag=null;
    });
    divider.addEventListener('keydown', e => {
      const keys=bottom()?['ArrowUp','ArrowDown']:['ArrowLeft','ArrowRight'];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      resize(width() + direction*(e.key===keys[0] ? -16 : 16));
      localStorage.setItem(key(sizeVar()),String(width()));
    });
  }
  setupDivider('catalog-divider','catalog','--catalog-width',1);
function collapseCatalog(collapsed) {
  const catalog = $('catalog');
  catalog.classList.toggle('collapsed', collapsed);
  const toggle = $('catalog-toggle');
  toggle.setAttribute('aria-expanded', String(!collapsed));
  if (collapsed) {
    catalog.setAttribute('role', 'button');
    catalog.setAttribute('aria-label', 'Expand catalog');
    catalog.setAttribute('aria-expanded', 'false');
    catalog.tabIndex = 0;
    catalog.title = 'Expand catalog';
    catalog.focus();
  } else {
    for (const name of ['role', 'aria-label', 'aria-expanded', 'tabindex', 'title']) catalog.removeAttribute(name);
    $('search').focus();
  }
}
$('catalog-toggle').addEventListener('click', event => {
  event.stopPropagation();
  collapseCatalog(true);
});
$('catalog').addEventListener('click', () => {
  if ($('catalog').classList.contains('collapsed')) collapseCatalog(false);
});
$('catalog').addEventListener('keydown', event => {
  if ($('catalog').classList.contains('collapsed') && ['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    collapseCatalog(false);
  }
});
function setText(id, value) {
  const node = $(id);
  if (node.textContent !== value) node.textContent = value;
}
// Drag-selecting a button label must not activate the button on release.
let press;
document.addEventListener('pointerdown', event => { press = [event.clientX, event.clientY]; }, true);
document.addEventListener('click', event => {
  const selection = document.getSelection();
  if (press && event.detail && event.target.closest('button, summary, a') &&
      Math.hypot(event.clientX - press[0], event.clientY - press[1]) > 3 && !selection.isCollapsed) {
    event.preventDefault();
    event.stopPropagation();
  }
  press = null;
}, true);
const defaultDiagramType = 'Object Sequence Diagram';
let state = null, kind = 'diagrams', preferredType = defaultDiagramType, selectedId = null, selectedEntry = null;
let repositories = [], discoveredServer = '', searchSequence = 0, detailSequence = 0, favoriteOnly = false;
let items = [], favorites = new Set(), pollTimer, searchTimer;
let diagramHits = null, resultQuery = '';
let relationshipRoot = null, relationshipRootKey = '', relationshipRootPromise = null, relationshipTreeRendered = false;
let relationshipCategory = 'Requirements';
let preparedAuthentication = null, authenticationGeneration = 0, authenticationBusy = false;
let windowsConnectionBusy = false;
let modelListGeneration = 0;
let modelChoices = [];
const diagramTrail = [];
const diagramTabs = new Map();
const mainStage = $('diagram').parentElement;
const inspectors = new Map();
const sqdLinks = new WeakMap();
let linksGeneration = 0;
function setupInspector(stage, number) {
  const suffix = number === 1 ? '' : `-${number}`;
  if (suffix) {
    for (const id of ['inspector-divider','class-inspector']) {
      const copy = $(id).cloneNode(true);
      for (const node of [copy,...copy.querySelectorAll('[id]')]) node.id += suffix;
      stage.append(copy);
    }
  }
  const elements = Object.fromEntries(['class-inspector','inspector-fields','inspector-name','inspector-divider','close-inspector']
    .map(id => { const el=$(id+suffix); el.classList.add(id); return [id,el]; }));
  elements['inspector-divider'].setAttribute('aria-controls',elements['class-inspector'].id);
  const dock = stage.querySelector('.dock-inspector'), divider = elements['inspector-divider'];
  const dockKey = `select-reader:inspector-dock${suffix}`;
  const visibilityKey = `select-reader:inspector-visibility${suffix}`;
  const place = bottom => {
    stage.dataset.dock = bottom ? 'bottom' : 'right';
    for (const button of dock.querySelectorAll('button'))
      button.setAttribute('aria-pressed',String(button.dataset.position===stage.dataset.dock));
    divider.setAttribute('aria-orientation',bottom?'horizontal':'vertical');
    const label = bottom ? 'Details height' : 'Details width';
    divider.setAttribute('aria-label',label);
    divider.title = `${label}: drag or use the arrow keys`;
  };
  place(localStorage.getItem(dockKey)==='bottom');
  for (const button of dock.querySelectorAll('button')) button.addEventListener('click',()=>{
    place(button.dataset.position==='bottom');
    localStorage.setItem(dockKey,stage.dataset.dock);
  });
  setupDivider(elements['inspector-divider'].id,elements['class-inspector'].id,'--inspector-width',-1,stage,suffix);
  elements['close-inspector'].setAttribute('aria-controls',elements['inspector-fields'].id);
  elements['close-inspector'].addEventListener('click',event=>{
    event.stopPropagation();
    setInspectorCollapsed(stage,true,true);
  });
  inspectors.set(stage,{aside:elements['class-inspector'],panel:elements['inspector-fields'].querySelector('.inspector-content'),warnings:elements['class-inspector'].querySelector('.inspector-warnings'),name:elements['inspector-name'],sequence:0,element:null,visibilityKey});
  const aside = elements['class-inspector'];
  aside.addEventListener('click',()=>{
    if (aside.classList.contains('collapsed')) setInspectorCollapsed(stage,false,true);
  });
  aside.addEventListener('keydown',event=>{
    if (aside.classList.contains('collapsed') && ['Enter',' '].includes(event.key)) {
      event.preventDefault();
      setInspectorCollapsed(stage,false,true);
    }
  });
  setInspectorCollapsed(stage,localStorage.getItem(visibilityKey)==='closed');
  stage.querySelector('.inspector-back').addEventListener('click',()=>{
    const previous=inspectors.get(stage).element?.previous;
    if(previous)inspectDiagramElement(previous.id,previous.link,stage,null,previous);
  });
}
setupInspector(mainStage,1);
const diagram = new Diagram($('diagram'), $('diagram-notice'), (id, link) => {
  return inspectDiagramElement(link === 'callers' ? selectedId : id, link);
});
const mainPane = {
  root:$('main-pane'),view:diagram,tabs:diagramTabs,
  get activeId() { return selectedId; },
  open:entry=>openDetail(entry.id,entry),close:closeDiagramTab,draw:renderDiagramTabs,
};
const paneControllers = new Map([[mainPane.root,mainPane]]);
mainPane.root.tabIndex = -1;
let contextMenu = null;
bindElementMenu(mainPane);
let dragEntry = null, dragPreview = null;
let dropTarget = null;
let tabDropMarker = null;
function clearTabDropMarker() {
  tabDropMarker?.classList.remove('tab-drop-before','tab-drop-after');
  tabDropMarker = null;
}
function setDropTarget(root) {
  if (root === dropTarget) return;
  dropTarget?.classList.remove('diagram-drop-target');
  dropTarget = root;
  root?.classList.add('diagram-drop-target');
}
const loadingClocks = new Map();
function startLoading(element, label='Loading diagram…') {
  const timer = element.querySelector('[role=timer]');
  element.querySelector('.loading-label').textContent = label;
  timer.textContent = formatElapsed(0);
  loadingClocks.set(element,{timer,start:performance.now()});
  element.hidden = false;
}
function stopLoading(element) {
  loadingClocks.delete(element);
  element.hidden = true;
}
const extraPanes = [2,3,4].map(createPane);
function createPane(number) {
  const root = $('compare-template').content.firstElementChild.cloneNode(true);
  root.tabIndex = -1;
  $('diagram-pair').append(root);
  root.setAttribute('aria-label',`Pane ${number}`);
  const find = selector => root.querySelector(selector);
  const stage = find('.diagram-stage'), bar = find('.window-tabs'), notice = find('.diagram-notice');
  const heading = find('.pane-heading'), favorite = find('[data-command=favorite]'), refresh = find('[data-command=refresh]');
  const loading = $('detail-loading').cloneNode(true);
  loading.removeAttribute('id');
  stage.append(loading);
  stage.id = `pane-content-${number}`;
  setupInspector(stage,number);
  bar.setAttribute('aria-label',`Pane ${number} tabs`);
  const tabs = new Map();
  let active = null, version = 0;
  const inspect = (id,link) => inspectDiagramElement(link === 'callers' ? active : id,link,stage);
  const view = new Diagram(find('.diagram'),notice,inspect);
  const search = find('input[type=search]'), matches = find('.pane-matches');
  setupDiagramSearch(view,search,matches);
  search.addEventListener('input', () => {
    if (tabs.has(active)) tabs.get(active).query = search.value;
  });
  const showFavorite = () => {
    favorite.textContent = favorites.has(active) ? '★' : '☆';
    favorite.setAttribute('aria-pressed',String(favorites.has(active)));
  };
  function draw(focus=false) {
    drawTabs(bar,tabs,active,open,close,stage.id,focus);
    heading.hidden = !active;
    if (!active) setDiagramSearchVisible(search,false);
    if (!active) notice.textContent = '';
    refresh.hidden = !!state?.offline && (!state.selection?.modelId || !!state.selection.copyId);
    showFavorite();
  }
  function clearView() {
    diagramSearches.get(search).cancel();
    inspectors.get(stage).diagramResult = null;
    closeInspector(stage);
    clearTimeout(view.pendingTextClick);
    view.clearLabels();
    view.matches = [];
    view.matchIndex = -1;
    for (const button of root.querySelectorAll('[data-search-direction]')) {
      button.disabled = true;
      button.hidden = true;
    }
    view.data = view.box = view.initial = null;
    view.svg.replaceChildren();
    view.svg.removeAttribute('viewBox');
  }
  function reset() { ++version; stopLoading(loading); tabs.clear(); active=null; clearView(); draw(); }
  function close(id) {
    const ids=orderedTabs(tabs).map(([id])=>id), i=ids.indexOf(id);
    tabs.delete(id);
    if(id!==active) { draw(); return; }
    const next=tabs.get(ids[i+1] ?? ids[i-1]);
    if(next) open(next.entry); else reset();
  }
  async function open(entry, fresh=false) {
    if (active===entry.id && view.data && !fresh) return true;
    if (tabs.has(active) && view.box) {
      tabs.get(active).box=[...view.box];
      tabs.get(active).inspector=inspectors.get(stage).element;
    }
    const seq=++version;
    active=entry.id;
    const tab=tabs.get(active) ?? {entry};
    tabs.set(active,tab);
    clearView(); draw();
    search.value = tab.query ?? '';
    matches.textContent = '';
    renderTypeLabel(find('[data-pane-type]'),entry.type);
    find('.pane-name').textContent=entry.name;
    notice.textContent='';
    startLoading(loading);
    refresh.disabled=true;
    try {
      if (fresh || !tab.request) tab.request=(!fresh && diagramTabs.get(entry.id)?.request) ||
        api(`/api/item/${encodeURIComponent(entry.id)}${fresh?'?refresh=1':''}`);
      const result=await tab.request;
      const {detail}=result;
      if (seq!==version) return false;
      if (!detail.diagram) throw new Error('No diagram is available for this item.');
      view.render({...detail.diagram,relations:detail.relations,stepWidth:tab.stepWidth});
      restoreDiagramInspector(tab,result,stage);
      updateDiagramSearch(view,search,matches);
      if (tab.box) {view.box=[...tab.box];view.update();}
      for (const marker of view.svg.querySelectorAll('marker[id]')) {
        const old=marker.id;
        marker.id=`pane-${number}-${old}`;
        for(const edge of view.svg.querySelectorAll(`[marker-end="url(#${old})"]`)) edge.setAttribute('marker-end',`url(#${marker.id})`);
      }
      return true;
    } catch(error) {
      if (seq===version) {tab.request=null; notice.textContent=`Could not load diagram: ${error.message}`;}
      return false;
    } finally { if(seq===version) { stopLoading(loading); refresh.disabled=false; } }
  }
  find('.pane-name').onclick=()=>inspect(active,tabs.get(active).entry.type==='Object Sequence Diagram'?'callers':'diagram');
  refresh.onclick=()=>open(tabs.get(active).entry,true);
  favorite.onclick=()=>toggleFavorite(active);
  find('[data-command=in]').onclick=()=>view.zoom(1/1.25);
  find('[data-command=out]').onclick=()=>view.zoom(1.25);
  find('[data-command=fit]').onclick=()=>view.fit();
  const controller = {root,view,tabs,open,close,draw,reset,showFavorite,get activeId() { return active; }};
  paneControllers.set(root,controller);
  bindDrop(controller);
  bindElementMenu(controller);
  draw();
  return controller;
}
function setLayout(count) {
  $('diagram-pair').dataset.count=String(count);
  extraPanes.forEach(({root},i)=>{root.hidden=i+2>count;});
  const radio=document.querySelector(`input[name=pane-count][value="${count}"]`);
  radio.checked=true;
}
const settings=$('layout-settings');
settings.addEventListener('change',event=>{
  setLayout(Number(event.target.value));
  localStorage.setItem('select-reader:pane-count',event.target.value);
});
const savedCount=Number(localStorage.getItem('select-reader:pane-count'));
setLayout([2,4].includes(savedCount)?savedCount:1);
function setupSplitDivider(axis) {
  const grid=$('diagram-pair'), handle=$(`split-${axis}`), key=`select-reader:split-${axis}`;
  const horizontal=axis==='x', position=horizontal?'clientX':'clientY', size=horizontal?'width':'height';
  const stored=Number(localStorage.getItem(key));
  let ratio, drag;
  const set=value=>{
    ratio=Math.max(15,Math.min(85,value));
    grid.style.setProperty(`--split-${axis}`,`${ratio}%`);
    handle.setAttribute('aria-valuenow',String(Math.round(ratio)));
    handle.setAttribute('aria-valuetext',`${Math.round(ratio)} %`);
  };
  handle.setAttribute('aria-valuemin','15');
  handle.setAttribute('aria-valuemax','85');
  set(stored>=15 && stored<=85 ? stored : 50);
  for (const grip of [handle,$('split-center')]) bindDrag(grip);
  function bindDrag(grip) {
    grip.addEventListener('pointerdown',e=>{
    if (e.button!==0 || !e.isPrimary) return;
    drag={id:e.pointerId,start:e[position],ratio,size:grid.getBoundingClientRect()[size]};
    grip.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
    grip.addEventListener('pointermove',e=>{
    if (drag?.id===e.pointerId) set(drag.ratio+100*(e[position]-drag.start)/drag.size);
  });
    grip.addEventListener('lostpointercapture',()=>{
    if (drag) localStorage.setItem(key,String(ratio));
    drag=null;
  });
  }
  handle.addEventListener('keydown',e=>{
    const keys=horizontal?['ArrowLeft','ArrowRight']:['ArrowUp','ArrowDown'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    set(ratio+(e.key===keys[0]?-2:2));
    localStorage.setItem(key,String(ratio));
  });
}
setupSplitDivider('x');
setupSplitDivider('y');
async function moveDiagram(entry, source, destination) {
  const sourceTab = source?.tabs.get(entry.id);
  if (source && !sourceTab) throw new Error('The source tab is no longer open.');
  if (source && source !== destination && !destination.tabs.has(entry.id)) {
    const tab = {...sourceTab};
    if (source.activeId === entry.id) {
      if (source.view.box) tab.box = [...source.view.box];
      tab.query = source.root.querySelector('.diagram-toolbar input[type=search]').value;
      tab.inspector = inspectors.get(source.view.container.parentElement).element;
    }
    destination.tabs.set(entry.id,tab);
  }
  if (!await destination.open(entry)) return;
  if (source && source !== destination && source.tabs.get(entry.id) === sourceTab) source.close(entry.id);
  destination.root.querySelector('[role=tab][aria-selected=true]')?.focus();
}

function bindDrop(destination) {
  const {root} = destination, bar = root.querySelector('.window-tabs');
  const ownTab = () => dragEntry?.source===destination && destination.tabs.has(dragEntry.entry.id);
  const dropOrder = event => {
    const groups = [...bar.children];
    let gap = groups.length;
    for (const [index,group] of groups.entries()) {
      const box = group.getBoundingClientRect();
      if (event.clientY<box.top || event.clientY<=box.bottom && event.clientX<box.left+box.width/2) {
        gap = index;
        break;
      }
      if (event.clientY<=box.bottom) gap = index+1;
    }
    return tabDropOrder(destination.tabs,dragEntry.entry.id,gap);
  };
  const reorderHover = event => {
    if (!ownTab()) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(null);
    clearTabDropMarker();
    const order = dropOrder(event), index = order.findIndex(([id])=>id===dragEntry.entry.id);
    const markerId = index ? order[index-1][0] : order[1]?.[0] ?? dragEntry.entry.id;
    tabDropMarker = bar.querySelector(`[data-tab-id="${CSS.escape(markerId)}"]`).closest('.diagram-tab');
    tabDropMarker.classList.add(index?'tab-drop-after':'tab-drop-before');
  };
  bar.addEventListener('dragenter',reorderHover);
  bar.addEventListener('dragover',reorderHover);
  bar.addEventListener('dragleave',event=>{
    if (!bar.contains(event.relatedTarget)) clearTabDropMarker();
  });
  bar.addEventListener('drop',handle(event=>{
    if (!ownTab()) return;
    event.preventDefault();
    event.stopPropagation();
    const id = dragEntry.entry.id;
    try {
      const order = dropOrder(event);
      destination.tabs.clear();
      for (const [key,tab] of order) destination.tabs.set(key,tab);
      destination.draw();
      bar.querySelector(`[data-tab-id="${CSS.escape(id)}"]`).focus();
    } finally { clearDiagramDrag(); }
  }));
  const hover = e=>{
    if (!dragEntry || dragEntry.source?.root === root) return;
    e.preventDefault();
    clearTabDropMarker();
    e.dataTransfer.dropEffect=dragEntry.source?'move':'copy';
    setDropTarget(root);
  };
  root.addEventListener('dragenter',hover);
  root.addEventListener('dragover',hover);
  root.addEventListener('dragleave',e=>{
    if (dropTarget===root && !root.contains(e.relatedTarget)) setDropTarget(null);
  });
  root.addEventListener('drop',handle(async e=>{
    if (!dragEntry) return;
    e.preventDefault();
    const {entry,source} = dragEntry;
    clearDiagramDrag();
    if (source?.root === root) return;
    await moveDiagram(entry,source,destination);
  }));
}
bindDrop(mainPane);
function clearDiagramDrag() {
  dragEntry?.tabElement?.classList.remove('tab-dragging');
  clearTabDropMarker();
  dragEntry = null;
  dragPreview?.remove();
  dragPreview = null;
  setDropTarget(null);
}
function dragToCompare(button, entry, source=null) {
  button.draggable = true;
  button.addEventListener('dragstart', event => {
    clearDiagramDrag();
    dragEntry = {entry,source,tabElement:source?button.closest('.diagram-tab'):null};
    dragEntry.tabElement?.classList.add('tab-dragging');
    event.dataTransfer.setData('text/plain',entry.name);
    event.dataTransfer.effectAllowed = source ? 'move' : 'copy';
    dragPreview = document.createElement('div');
    dragPreview.className = 'diagram-drag-preview';
    dragPreview.textContent = entry.name || '(unnamed)';
    dragPreview.setAttribute('aria-hidden','true');
    document.body.append(dragPreview);
    event.dataTransfer.setDragImage(dragPreview,18,18);
  });
  button.addEventListener('dragend',clearDiagramDrag);
}

function closeContextMenu(restoreFocus=true) {
  const current = contextMenu;
  if (!current) return;
  contextMenu = null;
  for (const menu of [...current.menu.querySelectorAll('[popover]'),current.menu])
    if (menu.matches(':popover-open')) menu.hidePopover();
  current.menu.remove();
  if (restoreFocus) current.restoreFocus();
}

function closePaneTabs(pane, keep) {
  const active = pane.activeId;
  for (const [id,tab] of pane.tabs)
    if (id !== active && !keep(id,tab)) pane.tabs.delete(id);
  if (pane.tabs.has(active) && !keep(active,pane.tabs.get(active))) pane.close(active);
  else pane.draw();
  (pane.root.querySelector('[role=tab][aria-selected=true]') ?? pane.root).focus();
}

function bindDiagramMenu(node, entry, source=null) {
  node.addEventListener('contextmenu',handle(event=>{
    event.preventDefault();
    event.stopPropagation();
    showDiagramMenu(entry,source,event);
  }));
}

function menuActionIcon(name) {
  const paths = {
    edit:'M3 17l1-5L14 2l4 4L8 16Z M12 4l4 4',
    remove:'M3 2l15 15M18 2L3 17',
    copy:'M6 6h11v12H6ZM3 14H2V2h11v1',
    print:'M5 7V2h10v5M5 14H2V7h16v7h-3M5 11h10v7H5Z',
    pin:'M7 2h6l-1 5 4 4v2h-5v5l-1 1-1-6H4v-2l4-4Z',
    unpin:'M7 2h6l-1 5 4 4v2h-5v5M9 13H4v-2l3-3M2 2l16 16',
    favorite:'m10 2 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8Z',
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 20 20');
  svg.setAttribute('aria-hidden','true');
  if (name==='favorite-filled') svg.classList.add('context-icon-filled');
  const path = document.createElementNS('http://www.w3.org/2000/svg','path');
  path.setAttribute('d',paths[name==='favorite-filled'?'favorite':name]);
  svg.append(path);
  return svg;
}

function splitMenuIcon(count, region) {
  const svg = settings.querySelector(`input[value="${count}"]`).nextElementSibling.querySelector('svg').cloneNode(true);
  if (region!==undefined) {
    const fill = document.createElementNS('http://www.w3.org/2000/svg','rect');
    const top = count===4 && region>=2 ? 12.8 : 4.8;
    for (const [key,value] of Object.entries({x:region%2?12.8:2.8,y:top,width:8.4,height:count===2?14.4:6.4,
      fill:'currentColor','fill-opacity':.4,stroke:'none'})) fill.setAttribute(key,String(value));
    fill.classList.add('split-region');
    svg.append(fill);
  }
  return svg;
}

function showDiagramMenu(entry, source, event) {
  const restoreFocus = () => {
    const target = source
      ? source.root.querySelector(`[data-tab-id="${CSS.escape(entry.id)}"]`) ??
        source.root.querySelector('[role=tab][aria-selected=true]') ?? source.root
      : $('results').querySelector(`[data-entry-id="${CSS.escape(entry.id)}"]`) ?? $('search');
    target.focus();
  };
  const items = [];
  if (source) {
    const tab = source.tabs.get(entry.id);
    if (!tab) throw new Error('The source tab is no longer open.');
    items.push({label:tab.pinned?'Unpin tab':'Pin tab',icon:tab.pinned?'unpin':'pin',action:()=>{
      tab.pinned = !tab.pinned;
      source.draw();
    }});
  }
  items.push({label:favorites.has(entry.id)?'Remove from favorites':'Add to favorites',
    icon:favorites.has(entry.id)?'favorite-filled':'favorite',
    action:()=>toggleFavorite(entry.id)},{separator:true});
  if (source) items.push(
    {label:'Close all tabs',action:()=>closePaneTabs(source,()=>false),restoreFocus:false},
    {label:'Close other tabs',action:()=>closePaneTabs(source,id=>id===entry.id),restoreFocus:false},
    {label:'Close all except pinned',action:()=>closePaneTabs(source,(_id,tab)=>!!tab.pinned),restoreFocus:false},
    {separator:true},
  );
  for (const [count,labels] of [[2,['Left','Right']],[4,['Top left','Top right','Bottom left','Bottom right']]]) {
    const label = source ? 'Move tab to' : 'Open in';
    items.push({label,ariaLabel:`${label} ${count===2?'two':'four'} panes`,layout:count,
      children:labels.map((label,index)=>({label,layout:count,region:index,restoreFocus:false,action:async()=>{
        setLayout(count);
        localStorage.setItem('select-reader:pane-count',String(count));
        const destination = index===0 ? mainPane : extraPanes[index-1];
        await moveDiagram(entry,source,destination);
      }}))});
  }
  return openContextMenu(items,event,{label:source?'Tab actions':'Diagram actions',restoreFocus});
}

function openContextMenu(items, event, {label:menuLabel,restoreFocus,anchorElement=event.currentTarget}) {
  closeContextMenu(false);
  const anchor = anchorElement.getBoundingClientRect();
  const keyboard = !event.clientX && !event.clientY;
  const point = [keyboard?anchor.left:event.clientX,keyboard?anchor.bottom:event.clientY];
  const makeMenu = (options,parentButton=null) => {
    const menu = document.createElement('div');
    menu.className = 'diagram-context-menu';
    menu.setAttribute('role','menu');
    menu.setAttribute('popover','auto');
    menu.setAttribute('aria-label',parentButton?.getAttribute('aria-label') ?? menuLabel);
    const submenus = [];
    const hideSubmenu = child => {
      if (child.menu.matches(':popover-open')) child.menu.hidePopover();
      child.button.setAttribute('aria-expanded','false');
    };
    const appendItems = (options,before=null) => {
    const added = [];
    for (const option of options) {
      if (option.loading || option.message) {
        const status = document.createElement('div');
        status.className = 'context-menu-status';
        status.setAttribute('role',option.loading?'status':'alert');
        if (option.loading) {
          status.setAttribute('aria-label','Loading linked diagrams');
          const spinner = document.createElement('span');
          spinner.className = 'spinner';
          spinner.setAttribute('aria-hidden','true');
          status.append(spinner);
        } else status.textContent = option.message;
        menu.insertBefore(status,before);
        added.push(status);
        continue;
      }
      if (option.separator) {
        const separator = document.createElement('div');
        separator.setAttribute('role','separator');
        menu.insertBefore(separator,before);
        added.push(separator);
        continue;
      }
      const button = document.createElement('button'), label = document.createElement('span'), icon = document.createElement('span');
      button.type = 'button';
      button.setAttribute('role','menuitem');
      button.tabIndex = -1;
      icon.className = 'context-menu-icon';
      if (option.icon) icon.append(typeof option.icon==='string'?menuActionIcon(option.icon):option.icon);
      if (option.layout && option.region!==undefined) icon.append(splitMenuIcon(option.layout,option.region));
      label.className = 'context-menu-label';
      label.textContent = option.label;
      button.append(icon,label);
      if (option.wrap) button.classList.add('context-menu-link');
      if (option.ariaLabel) button.setAttribute('aria-label',option.ariaLabel);
      if (option.layout && option.region===undefined) {
        button.append(splitMenuIcon(option.layout));
      }
      menu.insertBefore(button,before);
      added.push(button);
      button.addEventListener('focus',()=>{
        for (const child of submenus) if (child.button!==button) hideSubmenu(child);
      });
      if (option.children) {
        button.setAttribute('aria-haspopup','menu');
        button.setAttribute('aria-expanded','false');
        const arrow = document.createElement('span');
        arrow.className = 'context-menu-arrow';
        arrow.textContent = '▸';
        arrow.setAttribute('aria-hidden','true');
        button.append(arrow);
        const child = {button,menu:makeMenu(option.children,button).menu};
        submenus.push(child);
        menu.append(child.menu);
        const reveal = focus => {
          for (const other of submenus) if (other !== child) hideSubmenu(other);
          if (!child.menu.matches(':popover-open')) child.menu.showPopover();
          button.setAttribute('aria-expanded','true');
          const anchor = button.getBoundingClientRect(), box = child.menu.getBoundingClientRect();
          child.menu.style.left = `${Math.max(8,anchor.right+box.width+4<=innerWidth ? anchor.right-2 : anchor.left-box.width+2)}px`;
          child.menu.style.top = `${Math.max(8,Math.min(anchor.top,innerHeight-box.height-8))}px`;
          if (focus) child.menu.querySelector('button').focus();
        };
        button.addEventListener('pointerenter',()=>reveal(false));
        button.addEventListener('click',()=>reveal(true));
        button.addEventListener('keydown',e=>{
          if (e.key==='ArrowRight') { e.preventDefault(); e.stopPropagation(); reveal(true); }
        });
      } else {
        button.addEventListener('pointerenter',()=>submenus.forEach(hideSubmenu));
        button.addEventListener('click',handle(async()=>{
          closeContextMenu(false);
          await option.action();
          if (option.restoreFocus!==false && !contextMenu) restoreFocus();
        }));
      }
    }
    return added;
    };
    appendItems(options);
    menu.addEventListener('keydown',e=>{
      if (e.target.closest('[role=menu]')!==menu) return;
      const buttons = [...menu.querySelectorAll(':scope > button')], index = buttons.indexOf(document.activeElement);
      const next = {ArrowDown:(index+1)%buttons.length,ArrowUp:(index+buttons.length-1)%buttons.length,Home:0,End:buttons.length-1}[e.key];
      if (next!==undefined) { e.preventDefault(); buttons[next].focus(); }
      if (e.key==='ArrowLeft' && parentButton) {
        e.preventDefault(); e.stopPropagation();
        menu.hidePopover();
        parentButton.setAttribute('aria-expanded','false');
        parentButton.focus();
      }
      if (e.key==='Escape') { e.preventDefault(); e.stopPropagation(); closeContextMenu(); }
      if (e.key==='Tab') closeContextMenu();
    });
    menu.addEventListener('toggle',e=>{
      if (e.target!==menu || e.newState!=='closed') return;
      if (parentButton) parentButton.setAttribute('aria-expanded','false');
      else if (contextMenu?.menu===menu) closeContextMenu(false);
    });
    return {menu,appendItems};
  };
  const {menu,appendItems} = makeMenu(items);
  const current = {menu,restoreFocus,append:appendItems,position:()=>{
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8,Math.min(point[0],innerWidth-box.width-8))}px`;
    menu.style.top = `${Math.max(8,Math.min(point[1],innerHeight-box.height-8))}px`;
  }};
  contextMenu = current;
  (anchorElement.closest('dialog[open]') ?? document.body).append(menu);
  menu.showPopover();
  current.position();
  menu.querySelector('button').focus();
  return current;
}

function diagramElementText(node) {
  if (node.dataset.copyText!==undefined) return node.dataset.copyText;
  const labels = node.matches('text') ? [node] : [...node.querySelectorAll('text')];
  return labels.map(label=>{
    const copy = label.cloneNode(true);
    copy.querySelectorAll('title,desc').forEach(node=>node.remove());
    return copy.textContent;
  }).join('\n') || node.getAttribute('aria-label') || '';
}

async function copyDiagramText(text) {
  if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is not available in this browser.');
  await navigator.clipboard.writeText(text);
}

async function elementDiagramTargets(pane, target, current) {
  const link = target.dataset.diagramLink;
  const id = link==='callers' ? pane.activeId : target.dataset.target;
  const cached = inspectors.get(pane.view.container.parentElement).diagramResult;
  const result = cached?.entry.id===id ? cached : await api(`/api/item/${encodeURIComponent(id)}`);
  if (!current()) return [];
  let related;
  if (link==='class') related = await relatedClassDiagrams(result.detail.relations,current);
  else if (link==='callers') related = await diagramLinks(result);
  else related = result.detail.relations.map(relation=>relation.item);
  const targets = new Map(related.filter(item=>item.id!==pane.activeId &&
    ['_Ent2_ClassDiagram','_Ent2_ObjectSequenceDiagram'].includes(item.nativeClass)).map(item=>[item.id,{
      ...item,type:item.nativeClass==='_Ent2_ClassDiagram'?'Class Diagram':'Object Sequence Diagram',
    }]));
  return [...targets.values()].sort((a,b)=>a.name.localeCompare(b.name,'en'));
}

async function printDiagram(view) {
  const preview = window.open('','_blank','popup');
  if (!preview) throw new Error('Allow pop-ups to print the diagram.');
  try {
    const doc = preview.document;
    doc.title = document.title;
    doc.documentElement.dataset.theme = 'light';
    doc.body.className = 'diagram print-diagram';
    if (view.container.closest('#compare-panes'))
      doc.body.dataset.compareSide = view.container.id==='compare-view-b'?'right':'left';
    const svg = doc.importNode(view.svg,true);
    svg.setAttribute('viewBox',view.initial.join(' '));
    svg.setAttribute('preserveAspectRatio','xMidYMin meet');
    svg.querySelectorAll('.outside-view,.area-selected,.traced').forEach(node=>
      node.classList.remove('outside-view','area-selected','traced'));
    svg.querySelectorAll('.diagram-search-hit,.label-selection-bg').forEach(node=>node.remove());
    doc.body.append(svg);
    const css = doc.createElement('link');
    css.rel = 'stylesheet';
    css.href = new URL('/style.css',location.href).href;
    await new Promise((resolve,reject)=>{
      css.onload = resolve;
      css.onerror = ()=>reject(new Error('Could not load the diagram print styles.'));
      doc.head.append(css);
    });
    preview.addEventListener('afterprint',()=>preview.close(),{once:true});
    preview.print();
  } catch (error) {
    preview.close();
    throw error;
  }
}

function bindElementMenu(pane) {
  pane.view.container.addEventListener('contextmenu',handle(async event=>{
    if (!pane.view.box) return;
    const node = event.target.closest('[data-copy-text]') ?? event.target.closest('.symbol') ??
      event.target.closest('[data-target],text');
    const text = node && diagramElementText(node);
    event.preventDefault();
    event.stopPropagation();
    const restoreFocus = () => {
      (node?.isConnected ? node.closest('[tabindex]') ?? pane.view.container : pane.view.container).focus();
    };
    const items = text ? [{label:'Copy',icon:'copy',action:()=>copyDiagramText(text)}] : [];
    if (node?.dataset.attributeName!==undefined)
      items.push({label:'Copy attribute name',icon:'copy',action:()=>copyDiagramText(node.dataset.attributeName)});
    if (items.length) items.push({separator:true});
    items.push({label:'Print',icon:'print',action:()=>printDiagram(pane.view)});
    const session = openContextMenu(items,event,{label:'Diagram actions',restoreFocus,anchorElement:node ?? pane.view.container});
    const target = node?.closest('[data-target]');
    if (!pane.activeId || pane.view.data?.uml?.kind!=='sequence' || !target?.dataset.diagramLink) return;
    const id = pane.activeId, data = pane.view.data;
    const current = () => contextMenu===session && session.menu.matches(':popover-open') &&
      pane.activeId===id && pane.view.data===data;
    const footer = session.menu.querySelector('[role=separator]') ?? session.menu.lastElementChild;
    const [loading] = session.append([{loading:true}],footer);
    session.position();
    try {
      const targets = await elementDiagramTargets(pane,target,current);
      if (!current()) return;
      loading.remove();
      session.append(targets.map(entry=>({label:entry.name,icon:diagramTypeIcon(entry.type),wrap:true,restoreFocus:false,
        ariaLabel:`Open ${entry.type}: ${entry.name}`,action:async()=>{
          if (await pane.open(entry)) pane.root.querySelector('[role=tab][aria-selected=true]')?.focus();
        }})),footer);
      session.position();
    } catch (error) {
      if (!current()) return;
      loading.remove();
      session.append([{message:`Could not load linked diagrams: ${error.message}`}],footer);
      session.position();
    }
  }));
}
document.addEventListener('contextmenu',event=>{
  event.preventDefault();
  if (!contextMenu?.menu.contains(event.target)) closeContextMenu(false);
});
window.addEventListener('resize',()=>closeContextMenu(false));

async function api(url, data) {
  const headers = {'X-Reader-Window':windowId};
  const response = await fetch(url, data === undefined ? {headers} : {
    method: 'POST', headers: { ...headers,'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`);
  return result;
}

function showError(error, target = 'error') {
  $(target).textContent = error.message;
  $(target).hidden = false;
}

function handle(action, target = 'error') {
  return async event => {
    $(target).hidden = true;
    try { await action(event); } catch (error) { showError(error, target); }
  };
}

function formatTime(value, {seconds=true} = {}) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid timestamp.');
  const time = date.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',second:seconds?'2-digit':undefined,hourCycle:'h23'});
  return `${date.getDate()}.${date.getMonth()+1}.${date.getFullYear()}, ${time}`;
}

function favoriteKey() { return `select-reader:favorites:${JSON.stringify(state?.selection)}`; }
function loadFavorites() {
  const stored = localStorage.getItem(favoriteKey());
  const values = stored ? JSON.parse(stored) : [];
  if (!Array.isArray(values)) throw new Error('The local favorites list has an invalid format.');
  favorites = new Set(values);
}

const desktopPage = /^Select Reader \[\d+:([0-9a-f-]{36})\]$/.exec(document.title);
const viewId = desktopPage?.[1] ?? crypto.randomUUID();
// A reload reconnects to the same reader. A new (even duplicated) tab gets its own.
const reloading = performance.getEntriesByType('navigation')[0]?.type === 'reload';
const windowId = (reloading && sessionStorage.getItem('select-reader:window')) || viewId;
sessionStorage.setItem('select-reader:window',windowId);
let desktopWindows;
let leaving = false;
let exportActive = false, exportStarting = false;
window.addEventListener('beforeunload', event => {
  if (!state?.desktop || !(exportActive || exportStarting) || leaving) return;
  event.preventDefault();
  event.returnValue = '';
});
window.addEventListener('pagehide', event => {
  if (event.persisted || leaving) return;
  leaving = true;
  clearTimeout(pollTimer);
  navigator.sendBeacon('/api/reader/leave', new Blob([JSON.stringify({
    view:viewId, windowId, desktopClose:!!state?.desktop, confirmedExport:exportActive || exportStarting
  })], {type:'application/json'}));
});
async function poll() {
  if(leaving)return;
  clearTimeout(pollTimer);
  try {
    const next = await api(`/api/state?view=${viewId}`);
    if (next.desktop && !leaving) desktopWindows ??= new SharedWorker('/desktop-windows.js');
    const changed = !state || state.count !== next.count || state.detailCount !== next.detailCount ||
      state.status.phase !== next.status.phase;
    const modelChanged = JSON.stringify(state?.selection) !== JSON.stringify(next.selection) || state?.offline !== next.offline;
    state = next;
    if (modelChanged) {
      closeContextMenu(false);
      linksGeneration++;
      inspectors.get(mainStage).diagramResult = null;
      diagramTrail.length = 0;
      diagramTabs.clear();
      stopLoading($('detail-loading'));
      clearDiagramDrag();
      extraPanes.forEach(pane=>pane.reset());
      closeInspector();
      kind = 'diagrams';
      preferredType = defaultDiagramType;
      loadFavorites();
      selectedId = selectedEntry = null;
      renderDiagramTabs();
      detailSequence++;
      $('detail').hidden = true;
      setDiagramSearchVisible($('diagram-search'),false);
    }
    const previousType = activeCatalogType();
    renderState();
    if (changed || modelChanged || previousType !== activeCatalogType()) await runSearch();
  } catch (error) { showError(error); }
  finally { if(!leaving)pollTimer = setTimeout(poll, 1800); }
}

function renderState() {
  const selection = state.selection, status = state.status;
  // Keep the bootstrap caption until the launcher is tracking this native window.
  if (!desktopPage || state.windowRegistered)
    document.title = selection ? localCopyName(selection) : 'Select Reader';
  const indexing = !!selection && !state.offline && status.phase === 'loading';
  $('catalog-loading').hidden = !indexing;
  if (indexing) setText('catalog-progress', `Loading catalog${status.current ? ` · ${status.current}` : '…'}`);
  const downloads = state.diagramDownloads?.references ?? state.diagramDownloads;
  const complete = downloads?.total && state.catalogComplete && downloads.saved === downloads.total && !downloads.failed.length;
  const pendingDiagrams = downloads?.total > 0 && (downloads.saved < downloads.total || downloads.failed.length > 0);
  const hint = $('download-guidance');
  hint.hidden = !(indexing || pendingDiagrams || status.retriesStopped);
  if (!hint.hidden) setText('download-guidance', downloads?.stopped
    ? 'Download incomplete. Hover over the saved count for details. Reopen the model to retry missing items.'
    : status.retriesStopped ? status.error
    : indexing || !state.catalogComplete
    ? 'Please wait for the catalog to load. The data is not yet complete.'
    : 'You can keep working. For comparison, wait until the catalog, diagrams and references are saved.');
  $('diagram-downloads').hidden = !downloads?.total;
  if (downloads?.total) {
    const references = !!state.diagramDownloads?.references;
    setText('diagram-downloads', complete ? (references ? 'Complete catalog, diagrams and references' : 'Complete catalog and diagrams') :
      `${references ? 'References' : 'Diagrams'} saved: ${downloads.saved} / ${downloads.total}${downloads.failed.length ? ` · ${downloads.stopped ? 'Failed' : 'Errors'}: ${downloads.failed.length}` : ''}`);
    $('diagram-downloads').title = downloads.failed.join('\n');
  }
  $('retry-index').hidden = !selection || (state.offline && !!selection.copyId) || ['connecting','loading'].includes(status.phase);
  $('retry-missing').hidden = !(state.missingTypeCount > 0);
  if (state.missingTypeCount) setText('retry-missing', `Load missing types (${state.missingTypeCount})`);
  renderExport(state.markdownExport ?? {phase:'idle'});
  setText('model-name', selection?.localName ?? selection?.model ?? 'No model open');
  setText('model-location', selection ? `${selection.server} / ${selection.localName ? '' : `${selection.repository} / `}` : '');
  setText('snapshot', selection ? [state.offline && 'Local copy', !state.catalogComplete && 'Partial catalog',
    state.updatedAt && `saved ${formatTime(state.updatedAt, {seconds:false})}`,
    state.catalogComplete && !complete && 'Complete catalog'].filter(Boolean).join(' · ') : '');
  if (status.error && status.phase !== 'partial') showError(new Error(status.error));
  $('search-scope-note').hidden = !selection || state.catalogComplete;
  $('search-scope-note').title = status.phase === 'partial' ? status.error : state.searchScope;
  let diagrams = 0, dictionary = 0;
  for (const [type, count] of Object.entries(state.types)) {
    if (/\bdiagram\b/i.test(type)) diagrams += count; else dictionary += count;
  }

  if (relationshipRootKey !== relationshipKey()) {
    relationshipRoot = null;
    relationshipRootPromise = null;
    relationshipRootKey = relationshipKey();
    relationshipTreeRendered = false;
    relationshipCategory = 'Requirements';
    $('relationship-categories').replaceChildren();
  }
  renderCatalogControls(diagrams, dictionary);
}

let pickingExportFolder = false;
let exportClock;
function formatElapsed(ms) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60]
    .map(n => String(n).padStart(2,'0')).join(':');
}
function updateExportClock() {
  if (!exportClock) return;
  const {job, toolbarLabel, status} = exportClock;
  const clock = formatElapsed(job.elapsedMs + (job.active ? Math.max(0, Date.now()-job.startedAt) : 0));
  setText('export-md', `${toolbarLabel} · ${clock}`);
  setText('export-status', `${status} · Export time: ${clock}`);
}
setInterval(() => {
  updateExportClock();
  for (const {timer,start} of loadingClocks.values()) timer.textContent=formatElapsed(performance.now()-start);
}, 1000);
function renderExport(job) {
    exportActive = !!job.active;
    const canExport = !!state?.selection?.modelId;
    $('export-md').disabled = !canExport && job.phase === 'idle';
    $('export-start').disabled = !canExport || !!job.active || pickingExportFolder;
    $('export-browse').disabled = !!job.active || pickingExportFolder;
    $('export-open-folder').disabled = pickingExportFolder;
    $('export-default').hidden = !$('export-folder').value || !!job.active || pickingExportFolder;
    $('export-stop').hidden = !job.active;
    $('export-resume').hidden = !canExport || !job.run || !['failed','cancelled'].includes(job.phase);
    const phases = {index:'Indexing',read:'Reading diagrams',references:'References',write:'Writing pages',retry:'Waiting for automatic retry'};
    const toolbarLabel = job.active ? `Export: ${phases[job.phase]}${job.total ? ` · ${job.done}/${job.total}` : '…'}`
      : ({complete:'Export: complete',failed:'Export: failed',cancelled:'Export: stopped'})[job.phase] ?? 'Export model to .md';
    $('export-md').dataset.phase = job.phase;
    const status = job.phase === 'retry' ? `Export will retry in 10 seconds · ${job.current ?? ''}: ${job.error}`
      : job.active ? `${phases[job.phase]} · ${job.done ?? 0}/${job.total || '…'}`
      : job.phase === 'complete' ? `Complete: ${job.count} diagrams. Open ${job.path}\\index.md`
      : job.phase === 'failed' ? `Export did not finish (${job.current || 'index'}): ${job.error}`
      : job.phase === 'cancelled' ? 'Export was stopped.' : '';
    exportClock = Number.isFinite(job.elapsedMs) ? {job,toolbarLabel,status} : null;
    if (exportClock) updateExportClock();
    else { setText('export-md',toolbarLabel); setText('export-status',status); }
    $('export-md').title = status;
  }
  $('export-md').addEventListener('click', () => $('export-dialog').showModal());
  $('app-version').addEventListener('click',handle(async event=>{
    event.preventDefault();
    $('changelog-dialog').showModal();
    $('changelog-content').replaceChildren();
    $('changelog-status').textContent = 'Loading changelog…';
    try {
      const {markdown} = await api('/api/changelog');
      renderChangelog($('changelog-content'),markdown);
    } finally {
      $('changelog-status').textContent = '';
    }
  },'changelog-error'));
  $('changelog-close').addEventListener('click',()=>$('changelog-dialog').close());
  $('export-close').addEventListener('click', () => $('export-dialog').close());
  $('export-open-folder').addEventListener('click',handle(async () => {
    await api('/api/export/open-folder',{folder:$('export-folder').value});
  }, 'export-error'));
  $('export-browse').addEventListener('click',handle(async () => {
    pickingExportFolder = true;
    renderExport(state.markdownExport);
    try {
      const {folder} = await api('/api/export/folder',{});
      if (folder) $('export-folder').value = folder;
    } finally { pickingExportFolder = false; renderExport(state.markdownExport); }
  }, 'export-error'));
  $('export-default').addEventListener('click',() => {
    $('export-folder').value = '';
    renderExport(state.markdownExport);
  });
  for (const [id, command, resume] of [['export-start','start',false],['export-resume','start',true],['export-stop','cancel',false]])
    $(id).addEventListener('click',handle(async () => {
      exportStarting = command === 'start';
      try {
        const job = await api(`/api/export/${command}`,{
          resume, ...(command === 'start' && !resume ? { folder: $('export-folder').value } : {})
        });
        renderExport(job);
        if (command === 'start') $('export-dialog').close();
      } finally { exportStarting = false; }
    }, 'export-error'));

const diagramPriority = ['Object Sequence Diagram', 'Class Diagram', 'Use Case Diagram'];
const diagramRank = type => diagramPriority.includes(type) ? diagramPriority.indexOf(type) : diagramPriority.length;
function activeCatalogType() {
  if (kind === 'relationships') return '';
  return kind === 'diagrams' ? $('diagram-types').querySelector('[aria-pressed=true]')?.value ?? '' : $('type-filter').value;
}

function diagramTypeButton([type,count]) {
  const button = document.createElement('button'), badge = document.createElement('small');
  button.type = 'button';
  button.value = type;
  button.title = type === '*' ? 'All diagram types' : type;
  button.textContent = (type === '*' ? 'All' : type.replace(/^Object Sequence Diagram$/, 'Sequence').replace(/ Diagram$/, '')) + ' ';
  badge.textContent = count.toLocaleString('en-US');
  button.append(badge);
  const icon = diagramTypeIcon(type);
  if (icon) { icon.setAttribute('aria-hidden','true'); button.prepend(icon); }
  return button;
}

function renderCatalogControls(diagrams, dictionary) {
  setText('diagrams-count', diagrams.toLocaleString('en-US'));
  setText('dictionary-count', dictionary.toLocaleString('en-US'));
  document.querySelectorAll('[data-kind]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.kind === kind)));
  const group = $('diagram-types');
  group.hidden = kind !== 'diagrams';
  $('relationship-categories').hidden = kind !== 'relationships';
  $('type-filter').hidden = kind !== 'dictionary';
  $('favorites-filter').hidden = kind === 'relationships';
  if (kind === 'relationships') return;
  if (kind === 'diagrams') {
    const types = Object.entries(state.types).filter(([type]) => /\bdiagram\b/i.test(type))
      .sort(([a],[b]) => diagramRank(a) - diagramRank(b) || a.localeCompare(b, 'en'));
    if (types.length) types.push(['*', diagrams]);
    const selected = types.some(([type]) => type === preferredType) ? preferredType : types[0]?.[0];
    const key = JSON.stringify(types);
    if (group.dataset.key !== key) {
      group.replaceChildren(...types.map(diagramTypeButton));
      group.dataset.key = key;
    }
    for (const button of group.children) button.setAttribute('aria-pressed', String(button.value === selected));
    return;
  }
  const options = [];
  for (const [type, count] of Object.entries(state.types).sort(([a], [b]) => a.localeCompare(b))) {
    if (/\bdiagram\b/i.test(type)) continue;
    options.push(new Option(`${type} (${count})`, type));
  }
  $('type-filter').replaceChildren(...options);
  $('type-filter').disabled = options.length === 0;
  if (options.some(option => option.value === preferredType)) $('type-filter').value = preferredType;
}

async function runSearch() {
  const sequence = ++searchSequence;
  const started = performance.now();
  if (kind === 'relationships') {
    items = [];
    const query = $('search').value.trim();
    if (query) {
      const params = new URLSearchParams({ q: query, kind: 'relationships' });
      const result = await api(`/api/search?${params}`);
      if (sequence !== searchSequence) return;
      items = result.items;
      $('result-count').textContent = `${result.total.toLocaleString('en-US')} results`;
      $('search-time').textContent = `${Math.round(performance.now() - started)} ms`;
      renderResults();
      return;
    }
    $('result-count').textContent = state?.selection ? 'Model tree' : 'Choose a model';
    $('search-time').textContent = '';
    renderResults();
    if (!state?.selection) return;
    await loadRelationshipRoot();
    if (sequence === searchSequence && kind === 'relationships') renderResults();
    return;
  }
  const type = activeCatalogType();
  const params = new URLSearchParams({ q: $('search').value, kind, type });
  if (kind === 'diagrams' && params.get('q').trim()) {
    params.set('attributes', String(localStorage.getItem('select-reader:show-associated-attributes') !== 'false'));
    params.set('operations', String(localStorage.getItem('select-reader:show-operations') !== 'false'));
  }
  const result = type ? await api(`/api/search?${params}`) : { total: 0, items: [] };
  if (sequence !== searchSequence) return;
  items = result.items;
  diagramHits = result.content ?? null;
  resultQuery = params.get('q').trim();
  $('result-count').textContent = state?.selection ? `${result.total.toLocaleString('en-US')} results` : 'Choose a model';
  $('search-time').textContent = state?.selection ? `${Math.round(performance.now() - started)} ms` : '';
  renderResults();
}

function renderResults() {
  if (kind === 'relationships') {
    if (!$('search').value.trim() && relationshipTreeRendered) return;
    renderRelationshipTree();
    // Keep expanded branches mounted while polling records newly loaded details.
    relationshipTreeRendered = !$('search').value.trim() && !!relationshipRoot;
    return;
  }
  relationshipTreeRendered = false;
  const fragment = document.createDocumentFragment();
  const visible = favoriteOnly ? items.filter(item => favorites.has(item.id)) : items;
  function appendResult(entry, hit) {
    const button = document.createElement('button');
    button.className = 'result';
    button.dataset.entryId = entry.id;
    button.setAttribute('aria-current', String(entry.id === selectedId));
    const name = document.createElement('span');
    name.className = 'result-text';
    if (favorites.has(entry.id)) name.append('★ ');
    const title = entry.name || '(unnamed)';
    appendMatchText(name,title,!hit && diagramHits ? resultQuery : '');
    if (hit) {
      const snippet = document.createElement('small');
      snippet.className = 'result-snippet';
      appendMatchText(snippet,hit.snippet,resultQuery);
      if (hit.count > 1) snippet.append(` · +${hit.count-1} more`);
      name.append(snippet);
    }
    const mark = diagramTypeIcon(entry.type);
    if (mark) {
      mark.setAttribute('aria-hidden', 'true');
      button.append(mark);
    }
    button.append(name);
    button.setAttribute('aria-label', `${name.textContent}, ${entry.type}`);
    button.title = entry.path;
    const query = resultQuery;
    button.addEventListener('click', handle(async () => {
      if (await openDetail(entry.id,entry) && hit && selectedId === entry.id) {
        const input = $('diagram-search');
        input.value = query;
        setDiagramSearchVisible(input,true);
        updateDiagramSearch(diagram,input,$('diagram-matches'),true);
      }
    }));
    if (/\bdiagram$/i.test(entry.type)) {
      dragToCompare(button,entry);
      bindDiagramMenu(button,entry);
    }
    fragment.append(button);
  }
  if (diagramHits && kind === 'diagrams') {
    for (const [heading,content] of [['Diagram names',false],['Inside diagrams',true]]) {
      const group = visible.filter(e=>content ? diagramHits[e.id] : !diagramHits[e.id] || diagramHits[e.id].byName);
      const label = document.createElement('h3');
      label.className = 'result-heading';
      label.textContent = `${heading} (${group.length})`;
      fragment.append(label);
      for (const entry of group) appendResult(entry,content && diagramHits[entry.id]);
    }
  } else for (const entry of visible) appendResult(entry);
  if (!visible.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-list';
    empty.textContent = favoriteOnly ? 'No favorites in the current results.'
      : state?.selection ? 'No results in the saved copy.' : 'Choose a local copy in the dialog or load the repository list.';
    fragment.append(empty);
  }
  $('results').replaceChildren(fragment);
}

function appendMatchText(parent,text,query) {
  let offset = 0;
  for (const [start,end] of textMatches(text,query)) {
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start,end+1);
    parent.append(text.slice(offset,start),mark);
    offset = end+1;
  }
  parent.append(text.slice(offset));
}

function relationshipKey() {
  const selection = state?.selection;
  return selection ? JSON.stringify([selection.server, selection.repository, selection.model, selection.modelId, ...(selection.copyId ? [selection.copyId] : [])]) : '';
}

async function loadRelationshipRoot() {
  if (relationshipRoot) return relationshipRoot;
  if (!relationshipRootPromise) {
    relationshipRootPromise = (async () => {
      const { items: models } = await api('/api/search?type=Model');
      if (models.length !== 1) throw new Error('Could not uniquely identify the Relationships model root.');
      const result = await api(`/api/item/${encodeURIComponent(models[0].id)}`);
      relationshipRoot = result;
      return result;
    })();
    relationshipRootPromise.catch(() => { relationshipRootPromise = null; });
  }
  return relationshipRootPromise;
}

function relationshipObjectButton(entry, onClick) {
  const button = document.createElement('button');
  button.className = 'relationship-object';
  button.type = 'button';
  button.textContent = entry.name || '(unnamed)';
  button.title = `${entry.type} · ${entry.path}`;
  if (onClick) button.addEventListener('click', onClick);
  return button;
}

function renderRelationshipCategories(categories, autoSelect = false) {
  const active = categories.find(category => category.name === relationshipCategory);
  if (!active || autoSelect && !active.items.length && categories.some(category => category.items.length)) {
    const selected = categories.find(category => category.name === 'Requirements' && category.items.length) ??
      categories.find(category => category.items.length) ?? categories[0];
    relationshipCategory = selected?.name ?? '';
  }
  const group = $('relationship-categories');
  group.replaceChildren(...categories.map(category => {
    const button = document.createElement('button');
    button.type = 'button';
    button.value = category.name;
    button.textContent = `${category.name} (${category.items.length})`;
    button.title = category.name;
    button.setAttribute('aria-pressed', String(category.name === relationshipCategory));
    return button;
  }));
  return categories.find(category => category.name === relationshipCategory);
}

function relationshipNode(entry, ancestors) {
  const node = document.createElement('div');
  node.className = 'relationship-node';
  const isDiagram = /\bdiagram$/i.test(entry.type);
  const row = document.createElement('div');
  row.className = 'relationship-row';
  const toggle = document.createElement(isDiagram ? 'span' : 'button');
  toggle.className = isDiagram ? 'relationship-toggle-placeholder' : 'relationship-toggle';
  if (!isDiagram) {
    toggle.type = 'button';
    toggle.title = 'Show subtree and relationships';
    toggle.setAttribute('aria-label', `Expand ${entry.name}`);
    toggle.setAttribute('aria-expanded', 'false');
  } else {
    toggle.setAttribute('aria-hidden', 'true');
  }
  const children = document.createElement('div');
  children.className = 'relationship-children';
  children.hidden = true;
  let loaded = false;
  let loading = null;
  const nextAncestors = new Set(ancestors);
  nextAncestors.add(entry.id);
  const setExpanded = async expanded => {
    if (!expanded) {
      children.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      return;
    }
    if (!loaded) {
      if (!loading) loading = (async () => {
        const { detail } = await api(`/api/item/${encodeURIComponent(entry.id)}`);
        const content = groupRelationshipChildren(detail.relations, nextAncestors);
        const fragment = document.createDocumentFragment();
        for (const child of content.direct) fragment.append(relationshipNode(child, nextAncestors));
        for (const group of content.groups) {
          const folder = document.createElement('details');
          folder.className = 'relationship-folder';
          const summary = document.createElement('summary');
          summary.textContent = `${group.name} (${group.items.length})`;
          folder.append(summary);
          for (const child of group.items) folder.append(relationshipNode(child, nextAncestors));
          fragment.append(folder);
        }
        if (!fragment.childNodes.length) {
          const empty = document.createElement('span');
          empty.className = 'relationship-empty';
          empty.textContent = 'No further items';
          fragment.append(empty);
        }
        children.replaceChildren(fragment);
        loaded = true;
      })().finally(() => { loading = null; });
      await loading;
    }
    children.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
  };
  if (isDiagram) {
    row.append(toggle, relationshipObjectButton(entry, handle(() => openDetail(entry.id, entry), 'error')));
    node.append(row);
  } else {
    toggle.addEventListener('click', handle(() => setExpanded(children.hidden), 'error'));
    row.append(toggle, relationshipObjectButton(entry, handle(() => setExpanded(true), 'error')));
    node.append(row, children);
  }
  return node;
}

function renderRelationshipTree() {
  const query = $('search').value.trim();
  const tree = document.createElement('div');
  tree.className = 'relationship-tree';
  if (query) {
    const categories = groupRelationshipCategories(items.map(item => ({ item })));
    const selected = renderRelationshipCategories(categories, true);
    for (const entry of selected?.items ?? []) tree.append(relationshipNode(entry, new Set()));
    if (!selected?.items.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-list';
      empty.textContent = 'No items found in the tree.';
      tree.append(empty);
    }
    $('results').replaceChildren(tree);
    return;
  }
  const root = relationshipRoot;
  if (!root) {
    $('relationship-categories').replaceChildren();
    const loading = document.createElement('p');
    loading.className = 'empty-list';
    loading.textContent = state?.selection ? 'Loading Relationships tree…' : 'Choose a model';
    tree.append(loading);
    $('results').replaceChildren(tree);
    return;
  }
  const selected = renderRelationshipCategories(groupRelationshipCategories(root.detail.relations));
  for (const entry of selected?.items ?? []) tree.append(relationshipNode(entry, new Set([root.entry.id])));
  if (!selected?.items.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-list';
    empty.textContent = 'No items in this area.';
    tree.append(empty);
  }
  $('results').replaceChildren(tree);
}

async function relatedClassDiagrams(relations,current) {
  const targets = new Map();
  const symbols = new Set(relations.filter(r=>r.role==='_Ent2_Class_To_CDClass' && r.item.nativeClass==='_Ent2_CDClass').map(r=>r.item.id));
  for (const id of symbols) {
    if (!current()) break;
    const {detail} = await api(`/api/item/${encodeURIComponent(id)}`);
    for (const r of detail.relations)
      if (r.role==='_Ent2_Symbol_To_Diagram' && r.item.nativeClass==='_Ent2_ClassDiagram') targets.set(r.item.id,r.item);
  }
  return [...targets.values()].sort((a,b)=>a.name.localeCompare(b.name,'en'));
}

$('diagram-back').addEventListener('click', () => {
  const previous = diagramTrail.pop();
  if (previous) openDetail(previous.entry.id, previous.entry, true, false, previous.relationsOpen);
});

function openLinkedDetail(id,entry=null) {
  if(selectedEntry && selectedId!==id)
    diagramTrail.push({entry:selectedEntry,relationsOpen:$('object-relations').open});
  return openDetail(id,entry,true);
}

$('refresh-diagram').addEventListener('click', () => openDetail(selectedId, selectedEntry, true, true));

function renderDiagramTabs(focus = false) {
  drawTabs($('diagram-tabs'),diagramTabs,selectedId,entry=>openDetail(entry.id,entry),closeDiagramTab,'detail',focus);
}
function drawTabs(bar,diagramTabs,selectedId,open,closeTab,controls,focus=false) {
  bar.hidden = !diagramTabs.size;
  bar.replaceChildren();
  const pane = paneControllers.get(bar.closest('.window-pane'));
  const ordered = orderedTabs(diagramTabs);
  for (const [id, tab] of ordered) {
    const group = document.createElement('span'), button = document.createElement('button'), close = document.createElement('button');
    group.className = 'diagram-tab';
    group.classList.toggle('pinned',!!tab.pinned);
    button.dataset.tabId = id;
    button.setAttribute('role','tab');
    button.setAttribute('aria-controls',controls);
    button.setAttribute('aria-selected',String(id === selectedId));
    button.tabIndex = id === selectedId || (!diagramTabs.has(selectedId) && !bar.childElementCount) ? 0 : -1;
    button.title = button.textContent = tab.entry.name;
    const icon = diagramTypeIcon(tab.entry.type);
    if (icon) {
      icon.setAttribute('aria-hidden','true');
      button.prepend(icon);
    }
    if (tab.pinned) {
      const pin = document.createElement('span');
      pin.className = 'tab-pin';
      pin.setAttribute('aria-hidden','true');
      pin.append(menuActionIcon('pin'));
      button.prepend(pin);
      button.setAttribute('aria-label',`Pinned: ${tab.entry.name}`);
    }
    const activate = () => {
      if (id !== selectedId) open(tab.entry);
      bar.querySelector('[aria-selected=true]')?.focus();
    };
    button.addEventListener('click', activate);
    dragToCompare(button,tab.entry,pane);
    bindDiagramMenu(group,tab.entry,pane);
    close.textContent = '×';
    close.setAttribute('aria-label',`Close tab: ${tab.entry.name}`);
    close.title = 'Close tab';
    close.addEventListener('click', () => closeTab(id));
    group.addEventListener('auxclick', e => { if (e.button === 1) { e.preventDefault(); closeTab(id); } });
    button.addEventListener('keydown', e => {
      const ids = ordered.map(([id])=>id), i = ids.indexOf(id);
      if (e.key === 'Delete') { e.preventDefault(); closeTab(id); return; }
      const next = {ArrowLeft:(i+ids.length-1)%ids.length,ArrowRight:(i+1)%ids.length,Home:0,End:ids.length-1}[e.key];
      if (next === undefined) return;
      e.preventDefault();
      bar.querySelectorAll('[role=tab]')[next].click();
    });
    group.append(button, close);
    bar.append(group);
  }
  const active = bar.querySelector('[aria-selected=true]');
  active?.scrollIntoView({block:'nearest',inline:'nearest'});
  if (focus) active?.focus();
}

function closeDiagramTab(id) {
  const ids = orderedTabs(diagramTabs).map(([id])=>id), i = ids.indexOf(id);
  diagramTabs.delete(id);
  if (id !== selectedId) { renderDiagramTabs(true); return; }
  const next = ids[i+1] ?? ids[i-1];
  if (next) { openDetail(next, diagramTabs.get(next).entry); renderDiagramTabs(true); return; }
  ++detailSequence;
  stopLoading($('detail-loading'));
  selectedEntry = selectedId = null;
  diagramTrail.length = 0;
  closeInspector();
  $('detail').hidden = true;
  setDiagramSearchVisible($('diagram-search'),false);
  renderDiagramTabs();
  renderResults();
  ($('catalog').classList.contains('collapsed') ? $('catalog') : $('search')).focus();
}

async function openDetail(id, entry = null, linked = false, refresh = false, relationsOpen = false) {
  const old = diagramTabs.get(selectedId);
  if (old && selectedId === id && !refresh && old.loaded) return true;
  diagramSearches.get($('diagram-search')).cancel();
  inspectors.get(mainStage).diagramResult = null;
  if (old?.loaded && !$('diagram-panel').hidden) {
    old.box = diagram.box ? [...diagram.box] : null;
    old.query = $('diagram-search').value;
    old.inspector = inspectors.get(mainStage).element;
  }
  closeInspector();
  if (!linked) diagramTrail.length = 0;
  $('diagram-back').hidden = !diagramTrail.length;
  $('diagram-links').hidden = true;
  const sequence = ++detailSequence;
  selectedId = id;
  selectedEntry = entry ?? diagramTabs.get(id)?.entry ?? items.find(item => item.id === id) ?? { id, name: 'Loading…', type: 'Object', path: '' };
  let tab = diagramTabs.get(id);
  if (!tab && /\bdiagram$/i.test(selectedEntry.type)) {
    tab = {entry:selectedEntry};
    diagramTabs.set(id,tab);
  }
  renderDiagramTabs();
  $('detail').hidden = false;
  startLoading($('detail-loading'), tab ? 'Loading diagram…' : 'Loading details…');
  $('detail-error').hidden = true;
  $('detail-warnings').hidden = true;
  $('attributes-panel').replaceChildren();
  $('relations-panel').replaceChildren();
  $('diagram').replaceChildren(diagram.svg);
  diagram.svg.replaceChildren();
  $('detail-name').textContent = selectedEntry.name || '(unnamed)';
  setDetailType(selectedEntry.type);
  $('refresh-diagram').disabled = true;
  $('detail-path').textContent = selectedEntry.path;
  $('detail-source').textContent = '';
  $('relations-count').textContent = '';
  $('diagram-panel').hidden = $('attributes-panel').hidden = $('object-relations').hidden = true;
  $('object-relations').open = relationsOpen;
  updateFavorite();
  renderResults();
  try {
    let request = tab?.request;
    if (!request || refresh) {
      request = api(`/api/item/${encodeURIComponent(id)}${refresh ? '?refresh=1' : ''}`);
      if (tab) {
        tab.request = request;
        tab.loaded = false;
        request.catch(() => { if (tab.request === request) tab.request = null; });
      }
    }
    const result = await request;
    if (sequence !== detailSequence) return false;
    selectedEntry = result.entry;
    $('detail-name').textContent = result.entry.name || '(unnamed)';
    setDetailType(result.entry.type);
    $('detail-path').textContent = result.entry.path;
    const detail = result.detail;
    if (!tab && (detail.diagram || /\bdiagram$/i.test(result.entry.type))) {
      tab = {entry:result.entry, request};
      diagramTabs.set(id,tab);
      renderDiagramTabs();
    }
    if (tab) { tab.entry = result.entry; tab.loaded = true; }
    $('detail-source').textContent = `${detail.cached ? 'From local copy' : `Directly from server · ${detail.sourceMs} ms`} · loaded ${formatTime(detail.loadedAt)}`;
    if (!detail.diagram) {
      $('attributes-panel').hidden = $('object-relations').hidden = false;
      renderAttributes(detail.attributes);
      renderRelations(detail.relations);
    }
    if (!detail.diagram) renderDetailWarnings(result, $('detail-warnings'));
    if (detail.diagram) {
      $('diagram-panel').hidden = false;
      const heading = $('detail-name');
      heading.tabIndex = 0;
      heading.setAttribute('role','button');
      heading.title = 'Show diagram details';
      diagram.render({...detail.diagram,relations:detail.relations,stepWidth:tab?.stepWidth});
      if (tab?.box) { diagram.box = [...tab.box]; diagram.update(); }
      $('diagram-search').value = tab?.query ?? '';
      $('diagram-search').dispatchEvent(new Event('input'));
      restoreDiagramInspector(tab,result,mainStage);
    }
    return true;
  } catch (error) {
    if (sequence === detailSequence) showError(error, 'detail-error');
    return false;
  } finally {
    if (sequence === detailSequence) {
      stopLoading($('detail-loading'));
      $('refresh-diagram').disabled = false;
    }
  }
}

const diagramIcons = new Map([
  ['Object Sequence Diagram',['sequence','M2 5h16m-4-3 4 3-4 3M18 15H2m4-3-4 3 4 3']],
  ['Class Diagram',['class','M3 2h14v16H3ZM3 7h14M3 12h14']],
  ['Use Case Diagram',['use-case','M18 10a8 5 0 1 1-16 0 8 5 0 1 1 16 0Z']],
  ['BPMN Diagram',['bpmn','m10 2 8 8-8 8-8-8ZM6 10h8M10 6v8']],
  ['BMM Diagram',['bmm','M15 10a5 5 0 1 1-5-5M18 10a8 8 0 1 1-8-8M10 10l8-8m-4 0h4v4']],
  ['Activity Diagram',['activity','m10 2 4 4-4 4-4-4ZM10 10v3M4 13h12M4 13v5M16 13v5']],
  ['State Diagram',['state','M6 4h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM3 9h14']],
  ['Entity Relationships Diagram',['entity','M1 7h5v6H1ZM14 7h5v6h-5ZM6 10l4-3 4 3-4 3Z']],
  ['Table Relationships Diagram',['table','M1 2h7v7H1ZM12 11h7v7h-7ZM1 5h7M12 14h7M8 6h3v8h1']],
  ['General Graphics Diagram',['graphics','M2 2h7v7H2ZM18 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM10 11l6 7H4Z']],
  ['Text Diagram',['text-diagram','M4 2h9l3 3v13H4ZM12 2v4h4M7 9h6M7 12h6M7 15h4']],
  ['Process Hierarchy Diagram',['hierarchy','M7 2h6v4H7ZM2 14h6v4H2ZM12 14h6v4h-6ZM10 6v4M5 14v-4h10v4']],
  ['Process Thread Diagram',['thread','M1 6h5v8H1ZM8 6h5v8H8ZM15 6h4v8h-4ZM6 10h2M13 10h2']],
  ['Object Collaboration Diagram',['collaboration','M8 1h4v4H8ZM1 14h4v4H1ZM15 14h4v4h-4ZM9 5l-5 9M11 5l5 9M5 16h10']],
]);
function diagramTypeIcon(type) {
  if (!/\bdiagram$/i.test(type)) return null;
  const [kind,path] = diagramIcons.get(type) ?? ['generic','M3 3h14v14H3ZM7 7h6v6H7Z'];
  const icon = document.createElement('span'), svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  icon.className = `diagram-type-icon result-${kind}`;
  svg.setAttribute('viewBox','0 0 20 20');
  svg.setAttribute('aria-hidden','true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg','path');
  shape.setAttribute('d',path);
  svg.append(shape);
  icon.append(svg);
  return icon;
}
function renderTypeLabel(label,type) {
  const icon = diagramTypeIcon(type);
  label.classList.toggle('type-badge',!icon);
  if (!icon) { label.textContent = type; return; }
  icon.title = type;
  icon.setAttribute('role','img');
  icon.setAttribute('aria-label',type);
  label.replaceChildren(icon);
}
function setDetailType(type) {
  $('refresh-diagram').hidden = (state?.offline && (!state.selection?.modelId || !!state.selection.copyId)) || !/\bdiagram$/i.test(type);
  renderTypeLabel($('detail-type'),type);
  $('detail').classList.toggle('diagram-detail', /\bdiagram$/i.test(type));
  const heading=$('detail-name');
  for(const attr of ['role','tabindex','title']) heading.removeAttribute(attr);
}
$('detail-name').addEventListener('click', () => {
  if (document.getSelection().isCollapsed && $('detail-loading').hidden && !$('diagram-panel').hidden) {
    inspectDiagramElement(selectedId,selectedEntry.type==='Object Sequence Diagram' ? 'callers' : 'diagram');
  }
});
$('detail-name').addEventListener('keydown', event=>{
  if (event.currentTarget.getAttribute('role')==='button' && ['Enter',' '].includes(event.key)) {
    event.preventDefault(); event.currentTarget.click();
  }
});

function setInspectorCollapsed(stage, collapsed, remember=false) {
  const inspector = inspectors.get(stage), aside = inspector.aside;
  const toggle = aside.querySelector('.close-inspector');
  aside.classList.toggle('collapsed',collapsed);
  aside.setAttribute('aria-label',collapsed ? 'Expand diagram element details' : 'Diagram element details');
  toggle.setAttribute('aria-expanded',String(!collapsed));
  if (collapsed) {
    aside.setAttribute('role','button');
    aside.setAttribute('aria-expanded','false');
    aside.tabIndex = 0;
    aside.title = 'Expand diagram element details';
  } else {
    for (const name of ['role','aria-expanded','tabindex','title']) aside.removeAttribute(name);
  }
  if (remember) {
    localStorage.setItem(inspector.visibilityKey,collapsed ? 'closed' : 'open');
    (collapsed ? aside : toggle).focus();
  }
}

function closeInspector(stage=mainStage) {
  const inspector = inspectors.get(stage);
  inspector.sequence++;
  inspector.element = null;
  inspector.aside.hidden = true;
}

function renderDetailWarnings({entry,detail}, container) {
  const warnings = (detail.warnings ?? []).filter(message =>
    !message.endsWith(': the attachment is not a text document; its bytes are not rendered as text.') &&
    !message.endsWith(': príloha nie je textový dokument; jej bajty sa nevykresľujú ako text.'));
  if (state.offline && ['Class Diagram', 'Object Sequence Diagram'].includes(entry.type) && !detail.diagram?.uml)
    warnings.unshift(`This copy does not yet include UML semantics for classes and messages. ${state.selection?.modelId ? 'Use Refresh to reload it.' : 'Open the model online to reload it.'}`);
  if (detail.textOnly) warnings.unshift('This offline copy only contains text properties. Open the model online to reload it.');
  container.replaceChildren();
  container.hidden = !warnings.length;
  if (!warnings.length) return;
  const details = document.createElement('details'), summary = document.createElement('summary');
  summary.textContent = `Warnings and limitations (${warnings.length})`;
  details.append(summary);
  for (const warning of warnings) {
    const paragraph = document.createElement('p');
    paragraph.textContent = warning;
    details.append(paragraph);
  }
  container.append(details);
}

function restoreDiagramInspector(tab, result, stage) {
  const {entry} = result;
  inspectors.get(stage).diagramResult = result;
  renderDetailWarnings(result, inspectors.get(stage).warnings);
  if (entry.type === 'Object Sequence Diagram') diagramLinks(result);
  const target = tab.inspector ?? {id:entry.id, link:entry.type === 'Object Sequence Diagram' ? 'callers' : 'diagram'};
  inspectDiagramElement(target.id, target.link, stage, target.id === entry.id ? result : null,target);
}

async function loadLinks(detail, isProbe, current) {
  const readRelations = async id => {
    if (!current()) throw new Error('The diagram selection has changed.');
    return (await api(`/api/item/${encodeURIComponent(id)}`)).detail.relations;
  };
  const owners = [];
  if (isProbe) owners.push(detail.relations);
  else for (const id of new Set(sequenceOwners(detail.relations).map(item=>item.id)))
    owners.push(await readRelations(id));
  const callers = new Map();
  for (const id of new Set(sequenceProbes(owners.flat()).map(item=>item.id)))
    for (const r of await readRelations(id))
      if (r.role==='_Ent2_Symbol_To_Diagram' && r.item.nativeClass==='_Ent2_ObjectSequenceDiagram') callers.set(r.item.id,r.item);
  return [...callers.values()].sort((a,b)=>a.name.localeCompare(b.name,'en'));
}

function diagramLinks(result) {
  if (!sqdLinks.has(result)) {
    const generation = linksGeneration;
    const request = loadLinks(result.detail,false,()=>generation===linksGeneration);
    sqdLinks.set(result,request);
    // Keep successful reads with this diagram version; allow a failed prefetch to retry on open.
    request.catch(()=>sqdLinks.delete(result));
  }
  return sqdLinks.get(result);
}

async function inspectDiagramElement(id, link, stage=mainStage, loaded=null, location={id,link}) {
  const inspector = inspectors.get(stage);
  inspector.element = location;
  stage.querySelector('.inspector-back').hidden = !location.previous;
  const sequence = ++inspector.sequence;
  const current = () => sequence === inspector.sequence;
  const panel = inspector.panel;
  inspector.aside.hidden = false;
  setInspectorCollapsed(stage,localStorage.getItem(inspector.visibilityKey)==='closed');
  inspector.name.textContent = 'Element details';
  panel.textContent = 'Loading…';
  try {
    const result = loaded ?? (inspector.diagramResult?.entry.id === id ? inspector.diagramResult : await api(`/api/item/${encodeURIComponent(id)}`));
    const { entry, detail } = result;
    if (!current()) return;
    inspector.name.textContent = entry.name;
    panel.replaceChildren();
    const diagramLink = target => {
      const link = document.createElement('a');
      link.href = '#diagram';
      link.className = 'sqd-link';
      link.setAttribute('aria-label', `Open ${target.nativeClass==='_Ent2_ClassDiagram'?'CLD':'SQD'}: ${target.name}`);
      const arrow = document.createElement('span');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '↗';
      link.append(arrow, target.name);
      link.addEventListener('click', event => {
        event.preventDefault();
        openLinkedDetail(target.id,target);
      });
      return link;
    };
    const classLinks = link === 'class' ? document.createElement('div') : null;
    if (classLinks) {
      classLinks.textContent = 'Finding related CLDs…';
      panel.append(classLinks);
    }
    if (link === 'sequence') {
      const targets = new Map(detail.relations
        .filter(r => r.role === '_Ent2_ParentOSD_To_ObjectSequenceDiagram' && r.item.nativeClass === '_Ent2_ObjectSequenceDiagram')
        .map(r => [r.item.id, r.item]));
      if (!targets.size) panel.append('No sequence diagram is assigned to this reference.');
      for (const target of targets.values()) {
        panel.append(diagramLink(target));
      }
    }
    const properties = inspectorProperties(detail.attributes);
    if (detail.diagram) {
      const {changedAt, changedBy} = detail.diagram.history ?? {};
      const line = document.createElement('small');
      const values = [changedAt && formatTime(changedAt), changedBy].filter(Boolean);
      line.textContent = `Last changed: ${values.join(', ') || 'Not available'}`;
      panel.append(line);
    }
    panel.append(properties);
    const relations = document.createElement('details'), label = document.createElement('summary');
    label.textContent = `All relationships (${detail.relations.length})`;
    relations.append(label);
    relations.addEventListener('toggle', () => {
      if (relations.open && relations.childElementCount === 1 && !relations.dataset.rendered) {
        renderRelations(detail.relations, relations, related => {
          if(related.id===id)return;
          location.relationsOpen=relations.open;
          location.propertiesOpen=properties.querySelector('details').open;
          inspectDiagramElement(related.id,undefined,stage,null,{id:related.id,previous:location});
        });
        relations.dataset.rendered = 'true';
      }
    });
    panel.append(relations);
    if(location.relationsOpen)relations.open=true;
    if(location.propertiesOpen)properties.querySelector('details').open=true;
    if (classLinks) {
      try {
        const targets = await relatedClassDiagrams(detail.relations,current);
        if (!current()) return;
        classLinks.replaceChildren(...targets.map(diagramLink));
        if (!targets.length) classLinks.textContent = 'No CLD is assigned to this class.';
      } catch (error) {
        if (current()) classLinks.textContent = `Could not load related CLDs: ${error.message}`;
      }
    }
    if (link === 'sequence' || link === 'callers') {
      const section=document.createElement('section'), heading=document.createElement('h3'), list=document.createElement('div');
      heading.textContent='Referenced by';
      list.textContent='Loading references…';
      section.append(heading,list);
      panel.insertBefore(section,properties);
      try {
        const callers = await (link==='callers' ? diagramLinks(result) : loadLinks(detail,true,current));
        if(!current())return;
        list.replaceChildren(...callers.map(diagramLink));
        if(!callers.length)list.textContent='No SQD references this target through a probe.';
      } catch(error) {
        if(current())list.textContent=`Could not load references: ${error.message}`;
      }
    }
  } catch (error) {
    if (current()) panel.textContent = `Could not load element details: ${error.message}`;
  }
}

function inspectorProperties(attributes) {
  const section = document.createElement('section'), heading = document.createElement('h3');
  heading.textContent = 'Properties';
  const visible = document.createElement('div'), more = document.createElement('details');
  const summary = document.createElement('summary'), other = document.createElement('div');
  section.append(heading, visible, more);
  more.append(summary, other);
  const storageKey = 'select-reader:pinned-properties:v2';
  const defaults = new Map([['Description','Description'], ['Popis','Popis'], ['AttributeDeclarations','Attribute declaration'],
    ['AttributeDeclaration','Attribute declaration'], ['Attribute declaration','Attribute declaration']]);
  const stored = localStorage.getItem(storageKey);
  const pinned = new Set(stored === null
    ? [...defaults.values(), ...JSON.parse(localStorage.getItem('select-reader:pinned-properties') ?? '[]')]
    : JSON.parse(stored));
  function draw(focusKey) {
    visible.replaceChildren();
    other.replaceChildren();
    let remaining = 0;
    const keys = [...defaults.keys()].filter(key => Object.hasOwn(attributes,key))
      .concat(Object.keys(attributes).filter(key => !defaults.has(key)).sort((a,b) => a.localeCompare(b,'en')));
    for (const key of keys) {
      const label = defaults.get(key) ?? key;
      const active = pinned.has(label), parent = active ? visible : other;
      if (!active) remaining++;
      renderAttributes({ [label]: defaults.has(key) ? attributes[key] || 'Not set' : attributes[key] }, parent);
      const star = document.createElement('button');
      star.type = 'button';
      star.className = 'property-star';
      star.textContent = active ? '★' : '☆';
      star.setAttribute('aria-pressed', String(active));
      star.title = `${active ? 'Unpin property' : 'Pin property'}: ${label}`;
      star.setAttribute('aria-label', star.title);
      star.addEventListener('click', () => {
        const next = new Set(pinned);
        if (active) next.delete(label); else next.add(label);
        try { localStorage.setItem(storageKey, JSON.stringify([...next])); }
        catch (error) { showError(error); return; }
        if (active) { pinned.delete(label); more.open = true; } else pinned.add(label);
        draw(label);
      });
      parent.lastElementChild.querySelector('dt').append(star);
    }
    summary.textContent = `More properties (${remaining})`;
    more.hidden = !remaining;
    if (!Object.keys(attributes).length) visible.append('This object has no text properties.');
    if (focusKey) [...section.querySelectorAll('.property-star')].find(star => star.closest('dt').firstChild.textContent === focusKey)?.focus();
  }
  draw();
  return section;
}

function renderAttributes(attributes, panel = $('attributes-panel')) {
  const entries = Object.entries(attributes);
  const preferred = ['Description', 'Popis', 'Objective', 'Scenarios', 'Preconditions', 'Postconditions'];
  entries.sort(([a], [b]) => {
    const x = preferred.indexOf(a), y = preferred.indexOf(b);
    return (x < 0 ? 100 : x) - (y < 0 ? 100 : y) || a.localeCompare(b);
  });
  for (const [key, value] of entries) {
    const list = document.createElement('dl'), name = document.createElement('dt'), content = document.createElement('dd');
    list.className = 'attribute';
    const fullText = key === 'Full text (Description)' || key === 'Celé znenie (Description)';
    name.textContent = fullText ? 'Full text (Description)' : key;
    content.textContent = preferred.includes(key) || fullText ? descriptionText(value) : value;
    list.append(name, content);
    panel.append(list);
  }
  if (!entries.length) panel.append('This object has no text properties.');
}

function renderRelations(relations, panel = $('relations-panel'), inspect = entry => openLinkedDetail(entry.id, entry)) {
  if (panel === $('relations-panel')) $('relations-count').textContent = `(${relations.length})`;
  const groups = new Map();
  for (const relation of relations) {
    if (!groups.has(relation.role)) groups.set(relation.role, []);
    groups.get(relation.role).push(relation.item);
  }
  for (const [role, entries] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const group = document.createElement('div'), title = document.createElement('h3');
    group.className = 'relation-group';
    title.textContent = `${role} · ${entries.length}`;
    group.append(title);
    for (const entry of entries) {
      const button = document.createElement('button'), type = document.createElement('small');
      button.className = 'relation';
      button.textContent = entry.name || '(unnamed)';
      type.textContent = entry.type;
      button.append(type);
      button.addEventListener('click', () => inspect(entry));
      group.append(button);
    }
    panel.append(group);
  }
  if (!relations.length) panel.append('No relationships have been loaded for this object.');
}

function updateFavorite() {
  const enabled = favorites.has(selectedId);
  $('favorite').textContent = enabled ? '★' : '☆';
  $('favorite').setAttribute('aria-pressed', String(enabled));
  extraPanes.forEach(pane=>pane.showFavorite());
}

const recentKey = 'select-reader:recent-models';
const selectionKey = s => JSON.stringify([s.server.toLowerCase(), s.repository, s.model, s.modelId ?? '', s.copyId ?? '']);
function localCopyName(s) { return s.localName ?? `${s.repository} / ${s.model}`; }
function recentModels() { return JSON.parse(localStorage.getItem(recentKey) ?? '[]'); }
function rememberModel(s) {
  if (s?.copyId) {
    const { copyId, localName, downloadName, ...source } = s;
    s = source;
  }
  if (s?.modelId) localStorage.setItem(recentKey, JSON.stringify([s, ...recentModels().filter(other => selectionKey(other) !== selectionKey(s))].slice(0, 10)));
}
let repositoryGeneration = 0;
const repositorySelect = searchableSelect($('repository'));
const modelSelect = searchableSelect($('model'));
async function showPicker() {
  if ($('picker-busy').ariaBusy === 'true' || $('picker').open) return;
  $('picker-error').hidden = true;
  $('history').replaceChildren();
  $('history-section').hidden = true;
  if (!await withPickerBusy('Loading local copies…', refreshHistory)) return;
  $('picker').showModal();
  discoverRepositories();
}
async function withPickerBusy(label, action) {
  const overlay = $('picker-busy');
  if (overlay.ariaBusy === 'true') return false;
  setText('picker-busy-label', label);
  overlay.showModal();
  overlay.ariaBusy = 'true';
  try { await action(); return overlay.open; }
  finally { overlay.ariaBusy = null; if (overlay.open) overlay.close(); }
}
function openPickerModel(request, stillSelected = () => true) {
  return withPickerBusy('Opening model…', async () => {
    const opened = await api('/api/open', request);
    rememberModel(opened.selection);
    if (!stillSelected()) return;
    await poll();
    closePicker();
  });
}
function removableModelRow(button, label, onRemove) {
  const row = document.createElement('div'), remove = document.createElement('button');
  row.className = 'history-row';
  remove.type = 'button';
  remove.className = 'model-remove';
  remove.append(menuActionIcon('remove'));
  remove.title = label;
  remove.setAttribute('aria-label', label);
  remove.addEventListener('click', handle(onRemove, 'picker-error'));
  row.append(button, remove);
  return row;
}
function modelHistoryButton(selection, updatedAt, incomplete = false) {
  const button = document.createElement('button');
  button.type = 'button';
  const label = document.createElement('strong');
  label.textContent = localCopyName(selection);
  const description = document.createElement('small');
  description.textContent = updatedAt ? `${selection.server} · ${formatTime(updatedAt,{seconds:false})}` : selection.server;
  const lines = [label, description];
  if (incomplete) {
    const notice = document.createElement('small');
    notice.textContent = 'Incomplete copy. Missing diagrams will be downloaded after opening.';
    lines.push(notice);
  }
  button.append(...lines);
  return button;
}

async function refreshHistory() {
  try {
    if (!localStorage.getItem(recentKey)) rememberModel(state?.selection);
    const recent = recentModels();
    const seen = new Set();
    const servers = recent.map(model => model.server.trim()).filter(server => {
      const key = server.toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    $('servers').replaceChildren(...servers.map(server => new Option(server, server)));
    $('recent-section').hidden = !recent.length;
    $('recent-models').replaceChildren();
    for (const selection of recent) {
      const button = modelHistoryButton(selection);
      button.addEventListener('click', handle(() => openPickerModel({ ...selection, newCopy: true }), 'picker-error'));
      $('recent-models').append(removableModelRow(button, `Remove from recently opened: ${selection.model}`, async () => {
        localStorage.setItem(recentKey, JSON.stringify(recentModels().filter(other => selectionKey(other) !== selectionKey(selection))));
        await refreshHistory();
      }));
    }
    const history = await api('/api/history');
    $('history-section').hidden = history.length === 0;
    $('history').replaceChildren();
    for (const item of history) {
      const button = modelHistoryButton(item.selection, item.updatedAt, !item.comparable);
      button.addEventListener('click', handle(() => openPickerModel({ ...item.selection, offline: true }), 'picker-error'));
      const name = localCopyName(item.selection);
      const row = removableModelRow(button, `Delete local copy: ${name}`, async () => {
        const active = state?.selection && selectionKey(state.selection) === selectionKey(item.selection);
        if (!confirm(`Delete the local copy of ${item.selection.server} / ${name}?${active ? ' The current model will be closed.' : ''} The model on the server will not be changed.`)) return;
        await api('/api/cache/remove', { ...item.selection, closeActive: !!active });
        await poll();
        await refreshHistory();
      });
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'model-edit';
      edit.append(menuActionIcon('edit'));
      edit.title = `Rename local copy: ${name}`;
      edit.setAttribute('aria-label', edit.title);
      edit.addEventListener('click', handle(async () => {
        const active = state?.selection && selectionKey(state.selection) === selectionKey(item.selection);
        const updated = prompt(`Rename this local copy.${active && !item.selection.copyId ? ' The current model will be closed.' : ''}`, name);
        if (updated === null || updated.trim() === name) return;
        await withPickerBusy('Renaming local copy…', async () => {
          await api('/api/cache/rename', { ...item.selection, name: updated, closeActive: !!active });
          await refreshHistory();
          await poll();
        });
      }, 'picker-error'));
      row.insertBefore(edit, row.lastElementChild);
      $('history').append(row);
    }
  } catch (error) { showError(error, 'picker-error'); }
}

function populateRepositories() {
  resetAuthentication();
  const server = $('server').value.trim().toLowerCase();
  const matches = server === discoveredServer ? repositories : [];
  $('repository').replaceChildren(new Option(matches.length ? 'Select a repository' : 'Load repositories from the server first', ''),
    ...matches.map(repository => new Option(`${repository.name} (${repository.port})`, repository.name)));
  $('repository').disabled = !matches.length;
  repositorySelect.refresh();
  resetModelList();
  updateAuthenticationControls();
}

const compareLeft=$('compare-left'), compareRight=$('compare-right'), comparePicker=$('compare-picker');
let compareCopies=[], compareToken=0;
const comparisonViews=['a','b'].map(side=>new Diagram($(`compare-view-${side}`),$(`compare-note-${side}`),()=>{}));
comparisonViews.forEach(view=>bindElementMenu({view}));
let comparisonRender=0;
$('compare-result').addEventListener('close',()=>{ comparisonRender++; });
function tintComparisonRows(view) {
  const tints=[];
  for (const row of view.svg.querySelectorAll('.visual-diff')) {
    const sequence=row.matches('.uml-sequence-note,.uml-sequence-probe,.uml-sequence-message');
    if (!sequence && !row.matches('text,tspan')) continue;
    const bounds=row.getBBox();
    const rect=document.createElementNS('http://www.w3.org/2000/svg','rect');
    rect.setAttribute('class','compare-row-tint');
    rect.setAttribute('x',sequence?view.initial[0]:bounds.x-2);
    rect.setAttribute('width',sequence?view.initial[2]:bounds.width+4);
    rect.setAttribute('y',bounds.y-1);
    rect.setAttribute('height',bounds.height+2);
    tints.push({row,rect,sequence});
  }
  for(const {row,rect,sequence} of tints) {
    if (sequence) row.parentNode.prepend(rect);
    else {
      const text=row.closest('text');
      text.before(rect);
    }
  }
}
async function showComparisonDiagrams(change,selections) {
  const request=++comparisonRender;
  for(const view of comparisonViews){ view.linkedView=null; view.sharedBounds=null; }
  $('compare-panes').hidden=false;
  const diagrams=await Promise.all(comparisonViews.map(async(view,side)=>{
    view.svg.replaceChildren();
    view.box=null;
    const id=change.ids[side];
    view.container.hidden=!id;
    view.notice.textContent=id?'Loading diagram…':'Diagram not present in this copy.';
    if(!id)return;
    try {
      return await api('/api/compare/diagram',{selection:selections[side],id});
    } catch(error) {
      if(request===comparisonRender){view.container.hidden=true;view.notice.textContent=error.message;}
    }
  }));
  if(request!==comparisonRender)return;
  const layouts=diagrams.every(data=>data?.uml?.kind==='sequence')
    ? comparisonSequenceLayouts(diagrams[0].uml,diagrams[1].uml,change.sequenceAliases,diagrams.map(d=>d.symbols)) : [];
  comparisonViews.forEach((view,side)=>{
    if(!diagrams[side])return;
    try {
      view.render(diagrams[side],layouts[side],true);
      const marks=new Map(change.marks[side].map(mark=>[mark.id,mark]));
      for(const node of view.svg.querySelectorAll('[data-symbol-id],[data-connection]')) {
        const mark=marks.get(node.dataset.symbolId??node.dataset.connection);
        if(!mark)continue;
        if(mark.whole)node.classList.add('visual-diff');
        else if(mark.numberOnly)node.querySelector('.sequence-step-number')?.classList.add('visual-diff');
        else {
          const members=new Set(mark.members);
          for(const row of node.querySelectorAll('[data-target]'))
            if(members.has(row.dataset.target))row.classList.add('visual-diff');
        }
      }
      tintComparisonRows(view);
      if(view.sequenceChunks?.length)view.update();
    } catch(error) {
      if(request===comparisonRender){view.container.hidden=true;view.notice.textContent=error.message;}
    }
  });
  if(request!==comparisonRender || comparisonViews.some(v=>!v.box || v.container.hidden)) return;
  const [a,b]=comparisonViews, [ax,ay,aw,ah]=a.initial, [bx,by,bw,bh]=b.initial;
  const x=Math.min(ax,bx), y=Math.min(ay,by);
  a.sharedBounds=b.sharedBounds=[x,y,Math.max(ax+aw,bx+bw)-x,Math.max(ay+ah,by+bh)-y];
  a.linkedView=b; b.linkedView=a; a.update();
}
const copyName=c=>c.selection.localName ?? c.selection.model;
const copyMetadata=c=>` · ${c.selection.server} / ${c.selection.repository} · ${formatTime(c.updatedAt)}`;
const copyLabel=c=>copyName(c)+copyMetadata(c);
function compareOption(copy, index) {
  const option = new Option('', String(index));
  const label = document.createElement('span'), name = document.createElement('strong');
  const metadata = document.createElement('small');
  name.textContent = localCopyName(copy.selection);
  metadata.textContent = `${copy.selection.server} · ${formatTime(copy.updatedAt,{seconds:false})}`;
  label.className = 'compare-copy-label';
  label.append(name, metadata);
  option.append(label);
  return option;
}
function comparePlaceholder() {
  const option = new Option('Select a local copy…', '', true, true);
  option.disabled = true;
  return option;
}
function updateCompareSelection() {
  $('compare-run').disabled=compareCopies.length<2 || !compareLeft.value || !compareRight.value || compareLeft.value===compareRight.value;
}
compareLeft.onchange=compareRight.onchange=updateCompareSelection;
$('compare-dismiss').onclick=()=>comparePicker.close();
$('compare-back').onclick=()=>$('compare-result').close();
comparePicker.onclose=()=>{compareToken++;};
$('compare-models').onclick=async()=>{
  const token=++compareToken;
  comparePicker.showModal();
  compareCopies=[];
  compareLeft.replaceChildren(comparePlaceholder()); compareRight.replaceChildren(comparePlaceholder());
  updateCompareSelection();
  setText('compare-status','Checking local copies…');
  try {
    const history=await api('/api/history');
    if(token!==compareToken)return;
    compareCopies=history.filter(c=>c.comparable);
    for(const select of [compareLeft,compareRight])
      select.append(...compareCopies.map(compareOption));
    setText('compare-status',compareCopies.length<2?'Two fully downloaded local copies are required.':'');
    updateCompareSelection();
  } catch(error) { if(token===compareToken)setText('compare-status',error.message); }
};
$('compare-run').onclick=async()=>{
  const token=++compareToken, a=compareCopies[compareLeft.value], b=compareCopies[compareRight.value];
  $('compare-run').disabled=compareLeft.disabled=compareRight.disabled=true;
  setText('compare-status','Comparing local copies…');
  try {
    const changes=await api('/api/compare',{left:a.selection,right:b.selection});
    if(!comparePicker.open || token!==compareToken)return;
    setText('compare-status','');
    setText('compare-a',`A · ${copyLabel(a)}`); setText('compare-b',`B · ${copyLabel(b)}`);
    const list=$('compare-list'), lines=$('compare-lines');
    const search=$('compare-search'), types=$('compare-types');
    search.value='';
    syncCompareSearchClear();
    const counts=new Map();
    for (const change of changes) counts.set(change.type,(counts.get(change.type)??0)+1);
    const typeCounts=[...counts].sort(([a],[b])=>diagramRank(a)-diagramRank(b)||a.localeCompare(b,'en'));
    typeCounts.push(['*',changes.length]);
    types.replaceChildren(...typeCounts.map(diagramTypeButton));
    let activeType='*';
    const normalizeName=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('sk');
    function filter() {
      const words=normalizeName(search.value).trim().split(/\s+/);
      for(const button of types.children)button.setAttribute('aria-pressed',String(button.value===activeType));
      for(const button of list.children)button.hidden=(activeType!=='*' && activeType!==button.dataset.type) ||
        !words.every(word=>button.dataset.search.includes(word));
      if(!list.querySelector('[aria-current=true]:not([hidden])')){
        const first=list.querySelector('button:not([hidden])');
        if(first)first.click();
        else {
          list.querySelector('[aria-current=true]')?.removeAttribute('aria-current');
          comparisonRender++;
          $('compare-panes').hidden=$('compare-details').hidden=true;
          lines.replaceChildren(); setText('compare-diagram',changes.length?'No matching diagrams.':'No diagram differences.');
        }
      }
    }
    types.onclick=e=>{const b=e.target.closest('button');if(b){activeType=b.value;filter();}};
    search.oninput=filter;
    list.replaceChildren(); lines.replaceChildren();
    setText('compare-diagram',changes.length?'':'No diagram differences.');
    for(const change of changes) {
      const button=document.createElement('button');
      button.className='result';
      button.dataset.type=change.type;
      const key=normalizeName(change.name);
      button.dataset.search=key.replace(/\s+/g,'');
      const icon=diagramTypeIcon(change.type);
      if(icon)button.append(icon);
      const name=document.createElement('span'), status=document.createElement('span');
      name.className='result-text'; name.textContent=change.name;
      status.className='compare-status-dot';
      status.dataset.status=change.status;
      status.title=change.status;
      status.setAttribute('aria-hidden','true');
      button.setAttribute('aria-label',`${change.name}, ${change.status}`);
      button.append(name,status);
      button.onclick=()=>{
        for(const other of list.children)other.removeAttribute('aria-current');
        button.setAttribute('aria-current','true');
        setText('compare-diagram',change.name);
        $('compare-details').hidden=false;
        $('compare-details').open=true;
        void showComparisonDiagrams(change,[a.selection,b.selection]);
        comparisonViews.find(view=>!view.container.hidden)?.container.focus({preventScroll:true});
        const fragment=document.createDocumentFragment();
        for(const row of change.rows) {
          const label=document.createElement('strong'), cols=document.createElement('div');
          label.textContent=row.label; cols.className='compare-columns';
          for(const line of row.lines??[row]) for(const [side,mark] of [['left','−'],['right','+']]) {
            const cell=document.createElement('div');
            if(line[side]!==null) {
              const changed=line.left!==line.right;
              if(changed)cell.className=`diff-${side}`;
              cell.textContent=changed?`${mark} ${line[side]}`:line[side];
            }
            cols.append(cell);
          }
          fragment.append(label,cols);
        }
        lines.replaceChildren(fragment);
      };
      list.append(button);
    }
    $('compare-result').showModal(); filter();
  } catch(error) { if(token===compareToken)setText('compare-status',error.message); }
  finally { compareLeft.disabled=compareRight.disabled=false; updateCompareSelection(); }
};

function resetModelList() {
  modelListGeneration++;
  modelChoices = [];
  $('open-model').disabled = true;
  $('picker-status').textContent = '';
  $('model').replaceChildren(new Option('Load the repository models first', ''));
  $('model').disabled = true;
  modelSelect.refresh();
}

async function loadModels() {
  const server = $('server').value.trim(), repository = $('repository').value;
  if (!repository || discoveredServer !== server.toLowerCase()) throw new Error('Select a repository from the chosen server first.');
  const generation = ++modelListGeneration;
  $('model').disabled = true;
  $('model').replaceChildren(new Option('Loading models…', ''));
  modelSelect.refresh();
  $('picker-status').textContent = 'Connecting through Windows and reading models directly from the database…';
  try {
    const result = await api('/api/models', { server, repository });
    if (generation !== modelListGeneration) return;
    if (result.complete !== true || !Array.isArray(result.models)) throw new Error('The server did not return a complete model list.');
    modelChoices = result.models;
    $('model').replaceChildren(new Option(result.models.length ? 'Select a model' : 'The repository contains no models', ''),
      ...result.models.map(model => new Option(`${model.name} · version ${model.version}`, model.id)));
    $('model').disabled = !result.models.length;
    modelSelect.refresh();
    $('windows-status').textContent = 'Windows connection verified; the model list was read directly from the database without UserIdent.';
    $('picker-status').textContent = '';
  } catch (error) {
    if (generation !== modelListGeneration) return;
    $('model').replaceChildren(new Option('Model loading failed', ''));
    modelSelect.refresh();
    $('picker-status').textContent = 'Could not load the model list.';
    throw error;
  }
}

$('choose-model').addEventListener('click', showPicker);
for (const [id, route] of [['retry-index','/api/open'], ['retry-missing','/api/catalog/missing']]) {
  $(id).addEventListener('click', handle(async () => {
    $('retry-index').disabled = $('retry-missing').disabled = true;
    try { await api(route, state.selection); await poll(); }
    finally { $('retry-index').disabled = $('retry-missing').disabled = false; }
  }));
}
$('close-picker').addEventListener('click', closePicker);
$('server').addEventListener('input', () => {
  repositoryGeneration++;
  $('windows-status').textContent = '';
  $('auth-plaintext').checked = false;
  $('auth-port').value = '';
  updateAuthenticationMode();
  populateRepositories();
});
$('server').addEventListener('change', () => discoverRepositories());
$('windows-connect').addEventListener('click', async () => {
  if (windowsConnectionBusy) return;
  const target = $('server').value.trim();
  windowsConnectionBusy = true;
  $('windows-connect').disabled = true;
  $('windows-status').textContent = 'Windows is checking access to the enabler share using the existing network sign-in…';
  try {
    const result = await api('/api/windows-connection', { server: target });
    if (target !== $('server').value.trim()) return;
    if (!result.shareReadable || !result.networkIdentityVerified) throw new Error('The Windows connection was not confirmed.');
    $('windows-status').textContent = 'Windows access to the enabler share and its network identity have been verified. The application did not request a username or password. This check alone does not verify access to models.';
  } catch (error) {
    if (target === $('server').value.trim()) $('windows-status').textContent = error.message;
  } finally {
    windowsConnectionBusy = false;
    $('windows-connect').disabled = false;
  }
});
$('picker').addEventListener('close', resetAuthentication);
$('picker').addEventListener('close', () => {
  repositoryGeneration++;
  modelListGeneration++;
});
$('picker').addEventListener('cancel', resetAuthentication);
globalThis.addEventListener('pagehide', resetAuthentication);
$('auth-port').addEventListener('input', resetAuthentication);
$('auth-plaintext').addEventListener('change', () => {
  $('auth-port').value = $('auth-plaintext').checked ? '9700' : '';
  updateAuthenticationMode();
  resetAuthentication();
});

function updateAuthenticationMode() {
  const plain = $('auth-plaintext').checked;
  $('auth-plaintext-warning').hidden = !plain;
  $('auth-port-label').textContent = plain ? 'Broker port' : 'Broker TLS port';
  $('auth-port').placeholder = plain ? '9700' : 'TLS port from your administrator';
  $('auth-prepare').textContent = plain ? 'Prepare plain connection' : 'Verify secure connection';
}

function updateAuthenticationControls() {
  const port = Number($('auth-port').value);
  const targetReady = !!$('repository').value && discoveredServer === $('server').value.trim().toLowerCase() &&
    Number.isInteger(port) && port > 0 && port <= 65535;
  $('auth-prepare').disabled = authenticationBusy || !targetReady;
  $('auth-credentials').disabled = authenticationBusy || !preparedAuthentication;
  $('auth-check').disabled = authenticationBusy || !preparedAuthentication || !$('auth-username').value;
}

function clearCredentials() {
  $('auth-password').value = '';
  $('auth-username').value = '';
  $('auth-domain').value = '';
}

function closePicker() {
  resetAuthentication();
  $('picker').close();
}

function resetAuthentication() {
  authenticationGeneration++;
  preparedAuthentication = null;
  clearCredentials();
  $('auth-status').textContent = '';
  updateAuthenticationControls();
}

for (const id of ['auth-username', 'auth-domain', 'auth-password'])
  $(id).addEventListener('input', updateAuthenticationControls);

$('auth-current-identity').addEventListener('click', async () => {
  if (authenticationBusy || !preparedAuthentication) return;
  const generation = authenticationGeneration;
  clearCredentials();
  authenticationBusy = true;
  updateAuthenticationControls();
  $('auth-status').textContent = 'Reading the application process Windows account…';
  try {
    const identity = await api('/api/current-identity');
    if (generation !== authenticationGeneration) return;
    $('auth-username').value = identity.username;
    $('auth-domain').value = identity.domain;
    $('auth-status').textContent = `The Windows account has been filled in. ${identity.isLocalAccount === true ? 'This is a local computer account, not necessarily a corporate domain account. ' : ''}Compare it with the account you have already tried. No sign-in attempt was made; the account must be enabled in UserIdent on the target server.`;
  } catch (error) {
    if (generation === authenticationGeneration) $('auth-status').textContent = error.message;
  } finally {
    authenticationBusy = false;
    updateAuthenticationControls();
  }
});

$('auth-prepare').addEventListener('click', async () => {
  resetAuthentication();
  const generation = authenticationGeneration;
  const target = { server: $('server').value.trim(), repository: $('repository').value, port: Number($('auth-port').value),
    allowPlaintext: $('auth-plaintext').checked };
  authenticationBusy = true;
  updateAuthenticationControls();
  $('auth-status').textContent = target.allowPlaintext ? 'Preparing an unencrypted plain TCP connection…' : 'Verifying the certificate and sign-in profile over TLS…';
  try {
    const result = await api('/api/authentication/prepare', target);
    if (generation !== authenticationGeneration) return;
    if (result.encrypted !== !target.allowPlaintext || (target.allowPlaintext && result.plaintextAcknowledged !== true))
      throw new Error('The server did not confirm the selected connection method.');
    preparedAuthentication = target;
    $('auth-status').textContent = `${target.allowPlaintext ? 'The unencrypted TCP connection is ready; the password will be sent in plain text.' : 'The TLS connection is verified.'} Sign-in profile: ${result.context} / ${result.mechanism}. You can enter an account; verification will not open a model.`;
  } catch (error) {
    if (generation === authenticationGeneration) $('auth-status').textContent = error.message;
  } finally {
    authenticationBusy = false;
    updateAuthenticationControls();
  }
});

$('auth-check').addEventListener('click', async () => {
  if (!preparedAuthentication || authenticationBusy) return;
  const generation = authenticationGeneration;
  const input = { ...preparedAuthentication, username: $('auth-username').value, domain: $('auth-domain').value, password: $('auth-password').value };
  clearCredentials();
  authenticationBusy = true;
  updateAuthenticationControls();
  $('auth-status').textContent = input.allowPlaintext ? 'Verifying the account once over unencrypted TCP…' : 'Verifying the account once over TLS…';
  try {
    const result = await api('/api/authentication/check', input);
    if (generation !== authenticationGeneration) return;
    $('auth-status').textContent = result.credentialsVerified
      ? 'The account was verified. Credentials were not saved. Model access and the database session have not yet been confirmed.'
      : 'The server did not confirm account verification.';
  } catch (error) {
    if (generation === authenticationGeneration) $('auth-status').textContent = error.message;
  } finally {
    input.password = '';
    authenticationBusy = false;
    updateAuthenticationControls();
  }
});
const discoverRepositories = handle(async () => {
  const generation = ++repositoryGeneration;
  const server = $('server').value.trim();
  discoveredServer = '';
  populateRepositories();
  $('picker-error').hidden = true;
  if (!server) {
    $('picker-status').textContent = '';
    return;
  }
  if (!/^[a-z0-9][a-z0-9._-]{0,252}$/i.test(server))
    throw new Error('Enter a server name or IPv4 address, not a URL or path.');
  $('picker-status').textContent = 'Connecting directly to the database broker over TCP…';
  try {
    const result = await api('/api/repositories', { server });
    if (generation !== repositoryGeneration) return;
    repositories = result.repositories;
    discoveredServer = server.toLowerCase();
    populateRepositories();
    $('picker-status').textContent = `${repositories.length} repositories in ${result.elapsedMs} ms · TCP ${server}:${result.port} · protocol ${result.protocol}. Select a repository to load its models.`;
  } catch (error) {
    if (generation !== repositoryGeneration) return;
    $('picker-status').textContent = 'Could not load the repository list.';
    throw error;
  }
}, 'picker-error');
$('repository').addEventListener('change', handle(async () => {
  resetAuthentication();
  resetModelList();
  if ($('repository').value) await loadModels();
}, 'picker-error'));
$('model').addEventListener('change', () => { $('open-model').disabled = !$('model').value; });
$('picker-form').addEventListener('submit', handle(async event => {
  event.preventDefault();
  const model = modelChoices.find(item => item.id === $('model').value);
  if (!model) throw new Error('Select a model from the loaded list.');
  const generation = modelListGeneration;
  $('open-model').disabled = true;
  $('picker-status').textContent = 'Opening the model through the Windows connection…';
  try {
    await openPickerModel({ server: $('server').value.trim(), repository: $('repository').value, model: model.name, modelId: model.id, newCopy: true },
      () => generation === modelListGeneration);
  } finally {
    if (generation === modelListGeneration) $('open-model').disabled = !$('model').value;
  }
}, 'picker-error'));

function setupSearchClear(input) {
  const clear = input.closest('.searchbox').querySelector('.search-clear');
  const sync = () => { clear.disabled = !input.value; };
  input.addEventListener('input',sync);
  clear.addEventListener('click',()=>{
    input.value = '';
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.focus();
  });
  sync();
  return sync;
}
const syncCatalogSearchClear = setupSearchClear($('search'));
const syncCompareSearchClear = setupSearchClear($('compare-search'));
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  ++searchSequence;
  searchTimer = setTimeout(handle(() => runSearch()), 120);
});
$('type-filter').addEventListener('change', handle(() => {
  preferredType = $('type-filter').value;
  return runSearch();
}));
$('diagram-types').addEventListener('click', handle(event => {
  const button = event.target.closest('button');
  if (!button || button.value === activeCatalogType()) return;
  preferredType = button.value;
  for (const item of $('diagram-types').children) item.setAttribute('aria-pressed', String(item === button));
  return runSearch();
}));
$('relationship-categories').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.value === relationshipCategory) return;
  relationshipCategory = button.value;
  relationshipTreeRendered = false;
  renderResults();
});
for (const button of document.querySelectorAll('[data-kind]')) {
  button.addEventListener('click', handle(async () => {
    clearTimeout(searchTimer);
    $('search').value = '';
    syncCatalogSearchClear();
    kind = button.dataset.kind;
    preferredType = kind === 'diagrams' ? defaultDiagramType : '';
    items = [];
    diagramHits = null;
    relationshipTreeRendered = false;
    $('results').replaceChildren();
    $('result-count').textContent = 'Loading…';
    $('search-time').textContent = '';
    renderState();
    try {
      await runSearch();
    } catch (error) {
      $('result-count').textContent = 'Search failed.';
      throw error;
    }
  }));
}
$('favorites-filter').addEventListener('click', () => {
  favoriteOnly = !favoriteOnly;
  $('favorites-filter').setAttribute('aria-pressed', String(favoriteOnly));
  renderResults();
});
function toggleFavorite(id) {
  if (favorites.has(id)) favorites.delete(id); else favorites.add(id);
  localStorage.setItem(favoriteKey(), JSON.stringify([...favorites]));
  updateFavorite();
  renderResults();
}
$('favorite').addEventListener('click', handle(async () => toggleFavorite(selectedId)));
$('zoom-in').addEventListener('click', () => diagram.zoom(1 / 1.25));
$('zoom-out').addEventListener('click', () => diagram.zoom(1.25));
$('fit').addEventListener('click', () => diagram.fit());
function updateDiagramSearch(view, input, matches, insideOnly = false) {
  const search = diagramSearches.get(input);
  search.clearTimer();
  search.syncClear();
  try {
    const count = view.find(input.value,insideOnly);
    const first = count ? view.nextMatch(1) : null;
    matches.textContent = first ? `${first.index} / ${first.total}` : input.value ? `${count} matches` : '';
    for (const button of input.closest('.diagram-toolbar').querySelectorAll('[data-search-direction]')) {
      button.disabled = !count;
      button.hidden = !count;
    }
    search.query = input.value;
  } catch (error) {
    matches.textContent = 'Search failed.';
    for (const button of input.closest('.diagram-toolbar').querySelectorAll('[data-search-direction]')) {
      button.disabled = true;
      button.hidden = true;
    }
    throw error;
  } finally {
    search.cancel();
  }
}
function setDiagramSearchVisible(input, visible) {
  const pane = input.closest('.window-pane'), toolbar = input.closest('.diagram-toolbar');
  const toggle = pane.querySelector('[data-command=search]');
  const restoreFocus = !visible && toolbar.contains(document.activeElement);
  toolbar.hidden = !visible;
  toggle.setAttribute('aria-expanded',String(visible));
  if (visible) {
    input.focus();
    input.select();
    const search = diagramSearches.get(input);
    if (search.query !== input.value) search.schedule();
  } else {
    diagramSearches.get(input).cancel();
  }
  if (restoreFocus) toggle.focus();
}

function setupDiagramSearch(view, input, matches) {
  const pane = input.closest('.window-pane'), toolbar = input.closest('.diagram-toolbar');
  const searchToggle = pane.querySelector('[data-command=search]');
  const progress = toolbar.querySelector('.diagram-search-progress');
  let timer = null;
  const search = {
    query: null,
    syncClear: setupSearchClear(input),
    clearTimer() { clearTimeout(timer); timer = null; },
    cancel() {
      search.clearTimer();
      progress.hidden = true;
      toolbar.removeAttribute('aria-busy');
    },
    schedule() {
      search.cancel();
      matches.textContent = '';
      for (const button of toolbar.querySelectorAll('[data-search-direction]')) {
        button.disabled = true;
        button.hidden = true;
      }
      if (!input.value.trim()) {
        updateDiagramSearch(view,input,matches);
        return;
      }
      progress.hidden = false;
      toolbar.setAttribute('aria-busy','true');
      timer = setTimeout(handle(()=>updateDiagramSearch(view,input,matches)),300);
    },
    get pending() { return timer !== null; },
  };
  diagramSearches.set(input,search);
  input.addEventListener('input',search.schedule);
  toolbar.id ||= `diagram-search-${view.container.parentElement.id}`;
  searchToggle.setAttribute('aria-controls',toolbar.id);
  searchToggle.addEventListener('click',()=>setDiagramSearchVisible(input,toolbar.hidden));
  toolbar.querySelector('.diagram-search-close').addEventListener('click',()=>setDiagramSearchVisible(input,false));
  const toggles = [
    { selector: '.associated-attributes-toggle', key: 'select-reader:show-associated-attributes', property: 'showAssociatedAttributes' },
    { selector: '.operations-toggle', key: 'select-reader:show-operations', property: 'showOperations' },
  ].map(({ selector, key, property }) => {
    const toggle = pane.querySelector(selector);
    return { toggle, checkbox: toggle.querySelector('input'), key, property };
  });
  view.container.addEventListener('diagramrender', () => {
    search.cancel();
    search.query = null;
    for (const { toggle, checkbox, key, property } of toggles) {
      toggle.hidden = view.data?.uml?.kind !== 'class';
      if (!toggle.hidden) {
        checkbox.checked = localStorage.getItem(key) !== 'false';
        view[property] = checkbox.checked;
      }
    }
  });
  view.container.addEventListener('sequenceresize', () => {
    const controller = paneControllers.get(pane);
    const tab = controller.tabs.get(controller.activeId);
    if (tab) tab.stepWidth = view.sequence.descriptionWidth;
    if (input.value) updateDiagramSearch(view,input,matches);
  });
  for (const { checkbox, key } of toggles)
    checkbox.addEventListener('change', () => {
      if (view.data?.uml?.kind !== 'class') return;
      localStorage.setItem(key,String(checkbox.checked));
      view.render(view.data);
      updateDiagramSearch(view,input,matches);
      if (kind === 'diagrams' && $('search').value.trim()) handle(runSearch)();
    });
  const move = direction => {
    const result = view.nextMatch(direction);
    if (result) matches.textContent = `${result.index} / ${result.total}`;
  };
  for (const button of input.closest('.diagram-toolbar').querySelectorAll('[data-search-direction]'))
    button.addEventListener('click', () => move(Number(button.dataset.searchDirection)));
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setDiagramSearchVisible(input,false);
      searchToggle.focus();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (search.pending) {
      handle(()=>updateDiagramSearch(view,input,matches))();
      return;
    }
    move(event.shiftKey ? -1 : 1);
  });
}
function setupDiagramHelp() {
  const help = $('diagram-help');
  const hint = help.querySelector('.diagram-help-text');
  let hintDismissed = false;
  let hideTimer;
  const hideHint = () => {
    clearTimeout(hideTimer);
    if (hint.matches(':popover-open')) hint.hidePopover();
  };
  const scheduleHide = () => {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!help.matches(':hover, :focus-visible') && !hint.matches(':hover')) hideHint();
    }, 200);
  };
  const showHint = () => {
    clearTimeout(hideTimer);
    if (hintDismissed) return;
    if (!hint.matches(':popover-open')) hint.showPopover();
    const anchor = help.getBoundingClientRect(), box = hint.getBoundingClientRect();
    hint.style.left = `${Math.max(8,Math.min(innerWidth-box.width-8,anchor.right-box.width))}px`;
    hint.style.top = `${Math.max(8,anchor.bottom+box.height+8<=innerHeight ? anchor.bottom+4 : anchor.top-box.height-4)}px`;
  };
  help.addEventListener('pointerenter',showHint);
  hint.addEventListener('pointerenter',showHint);
  hint.addEventListener('pointerleave',scheduleHide);
  help.addEventListener('focus',showHint);
  help.addEventListener('pointerleave',()=>{
    hintDismissed = false;
    scheduleHide();
  });
  help.addEventListener('blur',()=>{
    hintDismissed = false;
    scheduleHide();
  });
  document.addEventListener('keydown',event=>{
    if (event.key === 'Escape' && hint.matches(':popover-open')) {
      hintDismissed = true;
      hideHint();
    }
  },true);
  document.addEventListener('scroll',hideHint,true);
  window.addEventListener('resize',hideHint);
  help.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      hideHint();
      event.stopPropagation();
    }
  });
}
setupDiagramHelp();
setupDiagramSearch(diagram,$('diagram-search'),$('diagram-matches'));
document.addEventListener('keydown', event => {
  if (event.key === 'Tab' && event.ctrlKey) {
    if (event.altKey || event.metaKey || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    const panes = [...paneControllers.keys()].filter(root => root.querySelector('.window-tabs').getClientRects().length);
    const pane = panes.find(root => root.contains(document.activeElement)) ??
      panes.find(root => root.matches(':hover')) ?? panes[0];
    const tabs = [...(pane?.querySelectorAll('.window-tabs [role=tab]') ?? [])];
    if (!tabs.length) return;
    event.preventDefault();
    closeContextMenu(false);
    const current = tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true');
    const next = event.shiftKey ? (Math.max(0,current)+tabs.length-1)%tabs.length : (current+1)%tabs.length;
    tabs[next].click();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.defaultPrevented &&
      event.key.toLowerCase() === 'f' && !document.querySelector('dialog[open]')) {
    const panes = [...document.querySelectorAll('.window-pane')]
      .filter(pane=>pane.querySelector('[data-command=search]').getClientRects().length);
    const pane = panes.find(pane=>pane.matches(':hover')) ??
      panes.find(pane=>pane.contains(document.activeElement)) ?? panes[0];
    if (pane) {
      closeContextMenu(false);
      event.preventDefault();
      if (event.repeat) return;
      const input = pane.querySelector('.diagram-toolbar input[type=search]');
      setDiagramSearchVisible(input,input.closest('.diagram-toolbar').hidden);
      return;
    }
  }
  if (event.ctrlKey && !event.altKey && !event.metaKey && !event.defaultPrevented &&
      ((!$('detail').hidden && !$('diagram-panel').hidden) || document.activeElement?.closest('.extra-pane')) && !document.querySelector('dialog[open]')) {
    const pane = extraPanes.find(p=>p.root.contains(document.activeElement));
    if ((pane?.view ?? diagram).handleZoomKey(event)) return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    closeContextMenu(false);
    collapseCatalog(false);
    event.preventDefault();
    $('search').focus();
    $('search').select();
  }
});
poll();
async function refreshReleaseNotice(force = false) {
  const {available, current} = await api('/api/update',force ? {} : undefined);
  if (current) {
    $('app-version').textContent = `v${current}`;
    $('app-version').setAttribute('aria-label',`View changelog for version ${current}`);
  }
  if (available) {
    $('release-version').textContent = available;
    const releases = 'https://github.com/DITEC-dobnak/SelectReader/releases';
    $('release-download').href = `${releases}/download/v${available}/SelectReader-Setup-${available}-win-x64.exe`;
    $('release-download').dataset.releaseUrl = `${releases}/tag/v${available}`;
  }
  $('release-notice').hidden = !available;
  return available;
}
$('release-download').addEventListener('click', handle(async event => {
  if (desktopPage) {
    event.preventDefault();
    await api('/api/update/download',{version:$('release-version').textContent});
    return;
  }
  window.open($('release-download').dataset.releaseUrl, '_blank', 'noopener,noreferrer');
}));
$('check-updates').addEventListener('click',handle(async () => {
  const button = $('check-updates');
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = 'Checking for updates...';
  try {
    if (!await refreshReleaseNotice(true)) {
      button.hidden = true;
      $('update-status').hidden = false;
      setTimeout(() => {
        $('update-status').hidden = true;
        button.hidden = false;
      },15_000);
    }
  } finally {
    button.disabled = false;
    button.textContent = 'Check for updates';
  }
}));
async function pollReleases() {
  try {
    await refreshReleaseNotice();
  } catch (error) {
    console.warn('Could not check for a new version.', error);
  } finally {
    setTimeout(pollReleases, 60 * 60 * 1000);
  }
}
pollReleases();
