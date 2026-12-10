import { h, svg } from '../../dom.js';
import { computerIcon, emptyState, ICONS, listRow, spinner } from '../../ui/controls.js';
import { agoText, t } from '../../i18n.js';
import { keyedViews, setAttr, setText, syncChildren } from '../../ui/dom-update.js';
import { pageBar } from '../../ui/page-bar.js';
import { iconOf, terminalAppIcon, terminalTitle } from '../../ui/terminal/shell/card.js';
import { groupActions, terminalStatus } from '../../ui/terminal/terminal-groups.js';
import { nameDialog } from '../../views/page-dialogs.js';
import { WorkspaceAccessCard } from '../../ui/terminal/workspace-access.js';
import { dropdown, menuSeparator } from '../../ui/menu.js';
import { holdToOpen } from '../../ui/hold-menu.js';
import { computerState } from '../picker.js';
import { portraitSections } from './model.js';
import { backButton, button } from '../../ui/terminal/portrait/controls.js';

const menuOptions = { floating: 'top-layer', className: 'menu-scroll terminal-portrait-menu', keyboard: true };
const stateLabel = (state) => t('terminal.groupStatus.' + state);

export function portraitHome({ source, folded, save, back, settings, select, start, rowActions, rename, activityChanged }) {
  const scroll = h('div', { class: 'terminal-portrait-scroll thin-scrollbar' });
  const search = h('input', { type: 'search', class: 'input', 'aria-label': t('terminal.portrait.search'),
    placeholder: t('terminal.portrait.search'), hidden: true, oninput: () => refresh() });
  const head = pageBar({ leading: backButton(back), title: t('terminal.label') });
  const filterButton = button(ICONS.filter, t('terminal.portrait.filter'), undefined, { class: 'capsule' });
  const activityButton = button(ICONS.activity, t('terminal.portrait.activity'), () => activityChanged(!activity), { class: 'capsule' });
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
  }, { class: 'capsule', 'aria-pressed': 'false' });
  const el = h('section', { class: 'terminal-portrait-home', hidden: true }, head, search, scroll,
    h('footer', { class: 'terminal-portrait-controls' },
      h('div', { class: 'terminal-portrait-pill' }, button(ICONS.settings, t('terminal.settings'), settings, { class: 'capsule' })),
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

  // Lists arrive about once a second while programs write. A row, a menu or a password field in use keeps its element.
  const computers = keyedViews(createComputer), sections = keyedViews(createSection), rows = keyedViews(createRow);

  function createRow() {
    let row, group;
    const icon = terminalAppIcon();
    const name = h('bdi', { class: 'tip-text' }), folder = h('small', { class: 'tip-text' }), detail = h('span');
    const open = listRow({ name: h('span', { class: 'terminal-portrait-row-title' }, name, folder), sub: detail, icon: icon.el,
      dense: true, onclick: () => select(row) });
    const sub = open.querySelector('.list-sub');
    const tag = h('span');
    const more = button(ICONS.more, t('terminal.portrait.actions'));
    const menu = dropdown(Symbol(), more, (item, submenu, separator) => {
      const actions = groupActions({ h, t, groups: source.groups.filter(({ computer }) => computer === row.computer),
        edit: (operation) => source.control({ kind: 'group', computer: row.computer, operation }),
        input: (_group, run) => nameDialog(t('terminal.groupCreate'), t('terminal.groupName'), '', run) });
      return [
        item(t('terminal.rename_pane'), () => rename(row), { disabled: row.away }),
        ...(!row.away ? actions.row(row, group)(item, submenu, separator) : []), menuSeparator(),
        ...rowActions.view(row, item), menuSeparator(), rowActions.end(row, item),
      ];
    }, menuOptions);
    const el = h('div', { class: 'terminal-portrait-row' }, open, tag, menu.el);
    holdToOpen(el, menu, { touchOnly: true, allows: () => !more.disabled });
    return { el, update(next, nextGroup) {
      const before = JSON.stringify([row, group]);
      [row, group] = [next, nextGroup];
      const state = terminalStatus(row);
      const note = activity ? row.notice?.text : row.attached && !row.here ? t('terminal.attached', { name: row.name }) : undefined;
      const { program, tone } = iconOf(row);
      icon.update(program, tone);
      const title = terminalTitle(row);
      setText(name, title);
      setText(folder, (activity ? agoText(row.notice?.at ?? row.last_output) : row.cwd) ?? '');
      setText(detail, note ?? '');
      sub.hidden = !note;
      setAttr(open, 'aria-label', title);
      tag.hidden = !activity;
      setAttr(tag, 'class', 'tag ' + ({ waiting: 'warn', working: 'accent', done: 'ok' }[state] ?? ''));
      setText(tag, stateLabel(state));
      el.toggleAttribute('data-away', !!row.away);
      if (before !== JSON.stringify([row, group])) menu.refresh();
    } };
  }

  function createSection(key) {
    let host, group;
    const toggle = () => {
      if (folded.has(group.id)) folded.delete(group.id);
      else folded.add(group.id);
      save();
      refresh();
    };
    const name = h('bdi', { class: 'tip-text' });
    const add = button(ICONS.plus, t('terminal.groupNewTerminal'), () => start(host.id, group.kind === 'other' ? undefined : group.id));
    const fold = button(ICONS.chevron, '', toggle, { class: 'plain terminal-group-toggle terminal-portrait-disclosure' });
    const head = h('div', { class: 'terminal-portrait-group' }, name, add, fold);
    head.onclick = (event) => { if (!event.target.closest('button')) toggle(); };
    const list = h('div', { class: 'list' });
    return { key, el: h('section', {}, head, list), update(nextHost, next, members) {
      [host, group] = [nextHost, next];
      const closed = !!group && folded.has(group.id);
      head.hidden = !group;
      if (group) {
        setText(name, group.name);
        for (const label of ['aria-label', 'title']) setAttr(fold, label, group.name);
        setAttr(fold, 'aria-expanded', !closed);
        add.hidden = activity;
        add.disabled = host.state.state !== 'ready';
      }
      list.hidden = closed || !members.length;
      syncChildren(list, members.map((row) => { const view = shownRows.get(row.id); view.update(row, group); return view.el; }));
    } };
  }

  function createComputer(id) {
    const icon = h('span', { class: 'terminal-portrait-computer-icon' });
    const name = h('h2'), label = h('span'), waiting = spinner();
    const status = h('small', { role: 'status' }, waiting, label);
    const card = new WorkspaceAccessCard({ id: 'portrait-' + id, unlock: (password) => source.link(id).unlock(password) });
    access.set(id, card);
    const fresh = h('div', { class: 'list' }, h('button', { class: 'btn text terminal-portrait-new', type: 'button', onclick: () => start(id) },
      svg(ICONS.plus), t('terminal.window_new')));
    const el = h('section', { class: 'terminal-portrait-computer' });
    const title = h('div', { class: 'terminal-portrait-computer-title' }, icon, name, status);
    let kind;
    return { el, update({ host, sections: groups, ungrouped, empty }) {
      const state = host.state.state;
      let text = '';
      if (state === 'update') text = t('update.computerTitle');
      else if (state === 'offline' && host.last_seen) text = t('status.offlineSince', { ago: agoText(host.last_seen) });
      else if (state !== 'ready') text = computerState(host.state);
      else if (empty) text = t('terminal.portrait.none');
      const glyph = computerIcon(host);
      if (kind !== glyph) { icon.replaceChildren(svg(glyph)); kind = glyph; }
      setText(name, host.name);
      setText(label, text);
      status.hidden = !text;
      waiting.hidden = state !== 'connecting' && state !== 'reconnecting';
      setAttr(el, 'data-state', state);
      card.show(state === 'locked' ? source.link(id).channel.access : null, state === 'locked');
      const other = source.groups.find((group) => group.computer === id && group.kind === 'other');
      const all = ungrouped.length ? [...groups, { group: other && { ...other, name: t('terminal.groupUngrouped') }, rows: ungrouped }] : groups;
      syncChildren(el, [title, state === 'locked' && card.el, ...all.map(({ group, rows }) => {
        const view = shownSections.get(id + '/' + (group?.id ?? ''));
        view.update(host, group, rows);
        return view.el;
      }), empty && !activity && state === 'ready' && fresh]);
    } };
  }

  let shownRows, shownSections;
  const nothing = emptyState(t('terminal.portrait.noMatches')), loading = spinner();
  function refresh() {
    if (el.hidden) return;
    const hosts = portraitSections({ computers: source.computers, rows: source.rows, groups: source.groups,
      computer, status, query: search.value, activity });
    shownRows = rows(hosts.flatMap(({ sections, ungrouped }) => [...sections.flatMap(({ rows }) => rows), ...ungrouped].map(({ id }) => id)));
    shownSections = sections(hosts.flatMap(({ host, sections, ungrouped }) => [
      ...sections.map(({ group }) => host.id + '/' + group.id),
      ...(ungrouped.length ? [host.id + '/' + (source.groups.find((group) => group.computer === host.id && group.kind === 'other')?.id ?? '')] : []),
    ]));
    const shownComputers = computers(hosts.map(({ host }) => host.id));
    syncChildren(scroll, hosts.length ? hosts.map((entry) => { const view = shownComputers.get(entry.host.id); view.update(entry); return view.el; })
      : [source.loaded ? nothing : loading]);
    filter.refresh();
    filterButton.toggleAttribute('data-filtered', !!(computer || status));
    setAttr(activityButton, 'aria-pressed', activity);
    alert.hidden = activity || !source.rows.some((row) => !row.away && terminalStatus(row) === 'waiting');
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
