// The columns of a table: which are shown and how wide, kept in this browser. The header sorts by a press and sets a
// width by its edge; a right click or the caller's own menu chooses the columns. Rows are grids on --columns.
import { h, svg } from '../core/dom.js';
import { store } from '../core/env.js';
import { t } from '../core/i18n.js';
import { ICONS } from './controls.js';
import { dropdown, menuSeparator } from './menu.js';
import { dragDivider } from './split-divider.js';
import { holdToOpen } from './hold-menu.js';

const STEP = 16;

// What was kept, as far as it still fits: the shown ids and their widths.
function restoreColumns(columns, saved) {
  const base = { shown: columns.filter(({ optional }) => !optional).map(({ id }) => id), widths: {} };
  if (!saved || !Array.isArray(saved.shown)) return base;
  const known = new Map(columns.map((column) => [column.id, column]));
  return {
    shown: columns.filter((column) => column.fixed || saved.shown.includes(column.id)).map(({ id }) => id),
    widths: Object.fromEntries(Object.entries(saved.widths ?? {}).filter(([id, width]) => Number.isFinite(width) && known.has(id) && width >= known.get(id).min)),
  };
}

// A growing column shares the room left by the others, by its weight (`grows`: true is 1).
const columnTemplate = (columns, { shown, widths }) => columns.filter(({ id }) => shown.includes(id))
  .map(({ id, width, min, grows }) => grows ? `minmax(${min}px, ${grows === true ? 1 : grows}fr)` : `${widths[id] ?? width}px`).join(' ');

// columns: { id, label(), width, min, grows?, fixed?, optional?, numeric?, sortable? }. `table` carries the template.
export function tableColumns({ key, table, columns, sort, onSort }) {
  let state;
  try { state = restoreColumns(columns, JSON.parse(store.get(key))); } catch { state = restoreColumns(columns); }
  const head = h('div', { class: 'table-head', role: 'row' });
  const set = (next) => { state = next; store.set(key, JSON.stringify(state)); draw(); };
  const toggle = (id) => set({ ...state, shown: columns.filter((column) =>
    (column.id === id) !== state.shown.includes(column.id)).map((column) => column.id) });
  const choices = (item) => [
    ...columns.filter(({ fixed }) => !fixed).map(({ id, label }) => item(label(), () => toggle(id), { pressed: state.shown.includes(id) })),
    menuSeparator(), item(t('table.defaultColumns'), () => set(restoreColumns(columns))),
  ];
  const menu = columns.some(({ fixed }) => !fixed) && dropdown(Symbol(), null, choices, { compact: true, keyboard: true });

  function resizer({ id, width, min, label }) {
    const edge = h('span', { class: 'column-edge', role: 'separator', tabindex: 0, 'aria-orientation': 'vertical', 'aria-label': t('table.columnWidth', { name: label() }) });
    let startX, startWidth;
    const current = () => state.widths[id] ?? width;
    const apply = (value) => { state = { ...state, widths: { ...state.widths, [id]: Math.max(min, Math.round(value)) } }; template(); return state.widths[id]; };
    dragDivider(edge, { axis: 'x', start(event) { startX = event.clientX; startWidth = current(); }, move: (event) => apply(startWidth + (startX - event.clientX) / (edge.currentCSSZoom || 1)),
      finish: () => set(state) });
    edge.ondblclick = () => { const { [id]: _, ...widths } = state.widths; set({ ...state, widths }); };
    edge.onkeydown = (event) => {
      const by = { ArrowLeft: STEP, ArrowRight: -STEP }[event.key];
      if (!by) return;
      event.preventDefault();
      apply(current() + by);
      store.set(key, JSON.stringify(state));
    };
    return edge;
  }

  // The saved selection stays intact when a smaller container can show only priority columns.
  let limited;
  const shownIds = () => limited ? state.shown.filter(id => limited.includes(id)) : state.shown;
  function limit(next) {
    if (limited === next) return;
    limited = next;
    draw();
  }
  function template() { table.style.setProperty('--columns', columnTemplate(columns, { ...state, shown: shownIds() })); }

  function draw() {
    template();
    const { by, direction } = sort?.() ?? {};
    const shown = columns.filter(({ id }) => shownIds().includes(id));
    // A column is made wider by the edge before it: the name, which grows, gives the room.
    head.replaceChildren(...shown.map((column) => {
      const sorted = by === column.id;
      const name = column.sortable
        ? h('button', { class: 'column-sort', type: 'button', 'data-keyboard-focus': true, onclick: () => {
          onSort({ by: column.id, direction: sorted && direction === 'asc' ? 'desc' : 'asc' });
          draw();
        } }, h('span', {}, column.label()), sorted ? svg(ICONS.chevron) : null) : h('span', {}, column.label());
      return h('div', { role: 'columnheader', class: 'column', 'data-column': column.id, 'data-numeric': column.numeric ? '' : null,
        'data-direction': sorted ? direction : null, 'aria-sort': column.sortable ? (sorted ? `${direction}ending` : 'none') : null },
      column.grows ? null : resizer(column), name);
    }), menu ? menu.el : '');
    for (const row of table.querySelectorAll('[data-cells]')) dress(row);
  }

  // A row holds a cell for every column; the ones not chosen stay out of sight.
  function dress(row) {
    const ids = shownIds();
    for (const cell of row.querySelectorAll(':scope > [data-column]')) cell.hidden = !ids.includes(cell.dataset.column);
    return row;
  }

  if (menu) holdToOpen(head, menu, { keyboard: true });
  draw();
  return { head, choices, dress, draw, limit };
}

export const cell = (column, content, { numeric = false, title } = {}) => h('div', { role: 'cell', class: 'cell', 'data-column': column,
  'data-numeric': numeric ? '' : null, title: title ?? (typeof content === 'string' ? content : null) }, content);
