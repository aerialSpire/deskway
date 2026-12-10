import { h, svg } from '../../../dom.js';
import { computerIcon, ICONS } from '../../controls.js';
import { t } from '../../../i18n.js';
import { groupSections } from '../terminal-groups.js';
import { pageBar } from '../../page-bar.js';
import { dropdown } from '../../menu.js';
import { terminalTitle } from '../shell/card.js';
import { backButton, button, programIcon } from './controls.js';

export function bufferPicture(term) {
  const buffer = term?.buffer.active;
  if (!buffer) return;
  return Array.from({ length: term.rows }, (_, index) =>
    buffer.getLine(buffer.viewportY + index)?.translateToString(true) ?? '').join('\n');
}

export function portraitOverview({ source, pictures, select, back }) {
  const header = pageBar({ leading: backButton(back, true), title: t('terminal.portrait.overview') });
  const tiles = h('div', { class: 'terminal-portrait-tiles thin-scrollbar' });
  const groupName = h('bdi', { class: 'tip-text' });
  const pages = h('div', { class: 'terminal-portrait-pages' });
  const choice = h('button', { class: 'btn text picker', type: 'button', 'data-keyboard-focus': true });
  const menu = dropdown('portrait-overview-computer', choice, (item) => source.computers.map((host) =>
    item(host.name, () => { computer = host.id; group = undefined; refresh(); },
      { leading: svg(computerIcon(host)), checked: host.id === computer })),
    { floating: 'top-layer', className: 'menu-scroll terminal-portrait-menu', keyboard: true, preferAbove: () => true });
  const el = h('section', { class: 'terminal-portrait-overview', hidden: true }, header, tiles,
    h('footer', { class: 'terminal-portrait-overview-footer' }, menu.el, groupName, pages));
  let computer, group, current;
  let start;
  tiles.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') start = { x: event.clientX, y: event.clientY };
  });
  tiles.addEventListener('pointercancel', () => { start = undefined; });
  tiles.addEventListener('pointerup', (event) => {
    if (!start) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    start = undefined;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
      const dots = [...pages.children];
      dots[dots.findIndex((dot) => dot.getAttribute('aria-pressed') === 'true') + (dx < 0 ? 1 : -1)]?.click();
    }
  });

  function tile(row) {
    const picture = pictures(row.id);
    return h('button', { class: 'btn text terminal-portrait-tile', type: 'button', onclick: () => select(row),
      'aria-label': terminalTitle(row), 'aria-current': row.id === current ? 'true' : null },
    h('span', { class: 'terminal-portrait-picture' }, picture !== undefined
      ? h('pre', {}, picture) : h('span', {}, programIcon(row), t('terminal.portrait.openForPreview'))),
    h('span', { class: 'terminal-portrait-caption' }, programIcon(row), h('bdi', { class: 'tip-text' }, terminalTitle(row))));
  }

  function refresh() {
    const hosts = source.computers;
    const host = hosts.find(({ id }) => id === computer) ?? hosts[0];
    computer = host?.id;
    choice.replaceChildren(svg(computerIcon(host)), h('bdi', { class: 'tip-text' }, host?.name), svg(ICONS.chevron));
    choice.disabled = !host;
    menu.refresh();
    const { sections, ungrouped } = groupSections(source.groups.filter((entry) => entry.computer === computer),
      source.rows.filter((row) => row.computer === computer));
    if (ungrouped.length) sections.push({ group: { name: t('terminal.groupUngrouped') }, rows: ungrouped });
    const shown = sections.find((section) => section.group.id === group) ?? sections[0];
    group = shown?.group.id;
    groupName.textContent = shown?.group.name ?? '';
    tiles.replaceChildren(...shown?.rows.map(tile) ?? []);
    pages.replaceChildren(...sections.map((entry) => button('', entry.group.name, () => {
      group = entry.group.id;
      tiles.scrollTop = 0;
      refresh();
    }, { class: 'page-dot terminal-portrait-page-dot', 'aria-pressed': String(shown === entry) })));
  }

  return { el, refresh, show(row) {
    current = row?.id;
    computer = row?.computer;
    group = row?.group;
    tiles.scrollTop = 0;
    refresh();
  } };
}
