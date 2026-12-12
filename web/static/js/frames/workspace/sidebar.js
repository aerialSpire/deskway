// What the sidebar shows in every tool: all computers, each computer with its state, and under it what the current tool has
// there. The frame around it (width, folding, the terminals and their groups) is the terminal workspace's own sidebar.
//
// A tool gives a slot: items(computer) → [{ id, name, icon, press, current, label?, state?, action?, menu?, drop? }] and
// action(computer) → { icon, label, run }. One action at most on a row; everything else is in its menu. A row with
// drop(dropped) takes files dragged onto it (session/folder-upload.js reads them).
import { h, svg } from '../../core/dom.js';
import { agoText, t } from '../../core/i18n.js';
import { computerIcon, iconButton, ICONS } from '../../ui/controls.js';
import { keyedViews, setAttr, setText, syncChildren } from '../../ui/dom-update.js';
import { rowMenu } from '../../ui/terminal/shell/sidebar.js';
import { iconOf, terminalAppIcon, terminalNumber, terminalTitle } from '../../ui/terminal/shell/card.js';
import { busy } from '../../session/workspace-state.js';
import { computerState, latency, latencyText, statusSpinner } from '../../ui/computer-status.js';
import { findTargets } from './find.js';
import { carriesFiles, dropped } from '../../session/folder-upload.js';
import { dropdown } from '../../ui/menu.js';
import { computerChoices, portraitMenu } from './list-filter.js';

// The state at the end of a computer's row: one thing at a time, and the same words everywhere (the sidebar, Files'
// drives).
export function rowState(computer) {
  const { status, last_seen } = computer;
  if (status.state === 'ready') return { node: () => latency(status, computer.id), text: latencyText(status), key: `ready ${status.bars} ${status.rtt} ${status.stale} ${status.kept}` };
  const text = status.state === 'offline' && last_seen ? agoText(last_seen) : computerState(status, computer);
  return { text, key: `${status.state} ${text}`, off: status.state === 'offline', warn: ['blocked', 'locked', 'failed'].includes(status.state),
    node: () => h('span', { class: 'side-state-text' }, busy(status) ? statusSpinner(text) : null, h('span', {}, text)) };
}

// One row of the sidebar: an icon, a name and a state that gives way to the actions under the pointer.
function sideRow(id) {
  let row, icon, state, shownAction;
  const glyph = h('span', { class: 'side-icon', 'aria-hidden': 'true' }), name = h('bdi', { class: 'side-name' });
  const press = h('button', { class: 'side-press', type: 'button', 'data-keyboard-focus': true, onclick: () => row.press() }, glyph, name);
  const end = h('span', { class: 'side-state' });
  const act = iconButton(ICONS.forward, { size: 'compact', class: 'side-action', 'data-keyboard-focus': true, onclick: () => row.action.run() });
  const actions = h('div', { class: 'side-actions' }, act);
  const el = h('div', { class: 'side-row' }, press, end, actions);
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
  const menu = rowMenu(el, `side:${id}`, (...args) => row.menu?.(...args) ?? [], { into: actions, hold: true });
  return { el, press, update(next, { expanded }) {
    row = next;
    if (icon !== row.icon) {
      icon = row.icon;
      glyph.replaceChildren(typeof icon === 'string' ? svg(icon) : icon);
    }
    setText(name, row.name);
    const key = row.state?.key ?? '';
    if (state !== key) {
      state = key;
      end.replaceChildren(row.state?.node?.() ?? '');
    }
    setAttr(el, 'data-warn', row.state?.warn ? '' : null);
    setAttr(el, 'data-off', row.state?.off ? '' : null);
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
    menu.setVisible(expanded && !!row.menu);
  } };
}

