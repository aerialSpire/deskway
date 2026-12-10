import { emptyState, h, ICONS, listRow, spinner, svg } from '../../dom.js';
import { agoText, t } from '../../i18n.js';
import { groupActions } from '../../terminal-groups.js';
import { nameDialog } from '../../dialogs.js';
import { WorkspaceAccessCard } from '../../session/workspace-access.js';
import { dropdown, menuSeparator } from '../../views/menu.js';
import { holdToOpen } from '../../views/hold-menu.js';
import { computerIcon, computerState } from '../picker.js';
import { activityState, portraitSections } from './model.js';
import { backButton, button, programIcon, titleOf } from './controls.js';

const menuOptions = { floating: 'top-layer', className: 'menu-scroll terminal-portrait-menu', keyboard: true };
const stateLabel = (state) => t('terminal.groupStatus.' + state);

export function portraitHome({ source, folded, save, back, settings, select, start, rowActions, rename, activityChanged }) {
  const scroll = h('div', { class: 'terminal-portrait-scroll thin-scrollbar' });
  const search = h('input', { type: 'search', class: 'input', 'aria-label': t('terminal.portrait.search'),
    placeholder: t('terminal.portrait.search'), hidden: true, oninput: () => refresh() });
  const head = h('header', { class: 'terminal-portrait-heading' }, backButton(back), h('h1', {}, t('terminal.label')));
  const filterButton = button(ICONS.filter, t('terminal.portrait.filter'));
  const activityButton = button(ICONS.activity, t('terminal.portrait.activity'), () => activityChanged(!activity));
  const alert = h('span', { class: 'dot warn', 'aria-hidden': 'true', hidden: true });
  activityButton.append(alert);
  const access = new Map();
  let computer, status, activity = false;
  const filter = dropdown('portrait-filter', filterButton, (item, submenu) => [
    submenu(t('terminal.portrait.computer'), (choice) => [
      choice(t('terminal.allComputers'), () => setComputer(undefined), { checked: !computer }),
      ...source.computers.map((host) => choice(host.name, () => setComputer(host.id), { checked: computer === host.id })),
    ], { backLabel: t('common.back') }),
    submenu(t('terminal.portrait.state'), (choice) => [
      choice(t('terminal.portrait.allStates'), () => setStatus(undefined), { checked: !status }),
      ...['waiting', 'working', 'done', 'idle'].map((state) =>
        choice(stateLabel(state), () => setStatus(state), { checked: status === state })),
    ], { backLabel: t('common.back') }),
  ], menuOptions);
  const searchButton = button(ICONS.search, t('terminal.search'), () => {
    if (!search.hidden) { closeSearch(); return; }
    search.hidden = false;
    searchButton.setAttribute('aria-pressed', 'true');
    search.focus();
  }, { 'aria-pressed': 'false' });
  const el = h('section', { class: 'terminal-portrait-home', hidden: true }, head, search, scroll,
    h('footer', { class: 'terminal-portrait-controls' },
      h('div', { class: 'terminal-portrait-pill' }, button(ICONS.settings, t('terminal.settings'), settings)),
      h('div', { class: 'terminal-portrait-pill' }, searchButton, filter.el),
      h('div', { class: 'terminal-portrait-pill' }, activityButton)));

  function setComputer(value) { computer = value; refresh(); }
  function setStatus(value) { status = value; refresh(); }
  function closeSearch() {
    search.hidden = true;
    search.value = '';
    searchButton.setAttribute('aria-pressed', 'false');
    refresh();
  }

  function terminalRow(row, group) {
    const name = titleOf(row);
    const state = activityState(row);
    const detail = activity ? row.notice?.text : row.attached && !row.here ? t('terminal.attached', { name: row.name }) : undefined;
    const folder = activity ? agoText(row.notice?.at ?? row.last_output) : row.cwd;
    const label = h('span', { class: 'terminal-portrait-row-title' },
      h('bdi', { class: 'tip-text' }, name), folder && h('small', { class: 'tip-text' }, folder));
    const open = listRow({ name: label, sub: detail && h('span', {}, detail), icon: programIcon(row),
      dense: true, onclick: () => select(row), attrs: { 'aria-label': name } });
    const more = button(ICONS.more, t('terminal.portrait.actions'));
    const actions = groupActions({ h, t, groups: source.groups.filter(({ computer }) => computer === row.computer),
      edit: (operation) => source.control({ kind: 'group', computer: row.computer, operation }),
      input: (_group, run) => nameDialog(t('terminal.groupCreate'), t('terminal.groupName'), '', run) });
    const menu = dropdown('portrait-row:' + row.id, more, (item, submenu, separator) => [
      item(t('terminal.rename_pane'), () => rename(row), { disabled: row.away }),
      ...(!row.away ? actions.row(row, group)(item, submenu, separator) : []), menuSeparator(),
      ...rowActions.view(row, item), menuSeparator(), rowActions.end(row, item),
    ], menuOptions);
    const el = h('div', { class: 'terminal-portrait-row' }, open,
      activity && h('span', { class: 'tag ' + ({ waiting: 'warn', working: 'accent', done: 'ok' }[state] ?? '') }, stateLabel(state)), menu.el);
    holdToOpen(el, menu, { touchOnly: true, allows: () => !more.disabled });
    return el;
  }

  function section(host, { group, rows }) {
    const closed = folded.has(group.id);
    const toggle = () => {
      if (closed) folded.delete(group.id);
      else folded.add(group.id);
      save();
      refresh();
    };
    const label = button(ICONS.chevron, group.name, toggle, {
      'aria-expanded': String(!closed), class: 'text terminal-portrait-disclosure',
    });
    const head = h('div', { class: 'terminal-portrait-group' },
      h('bdi', { class: 'tip-text' }, group.name),
      !activity && button(ICONS.plus, t('terminal.groupNewTerminal'), () => start(host.id, group.kind === 'other' ? undefined : group.id),
        { disabled: host.state.state !== 'ready' }), label);
    head.onclick = (event) => { if (!event.target.closest('button')) toggle(); };
    return h('section', {}, head,
      !closed && h('div', { class: 'list' }, rows.map((row) => terminalRow(row, group))));
  }

  function computerSection({ host, sections, ungrouped, empty }) {
    const state = host.state.state;
    const spinning = state === 'connecting' || state === 'reconnecting';
    let label = '';
    if (state === 'update') label = t('update.computerTitle');
    else if (state === 'offline' && host.last_seen) label = t('status.offlineSince', { ago: agoText(host.last_seen) });
    else if (state !== 'ready') label = computerState(host.state);
    else if (empty) label = t('terminal.portrait.none');
    const link = source.link(host.id);
    const other = source.groups.find((group) => group.computer === host.id && group.kind === 'other');
    let card = access.get(host.id);
    if (state === 'locked' && !card) {
      card = new WorkspaceAccessCard({ id: 'portrait-' + host.id, unlock: (password) => source.link(host.id).unlock(password) });
      access.set(host.id, card);
    }
    card?.show(state === 'locked' ? link.channel.access : null, state === 'locked');
    const startButton = !activity && state === 'ready' && h('div', { class: 'list' },
      h('button', { class: 'btn text terminal-portrait-new', type: 'button', onclick: () => start(host.id) },
        svg(ICONS.plus), t('terminal.window_new')));
    return h('section', { class: 'terminal-portrait-computer', 'data-state': state },
      h('div', { class: 'terminal-portrait-computer-title' }, svg(computerIcon(host)), h('h2', {}, host.name),
        label && h('small', { role: 'status' }, spinning && spinner(), label)),
      state === 'locked' && card.el, sections.map((group) => section(host, group)),
      !!ungrouped.length && (other ? section(host, { group: { ...other, name: t('terminal.groupUngrouped') }, rows: ungrouped })
        : h('div', { class: 'list' }, ungrouped.map((row) => terminalRow(row)))),
      empty && startButton);
  }

  function refresh() {
    const hosts = portraitSections({ computers: source.computers, rows: source.rows, groups: source.groups,
      computer, status, query: search.value, activity });
    const oldTop = scroll.scrollTop;
    scroll.replaceChildren(...hosts.map(computerSection), ...(!hosts.length ?
      [source.loaded ? emptyState(t('terminal.portrait.noMatches')) : spinner()] : []));
    scroll.scrollTop = oldTop;
    filter.refresh();
    filterButton.toggleAttribute('data-filtered', !!(computer || status));
    activityButton.setAttribute('aria-pressed', String(activity));
    alert.hidden = activity || !source.rows.some((row) => !row.away && activityState(row) === 'waiting');
  }

  return { el, refresh, closeSearch, get searching() { return !search.hidden; },
    show(next) {
      el.hidden = next !== 'home' && next !== 'activity';
      const changed = activity !== (next === 'activity');
      activity = next === 'activity';
      if (!el.hidden) { refresh(); if (changed) scroll.scrollTop = 0; }
    },
    destroy() { for (const card of access.values()) card.destroy(); },
  };
}
