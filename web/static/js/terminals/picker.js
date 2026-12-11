import { h, svg } from '../dom.js';
import { computerIcon, ICONS } from '../ui/controls.js';
import { t } from '../i18n.js';
import { iconOf, terminalAppIcon, terminalNumber, terminalTitle } from '../ui/terminal/shell/card.js';
import { terminalStatus } from '../ui/terminal/terminal-groups.js';
import { dropdown } from '../ui/menu.js';
import { offerMessage } from '../views/offer-message.js';
import { computerUpdateNote, computerUpdateText } from '../ui/version-note.js';

export function computerState({ state, reason }, name) {
  if (state === 'update' || reason === 'old') return computerUpdateText(name);
  if (state === 'unavailable') {
    const message = offerMessage({ reason }, { view: 'terminal', t });
    return (message?.text ?? message?.title) ?? t('terminal.computerUnavailable');
  }
  return t({
    connecting: 'common.loading', reconnecting: 'session.reconnecting', locked: 'workspace.locked',
    offline: 'status.offline',
  }[state] ?? 'status.online');
}

export const computerTag = () => h('span', { class: 'tag terminal-shell-tag pane-computer' });
export function labelComputerTag(tag, computer) {
  const name = computer?.name ?? '';
  if (tag.title === name) return;
  tag.title = name;
  tag.replaceChildren(svg(computerIcon(computer)), h('bdi', {}, name));
}

export function computerPicker({ source, scope, focused, choose, select, canOpen, start, lastShown }) {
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
    return [filter, matches(all) ? item(all, () => choose(null), { leading: svg(computerIcon()), checked: current == null }) : null,
      ...computers.flatMap((computer) => {
        const own = rows.filter((row) => row.computer === computer.id).map((row) => ({
          row, title: terminalTitle(row),
        })).filter(({ row, title }) => matches(computer.name) || matches(title) || matches(terminalNumber(row)));
        if (!own.length && !matches(computer.name)) return [];
        const header = item(computer.name, () => choose(computer.id), {
          leading: svg(computerIcon(computer)), checked: current === computer.id,
          hint: computer.state.state === 'ready' ? null : computer.state.state === 'update' ? computerUpdateNote(computer.name)
            : h('small', { class: 'menu-hint' }, computerState(computer.state, computer.name)),
        });
        header.classList.add('shell-picker-computer');
        const terminals = own.map(({ row, title }) => {
          const icon = terminalAppIcon();
          const { program, tone } = iconOf(row, lastShown(row.id));
          icon.update(program, tone);
          const entry = item(title, () => select(row), { leading: icon.el,
            hint: h('small', { class: 'menu-hint' }, terminalNumber(row)) });
          entry.classList.add('shell-picker-terminal');
          entry.toggleAttribute('data-away', !!row.away);
          return entry;
        });
        return [header, ...terminals];
      }),
      separator(), item(t('terminal.window_new'), start, {
        leading: svg(ICONS.plusThin), disabled: !canOpen(),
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

  return { el: menu.el, open: menu.open, refresh() {
    const computer = source.computers.find(({ id }) => id === scope());
    const icon = computerIcon(computer);
    if (lastIcon !== icon) { glyph.replaceChildren(svg(icon), dot); lastIcon = icon; }
    name.textContent = computer?.name ?? t('terminal.allComputers');
    const current = computer?.id ?? focused();
    dot.hidden = !source.rows.some((row) => row.computer !== current && !row.away && terminalStatus(row) === 'waiting');
    refreshMenu();
  } };
}