export function workspaceSidebar({ source, scope, tool, choose, pressComputer, computerMenu, selectTerminal, openFolder, recentFolders, lastShown, refresh }) {
  const computerRows = keyedViews(sideRow), itemRows = keyedViews(sideRow);
  const all = sideRow('all');
  // All computers' filter: the computers to show, all of them or one, the same choice as a portrait title area's filter
  // (list-filter.js computerChoices). Marked while one is chosen.
  const filterButton = iconButton(ICONS.filter, { size: 'compact', class: 'side-filter-button', 'data-keyboard-focus': true });
  const filter = dropdown('side-all-filter', filterButton, (item) => computerChoices(item, source.computers, scope(),
    (id) => (id === null ? choose(null) : pressComputer(id))), portraitMenu);
  all.el.append(h('div', { class: 'side-filter' }, filter.el));
  const search = sidebarSearch({ source, pressComputer, selectTerminal, openFolder, recentFolders, lastShown, refresh });

  function describe(computer) {
    const slot = tool();
    return { computer: computer.id, name: computer.name, icon: computerIcon(computer), state: slot.state?.(computer) ?? rowState(computer),
      current: scope() === computer.id && !slot.items(computer).some(({ current }) => current),
      press: () => pressComputer(computer.id), action: computer.status.state === 'offline' ? null : slot.action?.(computer),
      menu: (item, heading) => computerMenu(computer.id, item, heading) };
  }

  // The tool's items on each computer, gathered once a drawing (lead() starts every one), each a row kept by computer
  // and id.
  let items = new Map(), itemViews = new Map();
  function gatherItems(expanded) {
    items = new Map(source.computers.map((computer) => [computer.id, expanded ? tool().items?.(computer) ?? [] : []]));
    itemViews = itemRows([...items].flatMap(([computer, list]) => list.map(({ id }) => `${computer}\n${id}`)));
  }
  const itemsOf = (computer, expanded) => (items.get(computer.id) ?? []).map((row) => {
    const view = itemViews.get(`${computer.id}\n${row.id}`);
    view.update({ ...row, item: true }, { expanded });
    return view.el;
  });

  let rows;
  return {
    search,
    lead(expanded) {
      gatherItems(expanded);
      if (expanded && search.open) return [search.el];
      all.update({ name: t('terminal.allComputers'), icon: computerIcon(), current: scope() === null, press: () => choose(null) }, { expanded });
      setAttr(filterButton, 'aria-label', t('terminal.portrait.filter'));
      setAttr(filterButton, 'data-tip', t('terminal.portrait.filter'));
      filterButton.toggleAttribute('data-filtered', scope() !== null);
      filter.refresh();
      rows = computerRows(source.computers.map(({ id }) => id));
      return [all.el];
    },
    // A computer's row, and under it the tool's items there; where the terminals are listed (they come after it), the
    // items a tool has besides them (the AI tool's clients).
    heading(id, expanded) {
      const computer = source.computers.find((candidate) => candidate.id === id);
      const view = rows.get(id);
      view.update(describe(computer), { expanded });
      return tool().terminals ? [view.el, ...itemsOf(computer, expanded)] : view.el;
    },
    // What stands in place of the terminals: the results of a search, or another tool's items.
    content(expanded) {
      if (expanded && search.open) return search.results();
      if (tool().terminals) return null;
      return source.computers.flatMap((computer) => [this.heading(computer.id, expanded), ...itemsOf(computer, expanded)]);
    },
  };
}

// Finds a computer, a terminal or a folder visited lately, in the sidebar itself.
function sidebarSearch({ source, pressComputer, selectTerminal, openFolder, recentFolders, lastShown, refresh }) {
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
      const at = (computer) => ({ key: name(computer), text: name(computer), node: () => h('span', { class: 'side-state-text' }, name(computer)) });
      const found = findTargets(field.value, { source, folders: recentFolders() });
      const icons = appIcons(found.terminals.map(({ id }) => id));
      const sections = [
        ['computers', 'nav.computers', found.computers.map((computer) => ({ id: `c ${computer.id}`, name: computer.name, icon: computerIcon(computer),
          state: rowState(computer), press: chosen(() => pressComputer(computer.id)) }))],
        ['terminals', 'terminal.label', found.terminals.map((row) => {
          const icon = icons.get(row.id);
          const { program, tone } = iconOf(row, lastShown(row.id));
          icon.update(program, tone);
          return { id: `t ${row.id}`, name: terminalTitle(row), icon: icon.el, label: `${terminalNumber(row)}, ${name(row.computer)}`,
            state: at(row.computer), press: chosen(() => selectTerminal(row)) };
        })],
        ['folders', 'files.recent', found.folders.map(({ computer, path, name: folder }) => ({ id: `f ${computer} ${JSON.stringify(path)}`, name: folder,
          icon: ICONS.folder, state: at(computer), press: chosen(() => openFolder(computer, path)) }))],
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
