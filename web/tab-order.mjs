export function orderedTabs(tabs) {
  return [...tabs].sort((a,b)=>Number(!!b[1].pinned)-Number(!!a[1].pinned));
}

export function tabDropOrder(tabs, id, gap) {
  const entries = orderedTabs(tabs);
  const from = entries.findIndex(([key])=>key===id);
  if (from<0) throw new Error('The dragged tab is no longer open.');
  if (!Number.isInteger(gap) || gap<0 || gap>entries.length) throw new Error('Invalid tab drop position.');
  const [entry] = entries.splice(from,1);
  const pinned = entries.filter(([_id,tab])=>tab.pinned).length;
  const requested = gap-(from<gap?1:0);
  const position = entry[1].pinned ? Math.min(requested,pinned) : Math.max(requested,pinned);
  entries.splice(position,0,entry);
  return entries;
}
