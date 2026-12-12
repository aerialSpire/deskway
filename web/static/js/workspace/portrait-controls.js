// What a portrait page keeps at its lower right, over its list: search where the page can search (the terminals, the
// files), and the filter with what the list is narrowed by (the terminals: computer and state; the others: computer).
// One capsule in every tool; landscape has the same choices in its own places (the sidebar, the bar).
import { h } from '../dom.js';
import { ICONS } from '../ui/controls.js';
import { t } from '../i18n.js';
import { dropdown } from '../ui/menu.js';
import { button } from '../ui/terminal/portrait/controls.js';
import { allComputersItem, computerItem } from '../terminals/picker.js';

export const portraitMenu = { floating: 'top-layer', className: 'menu-scroll terminal-portrait-menu', keyboard: true };

// `search`: what pressing search does, or none where the page cannot search. `filter`: { id, items, active() }.
export function portraitControls({ search, filter }) {
  const searchButton = search ? button(ICONS.search, t('terminal.search'), search, { class: 'capsule', 'aria-pressed': 'false' }) : null;
  const filterButton = button(ICONS.filter, t('terminal.portrait.filter'), undefined, { class: 'capsule' });
  const menu = dropdown(filter.id, filterButton, filter.items, portraitMenu);
  const el = h('footer', { class: 'terminal-portrait-controls' }, h('div', { class: 'terminal-portrait-pill' }, searchButton, menu.el));
  return { el, searchButton, refresh() {
    menu.refresh();
    filterButton.toggleAttribute('data-filtered', filter.active());
  } };
}

// The computer as the one filter: all of them or one.
export const computerChoices = (choice, computers, current, choose) => [
  allComputersItem(choice, !current, () => choose(null)),
  ...computers.map((computer) => computerItem(choice, computer, computer.id === current, () => choose(computer.id))),
];
