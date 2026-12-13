import { dropdown } from '../../ui/menu.js';
import { h, svg } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { computerIcon, ICONS } from '../../ui/controls.js';
import { headingAction } from '../../ui/page-bar.js';
import { rowState, updateState } from '../../ui/computer-status.js';

export const portraitMenu = { className: 'menu-scroll terminal-portrait-menu', keyboard: true };

// null follows the whole inventory, including arrivals.
export function listFilter({ computers, changed }) {
  let selected = null;
  const shows = id => !selected || selected.has(id) || !computers().some(c => selected.has(c.id));
  const shown = () => computers().filter(({ id }) => shows(id));
  const active = () => selected !== null && shown().length < computers().length;
  const all = Symbol();
  function toggle(id) {
    if (id === all) selected = null;
    else {
      selected = new Set(active() ? shown().map(c => c.id) : []);
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      if (!active()) selected = null;
    }
    changed();
  }
  return {
    shows, shown, active,
    reset(id) { selected = id == null ? null : new Set([id]); },
    items(item) {
      const subset = active();
      const choice = (key, name, computer) => item(name, () => toggle(key), {
        key, stayOpen: true, attrs: { 'data-filter-choice': true }, pressed: computer ? subset && shows(key) : !subset,
        leading: svg(computerIcon(computer)),
        side: computer && ((slot, fallback) => updateState(slot, rowState(computer, { compact: false, fallback }))),
      });
      return [choice(all, t('terminal.allComputers')), ...computers().map(c => choice(c.id, c.name, c))];
    },
  };
}

// Both layouts keep the trigger mounted while the choices and connection readings change.
export function computerFilterButton(filter, items) {
  const button = headingAction(ICONS.filter, t('terminal.computerFilter'), { class: 'computer-filter' });
  const badge = h('span', { class: 'tool-badge' });
  button.append(badge);
  const menu = dropdown(Symbol(), button, items, portraitMenu);
  return { el: menu.el, update() {
    const count = filter.active() ? filter.shown().length : 0;
    button.ariaLabel = t('terminal.computerFilter');
    button.toggleAttribute('data-filtered', !!count);
    badge.hidden = !count;
    badge.textContent = count ? String(count) : '';
    menu.refresh();
  } };
}

export function computerFilterRow(filter) {
  const marks = h('span', { class: 'filter-marks' });
  const name = h('span', { class: 'side-name' });
  const count = h('span', { class: 'filter-count' });
  const button = h('button', { type: 'button', class: 'computer-filter side-press computer-identity',
    'data-keyboard-focus': true }, marks, name, count);
  const menu = dropdown(Symbol(), button, filter.items, portraitMenu);
  menu.el.classList.add('filter-row', 'computer-row', 'side-row');
  return { el: menu.el, update() {
    const subset = filter.active() ? filter.shown() : [];
    const label = subset.length ? subset.map(c => c.name).join(', ') : t('terminal.allComputers');
    button.toggleAttribute('data-filtered', !!subset.length);
    button.ariaLabel = label;
    name.textContent = label;
    count.hidden = !subset.length;
    count.textContent = subset.length ? String(subset.length) : '';
    marks.replaceChildren(...(subset.length ? subset.slice(0, 3) : [null]).map(c => svg(computerIcon(c))));
    menu.refresh();
  } };
}
