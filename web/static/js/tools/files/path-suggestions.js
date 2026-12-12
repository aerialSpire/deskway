import { h } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { decodeName, displayName, pathPrefix } from '../../models/file-listing.js';
import { imeTakes } from '../../ui/input/keyboard.js';

const delay = 200;
const limit = 8;
const pageLimit = 5;
const sort = { by: 'name', direction: 'asc' };
const options = { waitForReply: true };
const lookups = new WeakMap();

async function queueLookup(manager, lookup) {
  const pending = lookups.get(manager);
  if (pending) {
    pending.latest = lookup;
    return;
  }
  const queue = { latest: lookup };
  lookups.set(manager, queue);
  try {
    while (queue.latest) {
      const next = queue.latest;
      queue.latest = null;
      await next();
    }
  } finally {
    lookups.delete(manager);
  }
}

async function matchingFolders(manager, { parent, prefix }, windows, current) {
  const { dir } = await manager.request('resolve_dir', { text: parent }, 'directory', options);
  const fold = (name) => windows ? name.toLowerCase() : name;
  const query = fold(prefix);
  const folders = [];
  let cursor;
  for (let page = 0; page < pageLimit; page++) {
    if (!current()) return [];
    const listing = await manager.request('list', {
      path: dir.path, cursor, sort, hidden: prefix.startsWith('.'), folders_only: true,
    }, 'listing', options);
    if (!current()) return [];
    for (const { entry } of listing.rows) {
      if (entry.kind !== 'folder') continue;
      const { value } = decodeName(entry.name);
      if (value === undefined || !fold(value).startsWith(query)) continue;
      folders.push({ value: parent + value, label: displayName(entry.name) });
      if (folders.length === limit) return folders;
    }
    cursor = listing.cursor;
    if (!cursor) break;
  }
  return folders;
}

export function pathSuggestions(input, getManager, os) {
  const list = h('div', { class: 'menu path-suggestions', role: 'listbox', id: 'file-path-suggestions',
    'aria-label': t('files.pathSuggestions'), hidden: true });
  input.setAttribute('role', 'combobox');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');

  let composing = false;
  let timer;
  let request;
  let folders = [];
  let active = -1;

  function clear() {
    clearTimeout(timer);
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

  function suggest() {
    clear();
    const path = pathPrefix(input.value, os);
    if (!path) return;
    request = path;
    timer = setTimeout(() => {
      const manager = getManager();
      if (!manager?.ready) return;
      const current = () => request === path && input.isConnected && getManager() === manager && manager.ready;
      queueLookup(manager, async () => {
        if (!current()) return;
        try {
          const matches = await matchingFolders(manager, path, os === 'windows', current);
          if (!current() || !matches.length) return;
          folders = matches;
          list.replaceChildren(...folders.map(({ label }, index) => h('button', {
            type: 'button', class: 'menu-item', role: 'option', id: list.id + '-' + index, tabindex: -1,
            'aria-selected': 'false', onpointerdown: (event) => event.preventDefault(),
            onclick: () => complete(index),
          }, h('bdi', {}, label))));
          list.hidden = false;
          input.setAttribute('aria-expanded', 'true');
        } catch { /* Keep the input usable for a path whose parent is unavailable. */ }
      });
    }, delay);
  }

  input.addEventListener('compositionstart', () => {
    composing = true;
    clear();
  });
  input.addEventListener('compositionend', () => {
    composing = false;
    suggest();
  });
  input.addEventListener('input', (event) => {
    if (!composing && !event.isComposing) suggest();
  });

  input.addEventListener('keydown', (event) => {
    if (composing || imeTakes(event) || event.altKey || event.ctrlKey || event.metaKey) return;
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

  return { list, clear };
}
