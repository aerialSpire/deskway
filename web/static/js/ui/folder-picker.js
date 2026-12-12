import { fileErrorText } from '../models/file-error.js';
import { h, svg } from '../core/dom.js';
import { ICONS } from './controls.js';
import { toast } from './toast.js';
import { dialog } from './page-dialogs.js';
import { t } from '../core/i18n.js';
import { dropdown } from './menu.js';
import { crumbs, displayName } from '../models/file-listing.js';
import { waitingCard } from './waiting.js';

// An entry's icon by its kind: a folder in the accent, a link, any other file (the file list too).
export const entryIcon = (kind) => h('span', { class: `files-icon ${kind}`, 'aria-hidden': 'true' },
  svg(ICONS[kind === 'folder' ? 'folder' : kind === 'link' ? 'link' : 'file']));

export function fileButton(label, onclick, primary = false) {
  return h('button', { class: primary ? 'btn primary compact' : 'btn compact', type: 'button', onclick }, label);
}

// The Places menu in both the picker and the folder uses the same request and error wording.
export async function readPlaces(manager, current) {
  try {
    const { items } = await manager.request('places', {}, 'places');
    if (current()) return items;
  } catch (error) {
    if (current()) toast(fileErrorText(error, t('files.error.io')));
  }
}

export function folderPicker(manager, { title, accept, path, space, signal }) {
  if (signal?.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    let dir;
    let generation = 0;
    let cursor;
    let places = [];
    let closed = false;
    const sort = { by: 'name', direction: 'asc' };
    const nav = h('nav', { class: 'files-path', 'aria-label': t('files.targetFolder') });
    const list = h('div', { class: 'list plain folder-list', role: 'list' });
    const status = h('p', { class: 'files-picker-status', role: 'status' });
    const name = h('input', { class: 'input', 'aria-label': t('files.mkdir'), required: true });
    const form = h('form', { class: 'files-picker-new', hidden: true, onsubmit: async (event) => {
      event.preventDefault();
      const selected = dir;
      if (!selected) return;
      try {
        const { dir } = await manager.request('mkdir', { dir: selected, name: name.value }, 'directory');
        if (selected === current()) {
          form.hidden = true;
          await load(dir.path);
        }
      } catch (error) { status.textContent = fileErrorText(error); }
    } }, name, h('button', { class: 'btn compact' }, t('common.save')));
    const current = () => dir;
    const create = fileButton(t('files.mkdir'), () => {
      name.value = '';
      form.hidden = !form.hidden;
      if (!form.hidden) name.focus();
    });
    const choose = fileButton(accept, () => finish(dir), true);
    const more = fileButton(t('files.moreFolders'), () => load(dir?.path, cursor));
    more.hidden = true;
    const placeMenu = dropdown(Symbol(), fileButton(t('files.places'), () => {}), (item) => [
      ...places.map(({ kind, path, volume }) => item(
        kind === 'drive' ? space(volume) || displayName(path[0])
          : t(kind === 'home' ? 'files.home' : 'files.place.' + kind), () => load(path))),
    ], { floating: true });
    const finish = (value) => {
      if (closed) return;
      closed = true;
      generation++;
      signal?.removeEventListener('abort', abort);
      observer.disconnect();
      overlay.remove();
      resolve(value);
    };
    const body = h('div', { class: 'files-picker' }, nav, list, more, status, form,
      h('div', { class: 'files-picker-actions' }, create, choose));
    const overlay = dialog(title, body, [{ label: t('common.cancel'), run: () => finish(null) }]);
    const abort = () => finish(null);
    const observer = new MutationObserver(() => { if (!overlay.isConnected) abort(); });
    observer.observe(overlay.parentElement, { childList: true });
    signal?.addEventListener('abort', abort, { once: true });
    const load = async (path, next) => {
      const token = ++generation;
      if (!next) {
        dir = null;
        list.replaceChildren();
        choose.disabled = create.disabled = true;
        form.hidden = true;
      }
      more.disabled = true;
      status.replaceChildren(waitingCard());
      try {
        const result = await manager.request('list', { path, cursor: next, sort, hidden: false, folders_only: true }, 'listing');
        if (token !== generation) return;
        dir = result.dir;
        cursor = result.cursor;
        nav.replaceChildren(placeMenu.el, ...crumbs(dir?.path || []).flatMap(({ label, path }, i, all) => [
          h('span', { 'aria-hidden': 'true' }, '›'),
          h('button', { class: 'btn text compact', type: 'button', onclick: () => load(path),
            'aria-current': i === all.length - 1 && dir ? 'location' : null }, h('bdi', {}, label)),
        ]));
        for (const { entry } of result.rows) {
          const path = [...(dir?.path || []), entry.name];
          list.append(h('div', { class: 'list-row dense folder-choice', role: 'listitem' },
            entryIcon('folder'),
            h('button', { class: 'btn text files-name', type: 'button', onclick: () => load(path) },
              h('bdi', {}, displayName(entry.name)))));
        }
        status.textContent = [space(result.volume), t('files.pickerConflicts')].filter(Boolean).join(' · ');
        choose.disabled = create.disabled = !dir;
        more.hidden = !cursor;
      } catch (error) {
        if (token !== generation) return;
        if (next && error.why === 'stale') return load(path);
        status.textContent = fileErrorText(error);
      } finally {
        if (token === generation) more.disabled = false;
      }
    };
    void readPlaces(manager, () => !closed).then(items => { places = items ?? []; });
    void load(path);
  });
}
