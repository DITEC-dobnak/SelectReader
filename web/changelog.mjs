export function parseChangelog(markdown) {
  if (typeof markdown!=='string') throw new Error('Invalid changelog content.');
  const releases = [];
  let release;
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading) {
      if (!heading[1].trim()) throw new Error('Changelog version headings must not be empty.');
      release = {heading:heading[1].trim(),changes:[]};
      releases.push(release);
    } else if (release && line.trim()) {
      const changes = release.changes;
      const last = changes.at(-1);
      if (/^\s+-\s+/.test(line) && changes.length) {
        if (typeof last === 'string') changes[changes.length-1] = {text:last, details:[]};
        changes.at(-1).details.push(line.trim().replace(/^-\s+/,''));
      } else if (/^\s+\S/.test(line) && changes.length) {
        const items = last.details ?? changes;
        items[items.length-1] += ` ${line.trim()}`;
      } else changes.push(line.replace(/^-\s+/,'').trim());
    }
  }
  if (!releases.length) throw new Error('The changelog contains no version sections.');
  return releases;
}

export function renderChangelog(container, markdown) {
  const releases = parseChangelog(markdown);
  container.replaceChildren(...releases.map(release=>{
    const section = document.createElement('section'), heading = document.createElement('h3');
    heading.textContent = release.heading;
    const list = document.createElement('ul');
    for (const change of release.changes) {
      const item = document.createElement('li');
      item.textContent = change.text ?? change;
      if (change.details) {
        const details = document.createElement('ul');
        for (const text of change.details) {
          const detail = document.createElement('li');
          detail.textContent = text;
          details.append(detail);
        }
        item.append(details);
      }
      list.append(item);
    }
    section.append(heading,list);
    return section;
  }));
}
