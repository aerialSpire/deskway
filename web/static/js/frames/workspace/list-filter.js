import { setText } from '../../ui/dom-update.js';
import { dropdown, menuSeparator } from '../../ui/menu.js';
import { h, svg } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { computerIcon, iconButton, ICONS } from '../../ui/controls.js';
import { toolName } from './tools.js';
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
    get selection() { return selected && [...selected]; },
    restore(ids) { selected = Array.isArray(ids) && ids.length ? new Set(ids) : null; },
    get size() { return computers().length; },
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
  return { el: menu.el, update(statusLabel) {
    const count = filter.active() ? filter.shown().length : 0;
    button.ariaLabel = [t('terminal.computerFilter'), statusLabel].filter(Boolean).join(' · ');
    button.toggleAttribute('data-filtered', !!count || !!statusLabel);
    badge.hidden = !count;
    badge.textContent = count ? String(count) : '';
    menu.refresh();
  } };
}

// The title and the funnel share a scope, but have independent hit targets.
export function computerFilterRow(filter, current, views, attention) {
  const count = h('span', { class: 'filter-count' });
  const icon = svg(ICONS.tools), name = h('span');
  const heading = h('div', { class: 'resource-heading' }, icon, name);
  const hint = h('span', { class: 'overview-hint' });
  const overview = h('button', { class: 'resource-heading', type: 'button',
    onclick: () => views.overview(current()), onpointerdown: event => views.drag(event, { type: 'tool', tool: current() }),
    onauxclick: event => { if (event.button === 1) views.overview(current(), true); } }, hint);
  const button = iconButton(ICONS.filter, { class: 'computer-filter plain compact', size: 'control' });
  const menu = dropdown(Symbol(), button, item => current() === 'terminal'
    ? [item(t('terminal.attention'), attention.toggle, { pressed: attention.active }), menuSeparator(), ...filter.items(item)]
    : filter.items(item), portraitMenu);
  const el = h('div', { class: 'filter-row' }, heading, count, menu.el);
  return { el, update() {
    const subset = filter.active() ? filter.shown() : [];
    const label = subset.length ? subset.map(c => c.name).join(', ') : t('terminal.allComputers');
    const tool = current();
    const title = tool === 'terminal' ? heading : overview;
    if (title !== el.firstElementChild) {
      title.prepend(icon, name);
      el.firstElementChild.replaceWith(title);
    }
    const focused = tool === 'terminal' && attention.active;
    setText(name, focused ? t('terminal.attention') : toolName(tool));
    if (title === overview) setText(hint, t(tool === 'files' ? 'workspace.drives' : 'workspace.screens'));
    count.hidden = !subset.length;
    setText(count, subset.length === 1 ? label : subset.length ? subset.length + '/' + filter.size : '');
    button.toggleAttribute('data-filtered', !!subset.length || focused);
    button.ariaLabel = [t('terminal.computerFilter'), focused && t('terminal.attention')].filter(Boolean).join(' · ');
    button.title = button.ariaLabel + ' · ' + label;
    menu.refresh();
  } };
}
