import { h, ICONS, svg } from '../dom.js';
import { t } from '../i18n.js';
import { terminalAppIcon, terminalNumber } from '../shell/card.js';
import { paneTitle } from '../shell/title.js';
import { dropdown } from '../views/menu.js';

export const computerIcon = (computer) => ICONS[computer ? { macos: 'laptop', linux: 'server' }[computer.kind] ?? 'screen' : 'sidebarMode'];
export const computerState = ({ state }) => t({
  connecting: 'common.loading', reconnecting: 'session.reconnecting', locked: 'workspace.locked',
  offline: 'status.offline', unavailable: 'terminal.computerUnavailable',
}[state] ?? 'status.online');

export const computerTag = () => h('span', { class: 'tag terminal-shell-tag pane-computer' });
export function labelComputerTag(tag, computer) {
  const name = computer?.name ?? '';
  if (tag.title === name) return;
  tag.title = name;
  tag.replaceChildren(svg(computerIcon(computer)), h('bdi', {}, name));
}

export function computerPicker({ source, scope, focused, choose, select, target, start }) {
  const name = h('span', { class: 'tip-text' });
  const glyph = h('span', { class: 'shell-picker-icon' });
  const dot = h('span', { class: 'dot warn', 'aria-hidden': 'true', hidden: true });
  const button = h('button', { type: 'button', 'data-keyboard-focus': true, class: 'btn compact text picker shell-computer-picker' },
    glyph, name, svg(ICONS.chevron));
  const filter = h('input', { type: 'search', class: 'input', 'aria-label': t('terminal.filterComputers'),
    placeholder: t('terminal.filterComputers') });
  const menu = dropdown('shell-computers', button, (item, _submenu, separator) => {
    const text = filter.value.trim().toLocaleLowerCase();
    const matches = (value) => value.toLocaleLowerCase().includes(text);
    const computers = source.computers;
    const current = scope();
    const all = t('terminal.allComputers');
    const rows = source.rows;
    const destination = computers.find(({ id }) => id === target());
    return [filter, matches(all) ? item(all, () => choose(null), { leading: svg(computerIcon()), checked: current == null }) : null,
      ...computers.flatMap((computer) => {
        const own = rows.filter((row) => row.computer === computer.id).map((row) => ({
          row, title: paneTitle(row, 'program').text || row.shell || terminalNumber(row),
        })).filter(({ row, title }) => matches(computer.name) || matches(title) || matches(terminalNumber(row)));
        if (!own.length && !matches(computer.name)) return [];
        const header = item(computer.name, () => choose(computer.id), {
          leading: svg(computerIcon(computer)), checked: current === computer.id,
          hint: computer.state.state === 'ready' ? null : h('small', { class: 'menu-hint' }, computerState(computer.state)),
        });
        header.classList.add('shell-picker-computer');
        const terminals = own.map(({ row, title }) => {
          const icon = terminalAppIcon();
          icon.update(row.program, row.status?.state === 'waiting' || row.bell ? 'warn' : '');
          const entry = item(title, () => select(row), { leading: icon.el,
            hint: h('small', { class: 'menu-hint' }, terminalNumber(row)) });
          entry.classList.add('shell-picker-terminal');
          entry.toggleAttribute('data-away', !!row.away);
          return entry;
        });
        return [header, ...terminals];
      }),
      separator(), item(t('terminal.window_new'), () => start(destination.id), {
        leading: svg(ICONS.plusThin), disabled: !destination,
        hint: destination && h('small', { class: 'menu-hint' }, destination.name),
      }),
    ];
  }, { floating: 'top-layer', keyboard: true, compact: true, align: 'start', className: 'menu-scroll shell-picker-menu' });
  const panel = menu.el.querySelector('[role="menu"]');
  let lastIcon;
  function refreshMenu() {
    const typing = document.activeElement === filter;
    menu.refresh();
    if (typing && filter.isConnected) filter.focus({ preventScroll: true });
  }
  filter.oninput = refreshMenu;
  panel.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open') queueMicrotask(() => filter.focus({ preventScroll: true }));
    else {
      if (panel.contains(document.activeElement)) button.focus({ preventScroll: true });
      filter.value = '';
    }
  });
  panel.addEventListener('keydown', (event) => {
    if (event.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    const choices = [...panel.querySelectorAll('.menu-item:enabled')];
    const at = choices.indexOf(document.activeElement);
    event.preventDefault();
    if (event.key === 'Enter') choices[Math.max(0, at)]?.click();
    else if (event.key === 'ArrowDown') (choices[at + 1] ?? filter).focus();
    else (at < 0 ? choices.at(-1) : choices[at - 1] ?? filter)?.focus();
  });
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    menu.open();
  });

  return { el: menu.el, refresh() {
    const computer = source.computers.find(({ id }) => id === scope());
    const icon = computerIcon(computer);
    if (lastIcon !== icon) { glyph.replaceChildren(svg(icon), dot); lastIcon = icon; }
    name.textContent = computer?.name ?? t('terminal.allComputers');
    const current = computer?.id ?? focused();
    dot.hidden = !source.rows.some((row) => row.computer !== current && !row.away && (row.bell || row.status?.state === 'waiting'));
    refreshMenu();
  } };
}
