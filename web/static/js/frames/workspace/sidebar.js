// What the sidebar shows in every tool: all computers, each computer with its state, and under it what the current tool has
// there. The frame around it (width, folding, the terminals and their groups) is the terminal workspace's own sidebar.
//
// A tool gives a slot: items(computer) → [{ id, name, icon, press, current, label?, state?, action?, menu?, drop? }] and
// action(computer) → { icon, label, run }.
// One action at most on a row; everything else is in its menu. A row with
// drop(dropped) takes files dragged onto it (session/folder-upload.js reads them).
import { contextActions } from '../../ui/hold-menu.js';
import { h, svg } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { iconButton, ICONS } from '../../ui/controls.js';
import { keyedViews, setAttr, setText, syncChildren } from '../../ui/dom-update.js';
import { rowMenu } from '../../ui/terminal/shell/sidebar.js';
import { iconOf, terminalAppIcon, terminalNumber, terminalTitle } from '../../ui/terminal/shell/card.js';
import { computerFold, computerRow } from '../../ui/computer-row.js';
import { computerModel } from '../../ui/computer-status.js';
import { findTargets } from './find.js';
import { carriesFiles, dropped } from '../../session/folder-upload.js';
import { computerFilterRow } from './list-filter.js';

// One row of the sidebar: an icon, a name and a state beside the actions.
function sideRow(id) {
  let row, shownAction;
  const act = iconButton(ICONS.forward, { size: 'compact', class: 'side-action', 'data-keyboard-focus': true, onclick: () => row.action.run() });
  const actions = h('div', { class: 'side-actions' }, act);
  const { el, press, update } = computerRow({ onPress: () => row.press(), actions });
  press.onpointerdown = event => row.drag?.(event);
  press.onauxclick = event => { if (event.button === 1) row.duplicate?.(); };
  const over = (on) => setAttr(el, 'data-drop-over', on ? '' : null);
  el.addEventListener('dragover', (e) => {
    if (!row?.drop || !carriesFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    over(true);
  });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) over(false); });
  el.addEventListener('drop', (e) => {
    over(false);
    if (!row?.drop || !carriesFiles(e)) return;
    e.preventDefault();
    row.drop(dropped(e.dataTransfer));
  });
  const menu = rowMenu(el, `side:${id}`, (...args) => row.menu?.(...args) ?? [], { into: actions });
  return { el, press, update(next, { expanded }) {
    row = next;
    update(row);
    setAttr(el, 'data-item', row.item ? '' : null);
    setAttr(el, 'data-computer', row.computer ?? null);
    setAttr(press, 'aria-current', row.current ? 'true' : null);
    setAttr(press, 'aria-label', [row.name, row.label ?? row.state?.text].filter(Boolean).join(', '));
    setAttr(press, 'data-tip', expanded ? null : row.name);
    act.hidden = !row.action;
    if (row.action) {
      if (shownAction !== row.action.icon) {
        shownAction = row.action.icon;
        act.replaceChildren(svg(shownAction));
      }
      setAttr(act, 'aria-label', `${row.action.label}: ${row.name}`);
      setAttr(act, 'data-tip', row.action.label);
      act.disabled = !!row.action.disabled;
    }
    menu.setName(t('computer.menu', { name: row.name }));
    menu.setVisible(!!row.menu, expanded && !!row.menu);
  } };
}

export function workspaceSidebar({ source, views, current, filter, attention, scope, tool, pressComputer, computerMenu, selectTerminal, openFolder, recentFolders, lastShown, refresh, actions }) {
  const computerRows = keyedViews(id => {
    const row = sideRow(id);
    return { ...row, fold: computerFold(row.el, row.press) };
  });
  const itemRows = keyedViews(sideRow);
  const all = computerFilterRow(filter, current, views, attention);
  const gesture = resource => resource && ({
    drag: event => views.drag(event, resource), duplicate: () => views.open(resource, true),
  });
  const matches = row => filter.shows(row.computer) && (current() !== 'terminal' || attention.matches(row));
  const search = sidebarSearch({ source, filter, matches, pressComputer, selectTerminal, openFolder, recentFolders, lastShown, refresh, actions });

  function describe(computer, fold) {
    const slot = tool();
    const action = computer.status.state === 'offline' ? null : slot.action?.(computer);
    return { computer: computer.id, ...computerModel(computer, { sidebar: true }),
      ...gesture(current() !== 'terminal' && { type: 'computer', tool: current(), computer: computer.id }),
      current: scope() === computer.id && !items.get(computer.id).some(({ current }) => current),
      press() {
        fold.toggle();
        pressComputer(computer.id);
      },
      action,
      menu: (item, heading) => [
        action && item(action.label, action.run, { disabled: action.disabled }),
        fold.enabled && item(t(fold.closed ? 'computer.expand' : 'computer.collapse'), fold.toggle),
        ...computerMenu(computer.id, item, heading),
      ] };
  }

  // The tool's items on each computer, gathered once a drawing (lead() starts every one), each a row kept by computer
  // and id.
  let items = new Map(), itemViews = new Map();
  function gatherItems(expanded) {
    items = new Map(filter.shown().map((computer) => [computer.id, expanded ? tool().items?.(computer) ?? [] : []]));
    itemViews = itemRows([...items].flatMap(([computer, list]) => list.map(({ id }) => `${computer}\n${id}`)));
  }
  const itemsOf = (computer, expanded) => (items.get(computer.id) ?? []).map((row) => {
    const view = itemViews.get(`${computer.id}\n${row.id}`);
    view.update({ ...row, ...gesture(row.resource), item: true }, { expanded });
    return view.el;
  });

  let rows;
  contextActions(all.el, item => {
    const groups = [...rows.values()].filter(view => view.el.isConnected && view.fold.enabled).map(view => view.fold);
    return groups.length ? [
      item(t('computer.expandAll'), () => groups.forEach(fold => fold.setClosed(false))),
      item(t('computer.collapseAll'), () => groups.forEach(fold => fold.setClosed(true))),
    ] : [item(t('terminal.computerFilter'), () => all.el.querySelector('.computer-filter').click())];
  });
  return {
    search,
    lead(expanded) {
      gatherItems(expanded);
      if (expanded && search.open) return [search.el];
      all.update();
      rows = computerRows(filter.shown().map(({ id }) => id));
      return [all.el];
    },
    // Keep each computer's tool rows and terminal sections in the same disclosure.
    heading(id, expanded, sections = []) {
      const computer = source.computers.find((candidate) => candidate.id === id);
      const view = rows.get(id);
      view.update(describe(computer, view.fold), { expanded });
      const children = [...itemsOf(computer, expanded), ...sections];
      view.fold.update(computer.name, children.length > 0, tool());
      syncChildren(view.fold.members, children);
      return children.length ? [view.el, view.fold.body] : [view.el];
    },
    // What stands in place of the terminals: the results of a search, or another tool's items.
    content(expanded) {
      if (expanded && search.open) return search.results();
      if (tool().terminals) return null;
      return filter.shown().flatMap((computer) => this.heading(computer.id, expanded));
    },
  };
}

