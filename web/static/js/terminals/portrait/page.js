import { drawLinkStatus } from '../../views/computer-status.js';
import { closeDialogs, dialogOpen } from '../../views/page-dialogs.js';
import { h, svg } from '../../dom.js';
import { computerIcon, ICONS } from '../../ui/controls.js';
import { t } from '../../i18n.js';
import { iconOf, terminalIconStack, terminalNumber, terminalTitle as titleOf } from '../../ui/terminal/shell/card.js';
import { groupSections } from '../../ui/terminal/terminal-groups.js';
import { FloatingBar } from '../../ui/floating-bar.js';
import { barBack, pageBar } from '../../ui/page-bar.js';
import { closeDropdown, dropdown, menuSeparator } from '../../ui/menu.js';
import { button, programIcon } from '../../ui/terminal/portrait/controls.js';
import { portraitHome } from './home.js';
import { backStep } from './model.js';
import { portraitOverview } from '../../ui/terminal/portrait/overview.js';

const RECENT_TERMINALS = 4;

export function portraitPages({ root, source, files, getWorkspace, input, isPortrait, layoutSwitch, folded, save, close, rowActions, rename, signal }) {
  let page = 'home';
  let focused, row, recent = [];
  let fromActivity = false;
  let trimScheduled = false;
  const groupOf = (row) => source.groups.find(({ id }) => id === row?.group);
  const computerOf = (row) => source.computers.find(({ id }) => id === row?.computer);
  const hasMenu = () => root.querySelector('.menu:not([hidden])');
  const settings = () => getWorkspace().showSettings();
  const home = portraitHome({ source, folded, save, back, settings, layoutSwitch, select, start, rowActions, rename,
    activityChanged: (on) => { page = on ? 'activity' : 'home'; refresh(); } });
  const overview = portraitOverview({ source, back, select, pictures: (id) => getWorkspace().picture(id) });
  const identity = h('button', { class: 'btn text terminal-portrait-identity', type: 'button', 'data-keyboard-focus': true,
    'aria-label': t('terminal.portrait.overview'), onclick: () => {
      overview.show(row);
      page = 'overview';
      getWorkspace().render();
      refresh();
    } });
  const menuOptions = { floating: 'top-layer', className: 'menu-scroll terminal-portrait-menu', keyboard: true };
  const actionButton = button(ICONS.more, t('terminal.portrait.actions'));
  const menu = dropdown('portrait-terminal', actionButton, (item) => [
    ...rowActions.view(row, item),
    item(t('terminal.search'), () => { bar.hide(); focused.touch.openSearch(); }, { disabled: !focused?.touch?.canSearch }),
    focused?.touch?.fontStepper(), item(t('terminal.rename_pane'), () => rename(row), { disabled: !row || row.away }),
    menuSeparator(), item(layoutSwitch.title, () => layoutSwitch.click()),
    item(t('terminal.putBack'), () => choose(focused), { disabled: !focused }),
    rowActions.end(row, item),
  ], menuOptions);
  const icons = terminalIconStack({ max: RECENT_TERMINALS });
  const switchLabel = t('terminal.portrait.switchTerminal');
  const switchButton = h('button', { class: 'btn text plain terminal-portrait-switch', type: 'button', 'data-keyboard-focus': true,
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
  const linkStatus = h('span', { class: 'tool-link-status', role: 'status' });
  const header = pageBar({ class: 'terminal-portrait-title', leading: barBack(back), title: identity, trailing: [linkStatus, switcher.el, menu.el] });
  const bar = new FloatingBar({ el: header, panelOpen: () => !!hasMenu() });
  for (const dropdown of [menu, switcher]) dropdown.el.querySelector('[role="menu"]').addEventListener('beforetoggle', (event) => {
    if (event.newState === 'closed') bar.hideSoon(1500);
  });
  root.append(home.el, overview.el, header, bar.tab);
  signal.addEventListener('abort', () => { bar.destroy(); home.destroy(); }, { once: true });
  root.querySelector('#pane-area').addEventListener('pointerdown', (e) => {
    if (page === 'terminal' && !hasMenu() && !header.contains(document.activeElement) &&
        !e.target.closest('button, input, .compose-box')) bar.hide();
  }, { signal });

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
    const entered = terminal && header.hidden;
    header.hidden = bar.tab.hidden = !terminal;
    if (terminal) {
      const host = computerOf(row);
      drawLinkStatus(linkStatus, host, () => source.link(host.id).retry());
      const group = groupOf(row);
      identity.replaceChildren(programIcon(row), h('span', {},
        h('bdi', { class: 'tip-text' }, titleOf(row)),
        host && h('small', { class: 'tip-text' }, group && group.name + ' · ', svg(computerIcon(host)), host.name)));
      const rows = switchRows();
      switcher.el.hidden = !rows.length;
      icons.update(rows.map((entry) => iconOf(entry)));
      switcher.refresh();
      menu.refresh();
      if (entered) bar.show();
    } else switcher.close();
    const active = !files.openPanel && (!portrait || terminal);
    input.focus(focused, { active });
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
    if (page === 'home' || page === 'activity') fromActivity = page === 'activity';
    page = 'terminal';
  }

  function returnHome() {
    page = fromActivity ? 'activity' : 'home';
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
      case 'menu': closeDropdown(); local?.interaction?.closeMenu(); bar.hideSoon(1500); break;
      case 'keyboard': input.closeKeyboard(); break;
      case 'files': files.hide(); refresh(); break;
      case 'overview': page = 'terminal'; getWorkspace().render(); refresh(); break;
      case 'terminal': returnHome(); break;
      case 'search': home.closeSearch(); break;
      case 'activity': page = 'home'; refresh(); break;
      case 'computers': close(); return false;
    }
    return true;
  }

  header.hidden = bar.tab.hidden = true;
  return { back, refresh, choose, opening,
    findTerminal() {
      closeDropdown();
      page = 'home';
      if (files.openPanel) files.hide();
      getWorkspace().render();
      refresh();
      home.openSearch();
    },
    paneTree: (tree, focus) => !isPortrait() ? tree : page === 'terminal' ? focus : undefined,
    focus(selection) {
      const previous = focused;
      ({ pane: focused, row } = selection);
      if (row && row.id !== recent[0]) recent = [row.id, ...recent.filter((id) => id !== row.id)];
      if (previous && !focused && (page === 'overview' || page === 'terminal')) page = fromActivity ? 'activity' : 'home';
      if (isPortrait()) trim();
      refresh();
    },
    layoutChanged() {
      if (isPortrait() && focused) {
        fromActivity = page === 'activity';
        page = 'terminal';
      }
      closeDropdown();
    },
  };
}
