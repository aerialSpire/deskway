import { h, svg } from '../../../core/dom.js';
import { emptyState, ICONS, listRow } from '../../../ui/controls.js';
import { t } from '../../../core/i18n.js';
import { keyedViews, setAttr, setText, syncChildren, syncChildLists } from '../../../ui/dom-update.js';
import { busy, elapsedOutput, iconOf, terminalAppIcon, terminalBadge, terminalFolder, terminalNumber, terminalTitle } from '../../../ui/terminal/shell/card.js';
import { groupActions, terminalStatuses, terminalStatusLabel, terminalTone, toggleFold } from '../../../ui/terminal/terminal-groups.js';
import { nameDialog } from '../../../ui/page-dialogs.js';
import { chooseOne } from '../../../ui/choice-dialog.js';
import { WorkspaceAccessCard } from '../../../ui/terminal/workspace-access.js';
import { dropdown, menuSeparator } from '../../../ui/menu.js';
import { holdToOpen } from '../../../ui/hold-menu.js';
import { computerModel } from '../../../ui/computer-status.js';
import { computerFold, computerRow } from '../../../ui/computer-row.js';
import { portraitSections } from './model.js';
import { button } from '../../../ui/terminal/portrait/controls.js';
import { portraitMenu } from '../../../frames/workspace/list-filter.js';
import { waitingCard } from '../../../ui/waiting.js';


