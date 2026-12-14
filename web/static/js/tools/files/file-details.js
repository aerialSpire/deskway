import { h } from '../../core/dom.js';
import { dateTimeText, fmtSize, t } from '../../core/i18n.js';
import { store } from '../../core/env.js';
import { displayName, pathText, permissions, safeText } from '../../models/file-listing.js';
import { fileType } from '../../models/file-types.js';
import { entryIcon, ICONS } from '../../ui/controls.js';
import { onEscape } from '../../ui/menu.js';
import { toolButton } from '../../ui/tool-button.js';

const key = 'deskway.files.details';

// The inspector uses the live listing. Only an explicit Preview opens remote content.
export function fileDetails(view) {
  const body = h('div', { class: 'files-properties' });
  const close = toolButton({ icon: ICONS.close, label: 'common.close', onclick: () => change(false) });
  const el = h('aside', { class: 'files-details', hidden: true },
    h('div', { class: 'files-details-head' }, h('strong', { 'data-i18n': 'files.details' }, t('files.details')), close), body);
  const button = toolButton({ icon: ICONS.info, label: 'files.details', onclick: () => change(el.hidden) });
  let offEscape;
  let wide = false, overlay = false, enabled = store.get(key) !== '0';
  function change(show) {
    if (wide) {
      enabled = show;
      store.set(key, show ? '1' : '0');
    } else overlay = show;
    sync();
    if (!show) button.focus({ preventScroll: true });
    else if (!wide) close.focus({ preventScroll: true });
  }
  function sync() {
    const show = wide ? enabled : overlay;
    button.setAttribute('aria-expanded', String(show));
    el.toggleAttribute('data-overlay', !wide);
    view.list.inert = show && !wide;
    if (overlay && !offEscape) offEscape = onEscape(el, () => change(false));
    if (!overlay && offEscape) { offEscape(); offEscape = undefined; }
    if (show === !el.hidden) return;
    el.hidden = !show;
    if (show) render();
  }
  function layout(width, height) {
    const next = width >= 1240 && height >= 460 && !view.el.closest('.workspace-layer');
    if (next !== wide) overlay = false;
    wide = next;
    sync();
  }
  function render() {
    if (el.hidden) return;
    const rows = view.selectedRows();
    const row = rows.length === 1 ? rows[0] : null;
    const entry = row?.entry;
    const path = row?.ref.dir.path ?? view.path ?? [];
    const name = entry ? displayName(entry.name) : rows.length ? t('files.items', { n: rows.length }) : view.device.name;
    const fields = h('dl');
    const field = (key, value) => fields.append(h('dt', {}, t(key)), h('dd', {}, h('bdi', {}, value)));
    if (rows.length < 2 || !view.query) field('files.path', pathText(path, view.device.os));
    if (entry) {
      field('files.column.type', fileType(entry));
      if (entry.kind === 'file') field('files.sort.size', fmtSize(entry.size));
      if (entry.modified !== undefined) field('files.sort.modified', dateTimeText(entry.modified * 1000));
      if (entry.created !== undefined) field('files.column.created', dateTimeText(entry.created * 1000));
      if (entry.mode !== undefined) field('files.column.permissions', permissions(entry));
      if (entry.owner !== undefined) field('files.column.owner', safeText(entry.owner));
      if (entry.attributes?.length) field('files.column.attributes', entry.attributes.map(a => t('files.attribute.' + a)).join(' · '));
    }
    const actions = h('div', { class: 'files-detail-actions' });
    const add = (label, run) => actions.append(h('button', { class: 'btn compact', type: 'button', onclick() {
      if (overlay) change(false);
      run(overlay ? null : this);
    } }, t(label)));
    if (!rows.length && view.dir && view.ready) {
      add('files.copyPath', button => view.commands.copyPath(view.dir, null, button));
      if (view.terminals) add('files.terminalHere', () => view.withPath(view.dir, null, view.terminals.openIn));
    }
    if (row?.preview && view.workspace) add('files.preview', () => view.openFile(row, { action: 'preview' }));
    if (row && view.editable(row)) add('files.edit', () => view.editor.open(row));
    if (row?.ref) add('files.copyPath', button => view.commands.copyPath(row.ref.dir, entry.name, button));
    if (row && entry.kind === 'folder' && view.terminals) add('files.terminalHere', () => view.withPath(row.ref.dir, entry.name, view.terminals.openIn));
    if (rows.length && view.commands.downloadable(rows)) add('files.download', () => view.actions.download(rows));
    body.replaceChildren(entryIcon(entry?.kind ?? 'folder', name), h('h3', {}, h('bdi', {}, name)), fields, actions);
    if (rows.length > 1) {
      const total = rows.reduce((size, r) => size + (r.entry.kind === 'file' ? r.entry.size : 0), 0);
      body.append(h('p', {}, t('files.selected', { n: rows.length, size: fmtSize(total) })));
      if (rows.some(r => r.entry.kind === 'folder')) body.append(h('small', {}, t('files.folderSizesExcluded')));
      for (const r of rows.slice(0, 12)) body.append(h('div', {}, h('bdi', {}, displayName(r.entry.name))));
    }
  }
  return { el, button, render, layout, dismiss() { overlay = false; sync(); } };
}
