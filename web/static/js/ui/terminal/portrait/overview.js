import { h, svg } from '../../../core/dom.js';
import { computerIcon, ICONS } from '../../controls.js';
import { t } from '../../../core/i18n.js';
import { groupSections } from '../terminal-groups.js';
import { barBack, pageBar } from '../../page-bar.js';
import { dropdown } from '../../menu.js';
import { terminalTitle } from '../shell/card.js';
import { programIcon } from './controls.js';

// The overview's pages on one computer: every group, after a page with all of them where there is more than one.
const ALL = Symbol('all groups');
function overviewPages(sections) {
  if (sections.length < 2) return sections;
  return [{ group: { id: ALL, name: t('terminal.allGroups') }, rows: sections.flatMap(({ rows }) => rows) }, ...sections];
}

export function portraitOverview({ source, pictures, select, back }) {
  // The link of the computer shown, placed here by the workspace.
  const slot = h('span', { class: 'connection-slot' });
  const header = pageBar({ leading: barBack(back, { icon: ICONS.close }), title: t('terminal.portrait.overview'), trailing: [slot] });
  header.querySelector('h1').dataset.i18n = 'terminal.portrait.overview';
  const tiles = h('div', { class: 'terminal-portrait-tiles thin-scrollbar' });
  const groupName = h('bdi', { class: 'tip-text' });
  // Another group, from a floating button over the tiles' corner: a press opens every group, the one shown checked.
  // A swipe over the tiles turns them too; nothing at the screen's bottom edge, where a finger lifts the whole app.
  const groupMenu = dropdown('portrait-overview-groups',
    h('button', { class: 'btn icon capsule terminal-portrait-groups', type: 'button', 'aria-label': t('terminal.portrait.groups'),
      'data-i18n-attr': 'aria-label=terminal.portrait.groups', 'data-keyboard-focus': true },
      svg(ICONS.groups)),
    (item) => sections.map((entry) => item(entry.group.name, () => { group = entry.group.id; tiles.scrollTop = 0; refresh(); },
      { checked: entry.group.id === group })),
    { floating: 'top-layer', className: 'menu-scroll terminal-portrait-menu', keyboard: true, preferAbove: () => true });
  const choice = h('button', { class: 'btn text picker', type: 'button', 'data-keyboard-focus': true });
  const menu = dropdown('portrait-overview-computer', choice, (item) => source.computers.map((host) =>
    item(host.name, () => { computer = host.id; group = undefined; refresh(); },
      { leading: svg(computerIcon(host)), checked: host.id === computer })),
    { floating: 'top-layer', className: 'menu-scroll terminal-portrait-menu', keyboard: true, preferAbove: () => true });
  const el = h('section', { class: 'terminal-portrait-overview', hidden: true }, header, tiles,
    h('footer', { class: 'terminal-portrait-overview-footer' }, menu.el, groupName, groupMenu.el));
  let computer, group, current;
  let start;
  tiles.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') start = { x: event.clientX, y: event.clientY };
  });
  tiles.addEventListener('pointercancel', () => { start = undefined; });
  // With keys, the arrows sideways turn the page as a swipe does.
  tiles.addEventListener('keydown', (event) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (by && !event.altKey && !event.ctrlKey && !event.metaKey) { event.preventDefault(); turn(by); }
  });
  tiles.addEventListener('pointerup', (event) => {
    if (!start) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    start = undefined;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) turn(dx < 0 ? 1 : -1);
  });

  function tile(row) {
    const picture = pictures(row.id);
    return h('button', { class: 'btn text terminal-portrait-tile', type: 'button', onclick: () => select(row),
      'aria-label': terminalTitle(row), 'aria-current': row.id === current ? 'true' : null },
    h('span', { class: 'terminal-portrait-picture' }, picture !== undefined
      ? h('pre', {}, picture) : h('span', {}, programIcon(row), t('terminal.portrait.openForPreview'))),
    h('span', { class: 'terminal-portrait-caption' }, programIcon(row), h('bdi', { class: 'tip-text' }, terminalTitle(row))));
  }

  // The groups' pages turn by a swipe over the tiles; the dots only say which one is shown, and how many there are.
  let sections = [];
  function turn(by) {
    const next = sections[sections.findIndex((section) => section.group.id === group) + by];
    if (!next) return;
    group = next.group.id;
    tiles.scrollTop = 0;
    refresh();
  }

  function refresh() {
    const hosts = source.computers;
    const host = hosts.find(({ id }) => id === computer) ?? hosts[0];
    computer = host?.id;
    choice.replaceChildren(svg(computerIcon(host)), h('bdi', { class: 'tip-text' }, host?.name), svg(ICONS.chevron));
    choice.disabled = !host;
    menu.refresh();
    sections = overviewPages(groupSections(source.groups.filter((entry) => entry.computer === computer),
      source.rows.filter((row) => row.computer === computer)));
    const shown = sections.find((section) => section.group.id === group) ?? sections[0];
    group = shown?.group.id;
    groupName.textContent = shown?.group.name ?? '';
    tiles.replaceChildren(...shown?.rows.map(tile) ?? []);
    groupMenu.el.hidden = sections.length < 2;
    groupMenu.refresh();
  }

  return { el, slot, get computer() { return computer; }, refresh, show(row) {
    current = row?.id;
    computer = row?.computer;
    group = ALL;
    tiles.scrollTop = 0;
    refresh();
  } };
}