// Finds a computer, a terminal, a folder visited lately or an action (`actions`: { list(words), run(action) }), in the
// sidebar itself.
function sidebarSearch({ source, filter, matches, pressComputer, selectTerminal, openFolder, recentFolders, lastShown, refresh, actions }) {
  let open = false, returnTo;
  const field = h('input', { type: 'search', class: 'input', autocomplete: 'off', spellcheck: 'false' });
  const el = h('div', { class: 'side-search' }, svg(ICONS.search), field);
  const rows = keyedViews(sideRow), appIcons = keyedViews(() => terminalAppIcon());
  // Each kind of result keeps its section: a row under the keyboard stays in place while the lists update.
  const sectionViews = keyedViews((id) => {
    const title = h('h3', { class: 'side-results-title' });
    return { title, el: h('section', { 'data-results': id }, title) };
  });
  const nothing = h('p', { class: 'side-none', role: 'status' });
  const list = h('div', { class: 'side-results' });
  const presses = () => [...list.querySelectorAll('.side-press')];

  function close({ focus = true } = {}) {
    if (!open) return;
    open = false;
    field.value = '';
    refresh();
    if (focus && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
  }
  const chosen = (run) => () => { close({ focus: false }); run(); };

  field.oninput = refresh;
  const walk = (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    const choices = presses(), at = choices.indexOf(document.activeElement);
    event.preventDefault();
    if (event.key === 'Enter') choices[Math.max(0, at)]?.click();
    else (choices[event.key === 'ArrowDown' ? at + 1 : at < 0 ? choices.length - 1 : at - 1] ?? field).focus();
  };
  el.addEventListener('keydown', walk);
  list.addEventListener('keydown', walk);

  return {
    el, close, get open() { return open; },
    show() {
      if (!open) returnTo = document.activeElement;
      open = true;
      refresh();
      field.focus({ preventScroll: true });
    },
    results() {
      setAttr(field, 'aria-label', t('terminal.filterComputers'));
      setAttr(field, 'placeholder', t('terminal.filterComputers'));
      const name = (id) => source.computers.find((computer) => computer.id === id)?.name ?? '';
      const at = (computer) => ({ key: name(computer), text: name(computer), node: () => h('span', { class: 'computer-state' }, name(computer)) });
      const found = findTargets(field.value, { source: { computers: filter.shown(), rows: source.rows.filter(matches) },
        folders: recentFolders().filter(folder => filter.shows(folder.computer)) });
      const icons = appIcons(found.terminals.map(({ id }) => id));
      const sections = [
        ['computers', 'nav.computers', found.computers.map((computer) => ({ id: `c ${computer.id}`, ...computerModel(computer), press: chosen(() => pressComputer(computer.id)) }))],
        ['terminals', 'terminal.label', found.terminals.map((row) => {
          const icon = icons.get(row.id);
          icon.update(iconOf(row, lastShown(row.id)));
          return { id: `t ${row.id}`, name: terminalTitle(row), icon: icon.el, label: `${terminalNumber(row)}, ${name(row.computer)}`,
            state: at(row.computer), press: chosen(() => selectTerminal(row)) };
        })],
        ['folders', 'files.recent', found.folders.map(({ computer, path, name: folder }) => ({ id: `f ${computer} ${JSON.stringify(path)}`, name: folder,
          icon: ICONS.folder, state: at(computer), press: chosen(() => openFolder(computer, path)) }))],
        ['actions', 'workspace.actions', (actions?.list(field.value) ?? []).map(({ action, name, hint }) => ({ id: `a ${action}`, name,
          icon: ICONS.forward, state: { key: hint, text: hint, node: () => h('small', { class: 'menu-hint' }, hint) },
          press: chosen(() => actions.run(action)) }))],
      ].filter(([, , items]) => items.length);
      const views = rows(sections.flatMap(([, , items]) => items.map(({ id }) => id)));
      const shown = sectionViews(sections.map(([id]) => id));
      syncChildren(list, sections.length ? sections.map(([id, title, items]) => {
        const section = shown.get(id);
        setText(section.title, t(title));
        syncChildren(section.el, [section.title, ...items.map((row) => {
          const view = views.get(row.id);
          view.update(row, { expanded: true });
          return view.el;
        })]);
        return section.el;
      }) : [nothing]);
      setText(nothing, t('workspace.nothingFound'));
      return [list];
    },
  };
}
