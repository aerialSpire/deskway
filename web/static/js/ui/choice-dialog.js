import { h, svg } from '../dom.js';
import { showDialog } from './confirmation.js';
import { listRow } from './controls.js';
import { keyedViews, setText, syncChildren } from './dom-update.js';
import { closeDropdown } from './menu.js';

export function choiceDialog(root, { id, cancelLabel, signal }) {
  const title = h('h2', { id: id + '-title' });
  const detail = h('p', { id: id + '-detail' });
  const list = h('div', { class: 'list plain thin-scrollbar' });
  const cancel = h('button', { type: 'button', class: 'btn compact', 'data-keyboard-focus': true,
    onclick: () => surface.close() }, cancelLabel);
  const surface = h('dialog', { id, class: 'dialog choice-dialog', 'aria-labelledby': title.id },
    h('header', {}, title, detail), list, h('footer', { class: 'dialog-actions' }, cancel));
  root.append(surface);
  let readRows, resolve, answer;
  const views = keyedViews((id) => {
    const name = h('span', { class: 'name' });
    const sub = h('span');
    const tag = h('span', { class: 'tag' });
    const glyph = h('span');
    let artwork;
    const el = listRow({ name, sub, icon: glyph, end: tag, dense: true,
      attrs: { 'data-keyboard-focus': true },
      onclick: () => { answer = id; surface.close(); } });
    return { el, update(row) {
      setText(name, row.name);
      name.title = row.name;
      setText(sub, row.sub);
      setText(tag, row.tag);
      el.querySelector('.list-sub').hidden = !row.sub;
      el.querySelector('.list-end').hidden = !row.tag;
      el.querySelector('.list-icon').hidden = !row.icon;
      if (artwork !== row.icon) {
        artwork = row.icon;
        glyph.replaceChildren(...(artwork ? [svg(artwork)] : []));
      }
    } };
  });

  function refresh() {
    if (!readRows) return;
    const rows = readRows();
    const focused = list.contains(document.activeElement);
    const nodes = views(rows.map(({ id }) => id));
    syncChildren(list, rows.map((row) => {
      const view = nodes.get(row.id);
      view.update(row);
      return view.el;
    }));
    if (surface.open && focused && !list.contains(document.activeElement)) {
      (list.firstElementChild ?? cancel).focus();
    }
    return nodes;
  }

  surface.addEventListener('close', () => {
    resolve?.(answer);
    readRows = resolve = answer = undefined;
    views([]);
    list.replaceChildren();
  });
  signal.addEventListener('abort', () => surface.close(), { once: true });
  surface.addEventListener('keydown', (event) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
        (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    const rows = [...list.children];
    const at = rows.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? rows[at + 1] ?? rows[0] : rows[at - 1] ?? rows.at(-1);
    event.preventDefault();
    next?.focus();
  });

  return { refresh, get open() { return !!readRows; }, choose({ heading, line, rows, suggested }) {
    if (readRows || signal.aborted) return Promise.resolve(undefined);
    title.textContent = heading;
    detail.textContent = line ?? '';
    detail.hidden = !line;
    if (line) surface.setAttribute('aria-describedby', detail.id);
    else surface.removeAttribute('aria-describedby');
    readRows = rows;
    const nodes = refresh();
    closeDropdown();
    showDialog(surface);
    (nodes.get(suggested)?.el ?? list.firstElementChild ?? cancel).focus();
    return new Promise((done) => { resolve = done; });
  } };
}
