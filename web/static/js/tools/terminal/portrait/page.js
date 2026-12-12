import { closeDialogs, dialogOpen } from '../../../ui/page-dialogs.js';
import { h, svg } from '../../../core/dom.js';
import { computerIcon, ICONS } from '../../../ui/controls.js';
import { t } from '../../../core/i18n.js';
import { iconOf, terminalIconStack, terminalNumber, terminalTitle as titleOf } from '../../../ui/terminal/shell/card.js';
import { groupSections } from '../../../ui/terminal/terminal-groups.js';
import { barBack, pageBar } from '../../../ui/page-bar.js';
import { closeDropdown, dropdown, menuSeparator } from '../../../ui/menu.js';
import { button, programIcon } from '../../../ui/terminal/portrait/controls.js';
import { portraitHome } from './home.js';
import { backStep } from './model.js';
import { portraitOverview } from '../../../ui/terminal/portrait/overview.js';
import { portraitMenu } from '../../../frames/workspace/list-filter.js';

const RECENT_TERMINALS = 4;

// `covered()`: something stands over the terminals (another tool, the layer, the settings), so the keyboard is not theirs.
// `entered()`: what shows is where the workspace was entered from a page. back() says false where it has no step of its
// own left there or on the list; the workspace then leaves (frames/workspace/page.js stepBack).
export function portraitPages({ root, source, files, getWorkspace, input, isPortrait, covered, tell, barChanged, folded, save, entered, rowActions, rename, signal }) {
  let page = 'home';
  let focused, row, recent = [];
  let trimScheduled = false;
  const groupOf = (row) => source.groups.find(({ id }) => id === row?.group);
  const computerOf = (row) => source.computers.find(({ id }) => id === row?.computer);
  const hasMenu = () => root.querySelector('.menu:not([hidden])');
  const home = portraitHome({ source, folded, save, select, start, rowActions, rename, changed: () => barChanged() });
  const overview = portraitOverview({ source, back, select, pictures: (id) => getWorkspace().picture(id) });
  const identity = h('button', { class: 'btn text terminal-portrait-identity', type: 'button', 'data-keyboard-focus': true,
    'aria-label': t('terminal.portrait.overview'), 'data-i18n-attr': 'aria-label=terminal.portrait.overview', onclick: () => {
      overview.show(row);
      page = 'overview';
      getWorkspace().render();
      refresh();
    } });
  const menuOptions = portraitMenu;
  const actionButton = button(ICONS.more, t('terminal.portrait.actions'), null,
    { 'data-i18n-attr': 'aria-label=terminal.portrait.actions,title=terminal.portrait.actions' });
  const menu = dropdown('portrait-terminal', actionButton, (item) => [
    ...rowActions.view(row, item),
    item(t('terminal.search'), () => focused.touch.openSearch(), { disabled: !focused?.touch?.canSearch,
      why: focused?.touch?.fullScreenProgram ? () => tell(t('terminal.searchUnavailable')) : undefined }),
    focused?.touch?.fontStepper(), item(t('terminal.rename_pane'), () => rename(row), { disabled: !row || row.away }),
    item(t('terminal.putBack'), () => choose(focused), { disabled: !focused }),
    rowActions.end(row, item),
  ], menuOptions);
  const icons = terminalIconStack({ max: RECENT_TERMINALS });
  const switchLabel = t('terminal.portrait.switchTerminal');
  const switchButton = h('button', { class: 'btn text plain terminal-portrait-switch', type: 'button', 'data-keyboard-focus': true,
    'data-i18n-attr': 'aria-label=terminal.portrait.switchTerminal,title=terminal.portrait.switchTerminal',
    'aria-label': switchLabel, title: switchLabel }, icons.el);
  const switcher = dropdown('portrait-switch', switchButton, (item) => [
    ...switchRows().map((entry) => item(h('bdi', { class: 'tip-text' }, titleOf(entry)), () => select(entry), {
      leading: programIcon(entry), hint: h('small', { class: 'menu-hint' }, terminalNumber(entry)), checked: entry.id === row?.id,
    })),
    h('div', { class: 'terminal-portrait-switch-footer' }, menuSeparator(),
      item(t('terminal.window_new'), () => start(row.computer, groupOf(row)?.id), {
        leading: svg(ICONS.plus), disabled: !row || computerOf(row)?.status.state !== 'ready',
      })),
  ], { ...menuOptions, className: menuOptions.className + ' terminal-portrait-switch-menu' });
  // Where the link of the terminal's computer shows (frames/workspace/connection.js places it).
  const slot = h('span', { class: 'connection-slot' });
  const header = pageBar({ class: 'terminal-portrait-title', leading: barBack(back), title: identity, trailing: [slot, switcher.el, menu.el] });
  // The bar stays over the terminal, never sliding away: the terminal starts below it (--terminal-bar-bottom).
  const barSize = new ResizeObserver(() => {
    if (!header.hidden) root.style.setProperty('--terminal-bar-bottom', `${header.getBoundingClientRect().bottom - root.getBoundingClientRect().top}px`);
  });
  barSize.observe(header);
  root.append(home.el, overview.el, header);
  signal.addEventListener('abort', () => { barSize.disconnect(); home.destroy(); }, { once: true });

  function switchRows() {
    if (!row) return [];
    const computer = row.computer;
    const rows = groupSections(source.groups.filter((group) => group.computer === computer),
      source.rows.filter((entry) => entry.computer === computer)).flatMap(({ rows }) => rows);
    const byId = new Map(rows.map((entry) => [entry.id, entry]));
    return [...recent.map((id) => byId.get(id)).filter(Boolean), ...rows.filter(({ id }) => !recent.includes(id))];
  }

  function refresh() {
    if (recent.length) {
      const known = new Set(source.rows.map(({ id }) => id));
      recent = recent.filter((id) => known.has(id));
    }
    const portrait = isPortrait();
    const view = portrait ? page : '';
    if (view) root.dataset.portraitView = view;
    else delete root.dataset.portraitView;
    home.show(view);
    overview.el.hidden = view !== 'overview';
    if (view === 'overview') overview.refresh();
    const terminal = view === 'terminal';
    header.hidden = !terminal;
    if (terminal) {
      const host = computerOf(row);
      const group = groupOf(row);
      identity.replaceChildren(programIcon(row), h('span', {},
        h('bdi', { class: 'tip-text' }, titleOf(row)),
        host && h('small', { class: 'tip-text' }, group && group.name + ' · ', svg(computerIcon(host)), host.name)));
      const rows = switchRows();
      switcher.el.hidden = !rows.length;
      icons.update(rows.map((entry) => iconOf(entry)));
      switcher.refresh();
      menu.refresh();
    } else switcher.close();
    const active = !covered() && (!portrait || terminal);
    input.focus(focused, { active });
    barChanged();
  }

  function select(next) {
    getWorkspace().selectTerminal(next);
    refresh();
  }

  function start(computer, group) {
    getWorkspace().startTerminal(computer, { group });
  }

  function opening() {
    if (!isPortrait()) return;
    page = 'terminal';
  }

  function returnHome() {
    page = 'home';
    getWorkspace().render();
    refresh();
  }

  function choose(pane) {
    getWorkspace().release(pane);
    returnHome();
  }

  function trim() {
    if (trimScheduled) return;
    trimScheduled = true;
    queueMicrotask(() => {
      trimScheduled = false;
      if (signal.aborted || !isPortrait()) return;
      const workspace = getWorkspace();
      const rank = (pane) => pane === focused ? -1 : (recent.indexOf(pane.id) + 1 || Infinity);
      const panes = workspace.openPanes().sort((a, b) => rank(a) - rank(b));
      for (const pane of panes.slice(RECENT_TERMINALS)) workspace.park(pane);
    });
  }

  function back() {
    if (root.querySelector('dialog[open]')) { root.querySelector('dialog[open]').close(); return true; }
    if (dialogOpen()) { closeDialogs(); return true; }
    const portrait = isPortrait();
    const local = focused?.touch;
    const menu = hasMenu() || (portrait && local?.interaction?.menu);
    switch (backStep({ menu, keyboard: input.keyboardOpen, files: files.openPanel,
      page: portrait ? page : 'home', searching: portrait && home.searching })) {
      case 'menu': closeDropdown(); local?.interaction?.closeMenu(); break;
      case 'keyboard': input.closeKeyboard(); break;
      case 'files': files.hide(); refresh(); break;
      case 'overview': page = 'terminal'; getWorkspace().render(); refresh(); break;
      case 'terminal': if (entered()) return false; returnHome(); break;
      case 'search': home.closeSearch(); break;
      case 'computers': return false;
    }
    return true;
  }

  header.hidden = true;
  return { back, refresh, choose, opening,
    // Come to from another tool: the list, of the computer that tool showed (all of them when it showed all), never a
    // terminal on its own.
    toList(computer) {
      home.showComputer(computer);
      if (page === 'home') return;
      page = 'home';
      refresh();
    },
    findTerminal() {
      closeDropdown();
      page = 'home';
      if (files.openPanel) files.hide();
      getWorkspace().render();
      refresh();
      home.openSearch();
    },
    // The bar in sight and the computer it is about: the terminal's, the overview's, or none on the list.
    // What the workspace's title area shows over the list, or a leaf that takes the whole screen with its own bar.
    view() {
      if (page !== 'home') return { leaf: true, kind: page };
      return { title: t('terminal.label'), search: () => home.toggleSearch(), searching: home.searching, filter: home.filter };
    },
    get bar() {
      if (!isPortrait()) return null;
      if (page === 'terminal') return { slot, computer: row?.computer };
      if (page === 'overview') return { slot: overview.slot, computer: overview.computer };
      return null;
    },
    paneTree: (tree, focus) => !isPortrait() ? tree : page === 'terminal' ? focus : undefined,
    focus(selection) {
      const previous = focused;
      ({ pane: focused, row } = selection);
      if (row && row.id !== recent[0]) recent = [row.id, ...recent.filter((id) => id !== row.id)];
      if (previous && !focused && (page === 'overview' || page === 'terminal')) page = 'home';
      if (isPortrait()) trim();
      refresh();
    },
    layoutChanged() {
      if (isPortrait() && focused) {
        page = 'terminal';
      }
      closeDropdown();
    },
  };
}
