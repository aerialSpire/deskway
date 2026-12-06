import { h } from '../dom.js';
import { t } from '../i18n.js';
import { decodeName, displayName, pathPrefix } from './file-listing.js';

const delay = 200;
const limit = 8;
const sort = { by: 'name', direction: 'asc' };

async function matchingFolders(manager, { parent, prefix }, windows, signal) {
  const options = { signal };
  const { dir } = await manager.request('resolve_dir', { text: parent }, 'directory', options);
  const fold = (name) => windows ? name.toLowerCase() : name;
  const query = fold(prefix);
  const folders = [];
  let cursor;
  do {
    const listing = await manager.request('list', {
      path: dir.path, cursor, sort, hidden: false, folders_only: true,
    }, 'listing', options);
    for (const { entry } of listing.rows) {
      if (entry.kind !== 'folder') continue;
      const { value } = decodeName(entry.name);
      if (value === undefined || !fold(value).startsWith(query)) continue;
      folders.push({ value: parent + value, label: displayName(entry.name) });
      if (folders.length === limit) return folders;
    }
    cursor = listing.cursor;
  } while (cursor);
  return folders;
}

export function pathSuggestions(input, manager, os) {
  const list = h('div', { class: 'menu path-suggestions', role: 'listbox', id: 'file-path-suggestions',
    'aria-label': t('files.pathSuggestions'), hidden: true });
  input.setAttribute('role', 'combobox');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');

  let timer;
  let request;
  let folders = [];
  let active = -1;

  function clear() {
    clearTimeout(timer);
    request?.abort();
    request = null;
    folders = [];
    active = -1;
    list.replaceChildren();
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function select(index) {
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = index;
    const option = list.children[active];
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }

  function complete(index) {
    input.value = folders[index].value;
    clear();
    input.focus({ preventScroll: true });
  }

  input.addEventListener('input', () => {
    clear();
    const path = pathPrefix(input.value, os);
    if (!path) return;
    const controller = request = new AbortController();
    timer = setTimeout(async () => {
      const { signal } = controller;
      try {
        const matches = await matchingFolders(manager, path, os === 'windows', signal);
        if (signal.aborted || !input.isConnected || !matches.length) return;
        folders = matches;
        list.replaceChildren(...folders.map(({ label }, index) => h('button', {
          type: 'button', class: 'menu-item', role: 'option', id: list.id + '-' + index, tabindex: -1,
          'aria-selected': 'false', onpointerdown: (event) => event.preventDefault(),
          onclick: () => complete(index),
        }, h('bdi', {}, label))));
        list.hidden = false;
        input.setAttribute('aria-expanded', 'true');
      } catch { /* Keep the input usable for a path whose parent is unavailable. */ }
    }, delay);
  });

  input.addEventListener('keydown', (event) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const { key } = event;
    if (key === 'Escape' && request) clear();
    else if (folders.length && (key === 'ArrowDown' || key === 'ArrowUp')) {
      select(active < 0 ? (key === 'ArrowDown' ? 0 : folders.length - 1)
        : (active + (key === 'ArrowDown' ? 1 : -1) + folders.length) % folders.length);
    } else if (folders.length && (key === 'Enter' || (key === 'Tab' && !event.shiftKey))) {
      complete(Math.max(0, active));
    } else return;
    event.preventDefault();
  });

  return {
    list, clear,
    observe(overlay) {
      const observer = new MutationObserver(() => {
        if (overlay.isConnected) return;
        observer.disconnect();
        clear();
      });
      observer.observe(overlay.parentElement, { childList: true });
    },
  };
}