// The terminals' list in portrait: the workspace's title area above it names it and holds its search and filter
// (frames/workspace/page.js); the filter narrows the list by computer and state, in one menu of two groups.
export function portraitHome({ source, getWorkspace, computerFilter, folded, save, select, start, rowActions, rename, changed }) {
  // While searching, the actions whose name has the words follow the terminals found (a command palette).
  const actionList = h('div', { class: 'list' });
  const actionSection = h('section', { class: 'terminal-portrait-actions' }, h('div', { class: 'menu-label' }), actionList);
  const scroll = h('div', { class: 'terminal-portrait-scroll' });
  const search = h('input', { type: 'search', class: 'input', 'aria-label': t('terminal.portrait.search'),
    'data-i18n-attr': 'aria-label=terminal.portrait.search,placeholder=terminal.portrait.search',
    placeholder: t('terminal.portrait.search'), hidden: true, oninput: () => refresh() });
  const access = new Map();
  let status, selected;
  const label = (text) => h('div', { class: 'menu-label' }, text);
  const mode = h('div', { class: 'menu-segments', role: 'group' });
  const states = h('div', { class: 'menu-grid', role: 'group' });
  const badges = new Map(Array.from(terminalStatuses.keys(), state => [state, terminalBadge(terminalTone(state) ?? '')]));
  const filter = {
    get statusLabel() { return status && t(status === 'attention' ? 'terminal.attention' : terminalStatuses.get(status)); },
    items(item) {
      const byStatus = getWorkspace().byStatus;
      syncChildren(mode, [
        item(t('terminal.sidebar_by_group'), () => setMode(false), { checked: !byStatus, leading: svg(ICONS.groups) }),
        item(t('terminal.sidebar_by_status'), () => setMode(true), { checked: byStatus, leading: svg(ICONS.sidebarMode) }),
      ]);
      syncChildren(states, [
        item(t('terminal.portrait.allStates'), () => setStatus(undefined), { checked: !status, leading: svg(ICONS.sidebarMode) }),
        item(t('terminal.attention'), () => setStatus('attention'), { checked: status === 'attention', leading: svg(ICONS.eye) }),
        ...Array.from(terminalStatuses, ([state, key]) => item(t(key), () => setStatus(state),
          { checked: status === state, leading: badges.get(state) })),
      ]);
      return [mode, label(t('terminal.portrait.state')),
        states, menuSeparator(), label(t('terminal.portrait.computer')), ...computerFilter.items(item)];
    },
  };
  const el = h('section', { class: 'terminal-portrait-home', hidden: true }, search, scroll);

  function setMode(byStatus) {
    if (getWorkspace().byStatus === byStatus) return;
    getWorkspace().byStatus = byStatus;
    refresh();
    scroll.scrollTop = 0;
  }

  function setStatus(value) { status = value; refresh(); changed(); }
  function openSearch() {
    search.hidden = false;
    search.focus();
    changed();
  }
  function closeSearch() {
    search.hidden = true;
    search.value = '';
    refresh();
    changed();
  }

  // Lists arrive about once a second while programs write. A row, a menu or a password field in use keeps its element.
  const computers = keyedViews(createComputer), sections = keyedViews(createSection), rows = keyedViews(createRow);

  function createRow() {
    let row, group, sectionKey;
    const icon = terminalAppIcon();
    const name = h('bdi', { class: 'terminal-row-label tip-text' }), number = h('small', { class: 'terminal-row-number' });
    const detail = h('bdi', { class: 'terminal-row-status-text' }), time = h('span', { class: 'terminal-row-time' });
    const note = h('span', { class: 'line' });
    const open = listRow({ name: [name, number], icon: icon.el, end: null,
      sub: [h('span', { class: 'terminal-row-status' }, detail, time), note], dense: true, onclick: () => select(row) });
    const more = button(ICONS.more, t('terminal.portrait.actions'), null, { 'data-i18n-attr': 'aria-label=terminal.portrait.actions,title=terminal.portrait.actions' });
    const menu = dropdown(Symbol(), more, (item, heading, separator) => {
      const actions = groupActions({ h, t, groups: source.groups.filter(({ computer }) => computer === row.computer),
        edit: (operation) => source.control({ kind: 'group', computer: row.computer, operation }),
        input: (_group, run) => nameDialog(t('terminal.groupCreate'), t('terminal.groupName'), '', run),
        choose: (request) => chooseOne({ ...request, cancelLabel: t('common.cancel') }) });
      return [
        row.cwd && label(row.cwd),
        item(t('terminal.rename_pane'), () => rename(row), { disabled: row.away }),
        ...(!row.away && group ? actions.row(row, group)(item, heading, separator) : []), menuSeparator(),
        ...rowActions.view(row, item), menuSeparator(), rowActions.end(row, item),
      ];
    }, portraitMenu);
    const el = h('div', { class: 'terminal-portrait-row' }, open, menu.el);
    holdToOpen(el, menu, { touchOnly: true, allows: () => !more.disabled });
    return { el, update(next, nextGroup, key, folded) {
      const before = JSON.stringify([row, group]);
      if (row && sectionKey !== key && folded) menu.keepOpenIn(scroll.parentElement, () => shownRows.has(row.id));
      [row, group, sectionKey] = [next, nextGroup, key];
      icon.update(iconOf(row));
      const title = terminalTitle(row);
      setText(name, title);
      const id = row.number == null ? '' : terminalNumber(row);
      setText(number, title === id ? '' : id);
      const folder = terminalFolder(row);
      const context = byStatus ? computerNames.get(row.computer)
        : folder && folder !== group.name && folder !== title ? folder : row.shell;
      const state = terminalStatusLabel(row, t);
      setText(detail, context && context !== title ? state + ' · ' + context : state);
      setText(time, elapsedOutput(row.last_output));
      setText(note, busy(row) ? t('terminal.attached', { name: row.name }) : byStatus ? row.notice?.text : '');
      setAttr(open, 'aria-current', row.id === selected ? 'true' : null);
      setAttr(open, 'aria-description', [id, state, byStatus && context, row.cwd, note.textContent].filter(Boolean).join(' · '));
      setAttr(open, 'aria-label', title);
      el.toggleAttribute('data-away', !!row.away);
      if (before !== JSON.stringify([row, group])) menu.refresh();
    } };
  }

  function createSection(key) {
    let host, group;
    const toggle = () => toggleFold(folded, key, () => {
      save();
      refresh();
    });
    const name = h('bdi', { class: 'tip-text' });
    const add = button(ICONS.plus, t('terminal.groupNewTerminal'), () => start(host.id, group.id),
      { 'data-i18n-attr': 'aria-label=terminal.groupNewTerminal,title=terminal.groupNewTerminal' });
    const fold = button(ICONS.chevron, '', toggle, { class: 'plain terminal-group-toggle terminal-portrait-disclosure' });
    const head = h('div', { class: 'terminal-portrait-group' }, name, add, fold);
    head.onclick = (event) => { if (!event.target.closest('button')) toggle(); };
    const list = h('div');
    const body = h('div', { class: 'fold-body', id: 'portrait-group-' + encodeURIComponent(key) }, list);
    fold.setAttribute('aria-controls', body.id);
    return { el: h('section', {}, head, body), update({ group: next, state, rows }, nextHost) {
      [host, group] = [nextHost, next];
      const closed = folded.includes(key);
      const title = group ? group.name : t(terminalStatuses.get(state));
      setText(name, title);
      for (const label of ['aria-label', 'title']) setAttr(fold, label, title);
      setAttr(fold, 'aria-expanded', !closed);
      add.hidden = byStatus;
      add.disabled = host?.status.state !== 'ready';
      setAttr(body, 'inert', closed ? '' : null);
      body.hidden = !rows.length;
      return [list, rows.map((row) => {
        const view = shownRows.get(row.id);
        view.update(row, group, key, closed);
        return view.el;
      })];
    } };
  }

  const sectionKey = ({ group, state }) => group?.id ?? 'status:' + state;
  function showSection(section, lists, host) {
    const view = shownSections.get(sectionKey(section));
    lists.push(view.update(section, host));
    return view.el;
  }

  function createComputer(id) {
    const retry = h('button', { class: 'btn mini', type: 'button', 'data-i18n': 'terminal.retryNow', onclick: () => source.link(id)?.retry() }, t('terminal.retryNow'));
    const card = new WorkspaceAccessCard({ id: 'portrait-' + id, unlock: (password) => source.link(id).unlock(password) });
    access.set(id, card);
    const fresh = h('div', { class: 'list' }, h('button', { class: 'btn text terminal-portrait-new', type: 'button', onclick: () => start(id) },
      svg(ICONS.plus), h('span', { 'data-i18n': 'terminal.window_new' }, t('terminal.window_new'))));
    const el = h('section', { class: 'terminal-portrait-computer' });
    const title = computerRow({ level: 2, actions: retry });
    const fold = computerFold(title.el);
    el.append(title.el, fold.body);
    return { el, update({ host, sections: groups, empty }) {
      const state = host.status.state;
      retry.hidden = state !== 'failed';
      const locking = state === 'locked' && el.dataset.state !== state;
      setAttr(el, 'data-state', state);
      card.show(state === 'locked' ? host.status : null, state === 'locked');
      title.update(computerModel(host));
      const lists = [];
      const headings = groups.map((section) => showSection(section, lists, host));
      const children = [state === 'locked' && card.el, ...headings, empty && state === 'ready' && fresh];
      fold.update(host.name, children.some(Boolean), state === 'locked');
      if (locking) fold.setClosed(true);
      return [[fold.members, children], ...lists];
    } };
  }

  let shownRows, shownSections, byStatus, computerNames;
  const nothing = emptyState(''), loading = waitingCard();
  function refresh() {
    if (el.hidden) return;
    byStatus = getWorkspace().byStatus;
    const devices = computerFilter.shown();
    const { rows: terminals, groups } = source;
    const entries = portraitSections({ computers: devices, rows: terminals, groups, status, query: search.value, byStatus });
    const allSections = byStatus ? entries : entries.flatMap(({ sections }) => sections);
    if (byStatus) computerNames = new Map(devices.map(({ id, name }) => [id, name]));
    shownRows = rows(allSections.flatMap(({ rows }) => rows.map(({ id }) => id)));
    shownSections = sections(allSections.map(sectionKey));
    const shownComputers = computers(byStatus ? [] : entries.map(({ host }) => host.id));
    const lists = [];
    const headings = entries.map((entry) => {
      if (byStatus) return showSection(entry, lists);
      const view = shownComputers.get(entry.host.id);
      lists.push(...view.update(entry));
      return view.el;
    });
    const actions = search.hidden ? [] : getWorkspace().paletteActions(search.value, { portrait: true });
    setText(actionSection.firstChild, t('workspace.actions'));
    actionList.replaceChildren(...actions.map(({ action, name, hint }) => listRow({ icon: ICONS.forward, name, dense: true,
      end: hint && h('small', { class: 'menu-hint' }, hint), onclick: () => getWorkspace().runAction(action) })));
    if (!headings.length && source.loaded) setText(nothing.querySelector('p'), t('terminal.portrait.noMatches'));
    const found = headings.length ? headings : actions.length ? [] : [source.loaded ? nothing : loading];
    syncChildLists([[scroll, actions.length ? [...found, actionSection] : found], ...lists]);
  }

  return { el, refresh, openSearch, closeSearch, filter, get searching() { return !search.hidden; },
    toggleSearch() { if (search.hidden) openSearch(); else closeSearch(); },
    show(next, current) {
      selected = current;
      el.hidden = next !== 'home';
      if (!el.hidden) refresh();
    },
    destroy() { for (const card of access.values()) card.destroy(); },
  };
}
