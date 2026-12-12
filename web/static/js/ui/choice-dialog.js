import { h, svg } from '../core/dom.js';
import { dialogClose, showDialog } from './confirmation.js';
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
  dialogClose(surface, () => surface.close());
  root.append(surface);
  let readRows, resolve, answer;
  const views = keyedViews((id) => {
    const name = h('span', { class: 'name' });
    const sub = h('span');
    let artwork;
    const el = listRow({ name, sub, icon: h('span'), end: null, dense: true,
      attrs: { 'data-keyboard-focus': true },
      onclick: () => { answer = id; surface.close(); } });
    const glyph = el.querySelector('.list-icon');
    return { el, update(row) {
      setText(name, row.name);
      name.title = row.name;
      setText(sub, row.sub);
      el.querySelector('.list-sub').hidden = !row.sub;
      // An icon (a drawing's markup) or a mark of its own (an element, such as a group's colour).
      const mark = row.leading ?? row.icon;
      glyph.hidden = !mark;
      if (artwork !== mark) {
        artwork = mark;
        glyph.replaceChildren(...(!mark ? [] : typeof mark === 'string' ? [svg(mark)] : [mark]));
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

  // A choice ends with its answer. The dialog's close event comes a moment after it closes: a choice asked again
  // in that moment ends the last one first, and the late event, finding the dialog open again, leaves the new one be.
  function settle() {
    resolve?.(answer);
    readRows = resolve = answer = undefined;
    views([]);
    list.replaceChildren();
  }
  surface.addEventListener('close', () => { if (!surface.open) settle(); });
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

  return { refresh, get open() { return surface.open; }, choose({ heading, line, rows, initialFocus }) {
    if (surface.open || signal.aborted) return Promise.resolve(undefined);
    if (readRows) settle();
    title.textContent = heading;
    detail.textContent = line ?? '';
    detail.hidden = !line;
    if (line) surface.setAttribute('aria-describedby', detail.id);
    else surface.removeAttribute('aria-describedby');
    readRows = rows;
    const nodes = refresh();
    closeDropdown();
    showDialog(surface);
    (nodes.get(initialFocus)?.el ?? list.firstElementChild ?? cancel).focus();
    return new Promise((done) => { resolve = done; });
  } };
}

// One of many: a menu item with too many choices for a menu opens this, in the document's dialogs, and gets the id
// chosen, or undefined. `cancelLabel` names the way out.
let shared;
export function chooseOne({ cancelLabel, ...request }) {
  shared ??= choiceDialog(document.body, { id: 'choose-one', cancelLabel, signal: new AbortController().signal });
  return shared.choose(request);
}
