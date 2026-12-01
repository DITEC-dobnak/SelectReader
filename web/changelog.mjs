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
      if (/^\s+\S/.test(line) && release.changes.length)
        release.changes[release.changes.length-1] += ` ${line.trim()}`;
      else release.changes.push(line.replace(/^-\s+/,'').trim());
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
      item.textContent = change;
      list.append(item);
    }
    section.append(heading,list);
    return section;
  }));
}
