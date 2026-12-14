import { h, svg } from '../../../core/dom.js';
import { emptyState, ICONS, listRow } from '../../../ui/controls.js';
import { t } from '../../../core/i18n.js';
import { keyedViews, setAttr, setText, syncChildLists } from '../../../ui/dom-update.js';
import { busy, elapsedOutput, iconOf, terminalAppIcon, terminalFolder, terminalNumber, terminalTitle } from '../../../ui/terminal/shell/card.js';
import { groupActions, terminalStatus, toggleFold } from '../../../ui/terminal/terminal-groups.js';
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

const stateLabel = (state) => t('terminal.groupStatus.' + state);

// The terminals' list in portrait: the workspace's title area above it names it and holds its search and filter
// (frames/workspace/page.js); the filter narrows the list by computer and state, in one menu of two groups.
export function portraitHome({ source, computerFilter, folded, save, select, start, rowActions, rename, changed }) {
  const scroll = h('div', { class: 'terminal-portrait-scroll thin-scrollbar' });
  const search = h('input', { type: 'search', class: 'input', 'aria-label': t('terminal.portrait.search'),
    'data-i18n-attr': 'aria-label=terminal.portrait.search,placeholder=terminal.portrait.search',
    placeholder: t('terminal.portrait.search'), hidden: true, oninput: () => refresh() });
  const access = new Map();
  let status, selected;
  const label = (text) => h('div', { class: 'menu-label' }, text);
  const filter = {
    items: (item) => [
      label(t('terminal.portrait.computer')),
      ...computerFilter.items(item),
      label(t('terminal.portrait.state')),
      item(t('terminal.portrait.allStates'), () => setStatus(undefined), { checked: !status }),
      ...['waiting', 'working', 'done', 'idle'].map((state) => item(stateLabel(state), () => setStatus(state), { checked: status === state })),
    ],
  };
  const el = h('section', { class: 'terminal-portrait-home', hidden: true }, search, scroll);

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
    let row, group;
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
        ...(!row.away ? actions.row(row, group)(item, heading, separator) : []), menuSeparator(),
        ...rowActions.view(row, item), menuSeparator(), rowActions.end(row, item),
      ];
    }, portraitMenu);
    const el = h('div', { class: 'terminal-portrait-row' }, open, menu.el);
    holdToOpen(el, menu, { touchOnly: true, allows: () => !more.disabled });
    return { el, update(next, nextGroup, folded) {
      const before = JSON.stringify([row, group]);
      if (group && nextGroup.id !== group.id && folded) menu.keepOpenIn(scroll.parentElement, () => shownRows.has(row.id));
      [row, group] = [next, nextGroup];
      const { program, tone } = iconOf(row);
      icon.update(program, tone);
      const title = terminalTitle(row);
      setText(name, title);
      const id = row.number == null ? '' : terminalNumber(row);
      setText(number, title === id ? '' : id);
      const folder = terminalFolder(row);
      const context = folder && folder !== group.name && folder !== title ? folder : row.shell;
      const state = stateLabel(terminalStatus(row));
      setText(detail, context && context !== title ? state + ' · ' + context : state);
      setText(time, elapsedOutput(row.last_output));
      setText(note, busy(row) ? t('terminal.attached', { name: row.name }) : '');
      setAttr(open, 'aria-current', row.id === selected ? 'true' : null);
      setAttr(open, 'aria-description', [id, state, row.cwd, note.textContent].filter(Boolean).join(' · '));
      setAttr(open, 'aria-label', title);
      el.toggleAttribute('data-away', !!row.away);
      if (before !== JSON.stringify([row, group])) menu.refresh();
    } };
  }

  function createSection(key) {
    let host, group;
    const toggle = () => toggleFold(folded, group.id, () => {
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
    return { key, el: h('section', {}, head, body), update(nextHost, next, members) {
      [host, group] = [nextHost, next];
      const closed = folded.includes(group.id);
      setText(name, group.name);
      for (const label of ['aria-label', 'title']) setAttr(fold, label, group.name);
      setAttr(fold, 'aria-expanded', !closed);
      add.disabled = host.status.state !== 'ready';
      setAttr(body, 'inert', closed ? '' : null);
      body.hidden = !members.length;
      return [list, members.map((row) => { const view = shownRows.get(row.id); view.update(row, group, closed); return view.el; })];
    } };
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
      const headings = groups.map(({ group, rows }) => {
        const view = shownSections.get(id + '/' + group.id);
        lists.push(view.update(host, group, rows));
        return view.el;
      });
      const children = [state === 'locked' && card.el, ...headings, empty && state === 'ready' && fresh];
      fold.update(host.name, children.some(Boolean), state === 'locked');
      if (locking) fold.setClosed(true);
      return [[fold.members, children], ...lists];
    } };
  }

  let shownRows, shownSections;
  const nothing = emptyState(''), loading = waitingCard();
  function refresh() {
    if (el.hidden) return;
    const hosts = portraitSections({ computers: computerFilter.shown(), rows: source.rows, groups: source.groups,
      status, query: search.value });
    shownRows = rows(hosts.flatMap(({ sections }) => sections.flatMap(({ rows }) => rows.map(({ id }) => id))));
    shownSections = sections(hosts.flatMap(({ host, sections }) => sections.map(({ group }) => host.id + '/' + group.id)));
    const shownComputers = computers(hosts.map(({ host }) => host.id));
    const lists = [];
    const headings = hosts.map((entry) => {
      const view = shownComputers.get(entry.host.id);
      lists.push(...view.update(entry));
      return view.el;
    });
    if (!headings.length && source.loaded) setText(nothing.querySelector('p'), t('terminal.portrait.noMatches'));
    syncChildLists([[scroll, headings.length ? headings : [source.loaded ? nothing : loading]], ...lists]);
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
