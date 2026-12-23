// The elements of a window as its app describes them: a tree, and what the chosen one is and takes. The chosen element
// is outlined on the device's picture where that shows (session/workspace-link.js, pointOut). A phone has one window.
import { h, svg } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { isHandheld } from '../../models/device-kind.js';
import { elementActions, elementPlace, findElement, treeRows } from '../../models/ui-elements.js';
import { emptyState, ICONS } from '../../ui/controls.js';
import { dropdown } from '../../ui/menu.js';
import { setText } from '../../ui/dom-update.js';
import { toolButton } from '../../ui/tool-button.js';
import { busy } from '../../ui/waiting.js';
import { textDialog } from '../device/text-dialog.js';

const MAX_NODES = 1000;
let trees = 0;

export function elementsContent({ device, can, ask, act, point, reload }) {
  let windows = [], chosen, tree, selected, picked = false, folded = new Set(), rows = [];
  const id = `elements-${++trees}`;
  const oneWindow = isHandheld(device());
  const windowName = h('span', { class: 'element-window tip-text' });
  const windowButton = oneWindow ? null : h('button', { class: 'btn compact picker', type: 'button' }, windowName, svg(ICONS.chevron));
  const nameOf = ({ title, app }) => title || app || t('terminal.desktop');
  const picker = oneWindow ? null : dropdown(id, windowButton, (item) => windows.map((one) => item(nameOf(one), () => {
    chosen = one.id;
    void busy(windowButton, reload);
  }, { key: one.id, checked: one.id === chosen, hint: one.title ? one.app : undefined })), { keyboard: true, align: 'start', className: 'menu-scroll' });
  const refresh = toolButton({ icon: ICONS.refresh, label: 'files.refresh', onclick: () => busy(refresh, reload) });
  const list = h('div', { class: 'element-tree', role: 'tree', tabindex: '0', 'data-keyboard-focus': true });
  const none = emptyState('');
  const cut = h('p', { class: 'note', 'data-i18n': 'inspect.truncated' }, t('inspect.truncated'));
  const detail = h('div', { class: 'element-detail' });
  const el = h('div', { class: 'device-tool-content' }, h('div', { class: 'device-tool-bar' }, oneWindow ? windowName : picker.el, refresh), h('div', { class: 'device-tool-scroll' }, list, cut, none), detail);

  const node = () => tree && selected && findElement(tree, selected);
  // The window itself stands selected at first, without an outline: only what the person picked is outlined.
  const outline = () => { const at = picked && node(); point(at ? elementPlace(at, device()?.displays) : null); };

  function choose(next) {
    selected = next;
    picked = true;
    draw();
    outline();
    list.children[rows.findIndex((row) => row.node.id === selected)]?.scrollIntoView({ block: 'nearest' });
  }
  function fold({ node: { id: key }, branch }, on) {
    if (!branch) return;
    folded[on ? 'add' : 'delete'](key);
    draw();
  }

  list.addEventListener('click', ({ target }) => {
    const row = rows[[...list.children].indexOf(target.closest('.element-row'))];
    if (!row) return;
    if (target.closest('.element-fold')) fold(row, !row.folded);
    else choose(row.node.id);
  });
  list.addEventListener('keydown', (event) => {
    const at = rows.findIndex((row) => row.node.id === selected), row = rows[at];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') choose((rows[at + (event.key === 'ArrowDown' ? 1 : -1)] ?? row ?? rows[0])?.node.id);
    else if (row && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) fold(row, event.key === 'ArrowLeft');
    else return;
    event.preventDefault();
  });

  const say = (action, at) => {
    const op = { op: 'ui_act', window: chosen, element: at.id, action };
    const send = async (fields) => { if (await act({ ...op, ...fields }) !== undefined) await reload(); };
    if (action !== 'set_value') return send();
    return textDialog({ title: t('inspect.act.set_value'), label: at.name || at.role, value: at.value ?? '', action: t('common.confirm'), run: (value) => send({ value }) });
  };

  function drawDetail() {
    const at = node();
    detail.hidden = !at;
    if (!at) return;
    const facts = [['inspect.role', at.role], ['common.name', at.name], ['inspect.value', at.value],
      ['inspect.position', `${at.x}, ${at.y}`], ['files.sort.size', `${at.w} × ${at.h}`]];
    const actions = can('ui_act') ? elementActions(at, oneWindow) : [];
    detail.replaceChildren(
      h('dl', {}, facts.flatMap(([label, value]) => [h('dt', {}, t(label)), h('dd', { class: 'tip-text' }, value ?? '')])),
      h('div', { class: 'element-actions' }, actions.map((action) => h('button', { class: 'btn compact', type: 'button', 'data-act': action,
        onclick: ({ currentTarget }) => busy(currentTarget, () => say(action, at)) }, t(`inspect.act.${action}`)))));
  }

  function draw() {
    rows = tree ? treeRows(tree, folded) : [];
    list.replaceChildren(...rows.map(({ node: item, depth, branch, folded: closed }, i) => h('div', { class: 'element-row', role: 'treeitem', id: `${id}-${i}`,
      style: `--depth: ${depth}`, 'aria-level': depth + 1, 'aria-selected': String(item.id === selected), 'aria-expanded': branch ? String(!closed) : null },
      h('span', { class: 'element-fold', 'aria-hidden': 'true' }, branch ? svg(ICONS.chevron) : null),
      h('bdi', { class: 'element-name' }, item.name || item.value || item.role),
      item.name || item.value ? h('small', { class: 'element-role' }, item.role) : null)));
    const active = rows.findIndex((row) => row.node.id === selected);
    if (active < 0) list.removeAttribute('aria-activedescendant');
    else list.setAttribute('aria-activedescendant', `${id}-${active}`);
    list.ariaLabel = t('inspect.elements');
    list.hidden = !rows.length;
    none.hidden = !list.hidden;
    none.lastElementChild.textContent = t('inspect.noElements');
    const current = windows.find((one) => one.id === chosen);
    setText(windowName, current ? nameOf(current) : '');
    if (windowButton) windowButton.disabled = windows.length < 2;
    drawDetail();
  }

  return {
    el,
    async fetch() {
      const open = await ask({ op: 'windows' });
      const window = open.find((one) => one.id === chosen) ?? open.find((one) => one.focused) ?? open[0];
      return { open, window: window?.id, answer: window && await ask({ op: 'ui_tree', window: window.id, max_nodes: MAX_NODES }) };
    },
    draw({ open, window, answer }) {
      if (window !== chosen) folded = new Set();
      windows = open;
      chosen = window;
      tree = answer?.root;
      cut.hidden = !answer?.truncated;
      if (!node()) [selected, picked] = [tree?.id, false];
      draw();
      outline();
    },
    // The outline goes with the view.
    shown(on) { if (on) outline(); else { picker?.close(); point(null); } },
    relabel: draw,
  };
}
