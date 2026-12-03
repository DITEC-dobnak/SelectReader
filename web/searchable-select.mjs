export function searchableSelect(select) {
  const document = select.ownerDocument;
  const wrapper = document.createElement('span');
  wrapper.className = 'searchable-select';
  const input = document.createElement('input');
  input.id = `${select.id}-search`;
  input.type = 'text';
  input.autocomplete = 'off';
  input.required = select.required;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  const list = document.createElement('span');
  list.id = `${select.id}-options`;
  list.className = 'select-options';
  list.popover = 'manual';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', select.labels[0]?.textContent.trim() ?? '');
  input.setAttribute('aria-controls', list.id);
  select.before(wrapper);
  wrapper.append(input, list, select);
  select.hidden = true;
  select.required = false;
  let matches = [], active = -1;

  function position() {
    if (list.hidden) return;
    const rect = input.getBoundingClientRect();
    const above = Math.max(0, rect.top - 4);
    const below = Math.max(0, document.documentElement.clientHeight - rect.bottom - 4);
    const maxHeight = 300;
    const up = below < Math.min(maxHeight, list.scrollHeight + 2) && above > below;
    Object.assign(list.style, {
      left: `${rect.left}px`, width: `${rect.width}px`,
      top: up ? 'auto' : `${rect.bottom}px`,
      bottom: up ? `${document.documentElement.clientHeight - rect.top}px` : 'auto',
      maxHeight: `${Math.min(maxHeight, up ? above : below)}px`,
    });
  }

  function close() {
    list.hidePopover();
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function highlight(index) {
    active = index;
    [...list.children].forEach((option, i) => option.setAttribute('aria-selected', String(i === active)));
    if (active < 0) input.removeAttribute('aria-activedescendant');
    else {
      input.setAttribute('aria-activedescendant', list.children[active].id);
      list.children[active].scrollIntoView({block: 'nearest'});
    }
  }

  function choose(index) {
    const option = matches[index];
    if (!option) return;
    select.value = option.value;
    input.value = option.text;
    input.setCustomValidity('');
    close();
    select.dispatchEvent(new Event('change', {bubbles: true}));
  }

  function open() {
    if (input.disabled) return;
    const query = select.value ? '' : input.value.trim().toLocaleLowerCase('sk');
    matches = [...select.options].filter(option =>
      option.value && !option.disabled && option.text.toLocaleLowerCase('sk').includes(query));
    list.replaceChildren(...matches.map((option, index) => {
      const item = document.createElement('span');
      item.id = `${list.id}-${index}`;
      item.setAttribute('role', 'option');
      item.textContent = option.text;
      item.addEventListener('pointerdown', event => event.preventDefault());
      item.addEventListener('click', event => {
        event.preventDefault();
        choose(index);
      });
      return item;
    }));
    if (!matches.length) {
      const empty = document.createElement('span');
      empty.className = 'select-empty';
      empty.setAttribute('role', 'status');
      empty.textContent = 'No results';
      list.append(empty);
    }
    list.hidden = false;
    list.showPopover();
    position();
    input.setAttribute('aria-expanded', 'true');
    highlight(matches.length ? Math.max(0, matches.findIndex(option => option.value === select.value)) : -1);
  }

  input.addEventListener('focus', () => { input.select(); open(); });
  input.addEventListener('click', open);
  input.addEventListener('blur', close);
  input.addEventListener('input', () => {
    const previous = select.value;
    select.value = '';
    input.setCustomValidity(input.value ? 'Select an item from the list.' : '');
    if (previous) select.dispatchEvent(new Event('change', {bubbles: true}));
    open();
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) open();
      else if (matches.length) highlight((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    } else if (event.key === 'Enter' && !list.hidden) {
      event.preventDefault();
      choose(active);
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  select.closest('dialog')?.addEventListener('close', close);
  select.closest('dialog')?.addEventListener('scroll', position);
  document.defaultView.addEventListener('resize', position);

  function refresh() {
    input.disabled = select.disabled;
    input.placeholder = select.options[0]?.text ?? '';
    input.value = select.value ? select.selectedOptions[0].text : '';
    input.setCustomValidity('');
    close();
  }
  refresh();
  return {refresh};
}
