import { $app } from '../page-roots.js';
import { byId as $, copyText, h, svg, visibleArea } from '../dom.js';
import { computerIcon, ICONS, spinner } from '../ui/controls.js';
import { choiceDialog } from '../ui/choice-dialog.js';
import { CONTROLLER_MAC, orientation, singleWindowApp, standalone, store, tabStore, windowControlsOverlay } from '../env.js';
import { gotIt, nameDialog } from '../views/page-dialogs.js';
import { t } from '../i18n.js';
import { observeDevices, ownWindowHistory, setView, state } from '../state.js';
import { openComputerWindow, pageUrl, sameWindowEntry } from '../windows.js';
import { connectionDeps } from '../session/connection-deps.js';
import { WorkspaceAccessCard } from '../ui/terminal/workspace-access.js';
import { terminalUrl } from '../ui/terminal/terminal-interaction.js';
import { foldedIds } from '../ui/terminal/terminal-groups.js';
import { terminalPath, terminalPathActions } from '../ui/terminal/terminal-path.js';
import { noteButton, noteCard } from '../ui/progress.js';
import { shellWorkspace } from '../ui/terminal/shell/workspace.js';
import { endTerminalQuestion, shellView, takeQuestion } from '../ui/terminal/shell/view.js';
import { alignTabs } from '../ui/terminal/shell/tabs.js';
import { terminalNumber, terminalTitle } from '../ui/terminal/shell/card.js';
import { menuSeparator } from '../ui/menu.js';
import { noDesktop } from '../views/common.js';
import { Computers } from './computers.js';
import { firstLayout, sidebarScope, terminalTargets } from './layout.js';
import { computerPicker, computerState, computerTag, labelComputerTag } from './picker.js';
import { terminalFiles } from './files.js';
import { terminalSettings } from './settings.js';
import { terminalInput } from './input.js';
import { portraitPages } from './portrait/page.js';

let mounted;
const guard = 'terminal-tool';
const layoutKey = 'deskway.terminals.layout';
const layoutIcons = { landscape: ICONS.layoutLandscape, portrait: ICONS.layoutPortrait };
const reserved = /^(?:Ctrl\+(?:Tab|Digit[0-9]|Equal|Minus|Shift\+(?:Tab|Key[BCTW]|PageUp|PageDown))|Meta\+(?:Digit[0-9]|Key[DTW]|Equal|Minus|Comma|Shift\+(?:BracketLeft|BracketRight|KeyD))|Alt\+(?:ArrowLeft|ArrowRight|F4|Meta\+KeyW))$/;

function closeTool() {
  // The tool's button still has the guard above its launch entry. Browser Back already popped it.
  if (sameWindowEntry()) history.go(history.state?.deskway === guard ? -2 : -1);
  else if (!singleWindowApp() && window.opener) window.close();
  else location.replace(pageUrl());
}

export function closeTerminals() {
  mounted?.destroy();
  mounted = undefined;
}

export async function showTerminals() {
  setView('terminals');
  const account = state.me.user;
  const stylesheet = h('link', { rel: 'stylesheet', href: new URL('../../vendor/xterm.css', import.meta.url) });
  const ready = new Promise((resolve, reject) => {
    stylesheet.onload = resolve;
    stylesheet.onerror = reject;
  });
  document.head.append(stylesheet);
  try {
    await ready;
    if (state.view === 'terminals' && state.me?.user === account) {
      mounted = mountTerminals({ account, observe: observeDevices, deps: connectionDeps() });
      mounted.signal.addEventListener('abort', () => stylesheet.remove(), { once: true });
    } else stylesheet.remove();
  } catch {
    stylesheet.remove();
    if (state.view === 'terminals') $app.replaceChildren(h('button', { class: 'btn', type: 'button',
      onclick: () => location.reload() }, t('common.retry')));
  }
}

export function mountTerminals({ account, observe, deps }) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const key = 'deskway.terminals.' + account;
  let saved;
  try { saved = JSON.parse(store.get(key)); } catch { /* Invalid saved state opens a fresh layout. */ }
  let selection = typeof saved?.computer === 'string' ? saved.computer : null;
  let filesWidth = Number.isFinite(saved?.filesWidth) ? saved.filesWidth : null;
  let layoutState = saved?.workspace?.version === 1 ? saved.workspace : undefined;
  const folded = foldedIds(saved?.folded);
  const save = () => store.set(key, JSON.stringify({ workspace: layoutState, computer: selection, filesWidth, folded }));
  const source = new Computers({ deps, observeDevices: observe, onOffer: (link, message) => files.fileOffer(link, message) });
  if (Array.isArray(layoutState?.layout?.tabs)) {
    const ids = [];
    function retain(tree) {
      if (typeof tree === 'string') ids.push(tree);
      else if (tree && typeof tree === 'object') { retain(tree.first); retain(tree.second); }
    }
    for (const { tree } of layoutState.layout.tabs) retain(tree);
    source.retain(ids);
  }
  const root = h('div', { class: 'terminal-tool', 'data-terminal-tool': '' });
  // A window opened with an opener can inherit its session storage. Only a returning tool uses it.
  const savedLayout = (sameWindowEntry() || history.state?.deskway === guard) && tabStore.get(layoutKey);
  root.dataset.layout = savedLayout === 'portrait' || savedLayout === 'landscape' ? savedLayout : orientation();
  const toolLayout = () => root.dataset.layout;
  const isPortrait = () => toolLayout() === 'portrait';
  tabStore.set(layoutKey, toolLayout());
  if (CONTROLLER_MAC) root.dataset.mac = '';
  $app.replaceChildren(root);
  const brand = h('div', { class: 'shell-brand' }, svg(ICONS.mark), 'Deskway');
  const dragSpace = h('span', { class: 'shell-drag-space', 'aria-hidden': 'true' });
  const captionLine = h('span', { class: 'shell-caption-line', 'aria-hidden': 'true' },
    h('span', { class: 'glow' }), h('span', { class: 'line' }));
  const titleBar = h('header', { class: 'hbar' }, brand, dragSpace, captionLine);
  root.append(titleBar);
  const flip = () => selectLayout(isPortrait() ? 'landscape' : 'portrait');
  const landscapeSwitch = h('button', { class: 'btn icon compact', type: 'button', 'data-layout-switch': '', onclick: flip });
  const portraitSwitch = h('button', { class: 'btn text icon plain capsule', type: 'button', 'data-layout-switch': '', onclick: flip });
  function labelSwitches() {
    const next = isPortrait() ? 'landscape' : 'portrait';
    const label = t('terminal.layout.switch.' + next);
    for (const button of [landscapeSwitch, portraitSwitch]) {
      button.replaceChildren(svg(layoutIcons[next]));
      button.setAttribute('aria-label', label);
      button.title = label;
    }
  }
  labelSwitches();
  const settings = terminalSettings({ source, layout: toolLayout, selectLayout });
  shellView({ bar: titleBar, afterTabs: dragSpace, afterSettings: captionLine,
    settingsRows: settings.rows, settingsWarnings: { before: settings.warnings }, root });
  $('gear').before(landscapeSwitch);
  const getComputer = (id) => source.computers.find((computer) => computer.id === id);
  const files = terminalFiles({ source, root, signal, isPortrait, computer: getComputer, width: () => filesWidth, saveWidth: (width) => { filesWidth = width; save(); },
    changed: () => portrait.refresh() });
  const input = terminalInput({ root, source, files, orientation: toolLayout, workspace: () => workspace, signal });
  const portrait = portraitPages({ root, source, files, getWorkspace: () => workspace,
    input, isPortrait, layoutSwitch: portraitSwitch, folded, save, close: closeTool, rowActions: { view: viewItems, end: endItem }, rename, signal });
  input.button.classList.add('terminal-tool-keyboard');
  titleBar.append(input.button);
  const emptyAccess = new WorkspaceAccessCard({ id: 'terminal-tool', unlock: (password) => source.link(selection).unlock(password) });
  $('pane-area').append(emptyAccess.el);
  const choice = choiceDialog(root, { id: 'terminal-computer-dialog', cancelLabel: t('common.cancel'), signal });
  const targets = (request) => terminalTargets({ ...request, scope: selection, computers: source.computers });
  const canOpen = () => targets().length > 0;
  let focus;
  function chooseComputer({ computer, group, pane = focus, creatingGroup = false, run }) {
    if (choice.open) return;
    const available = targets({ computer, group });
    if (available.length < 2) {
      if (available.length) run(available[0].id);
      return;
    }
    void choice.choose({
      heading: t(creatingGroup ? 'terminal.groupCreate' : 'terminal.window_new'),
      line: t('terminal.chooseComputer'),
      initialFocus: pane?.computer,
      rows: () => targets().map((item) => ({
        id: item.id, name: item.name, icon: computerIcon(item),
      })),
    }).then((id) => {
      if (id === undefined || signal.aborted) return;
      if (targets({ computer: id }).length) run(id);
      else note(creatingGroup ? 'terminal.groupFailed' : 'terminal.start_failed');
    });
  }
  const picker = computerPicker({
    source, scope: () => selection, focused: () => focus?.computer, canOpen,
    lastShown: (id) => layoutState?.lastShown?.[id],
    choose(id) {
      selection = id;
      if (id && getComputer(id)?.state.state === 'unavailable') source.link(id)?.retry();
      save();
      refresh();
    },
    select: (row) => workspace.selectTerminal(row),
    start: () => workspace.startTerminal(),
  });
  brand.after(picker.el);

  const rail = $('tab-rail');
  const sidebar = $('group-sidebar');
  const align = () => alignTabs(rail, sidebar, windowControlsOverlay.matches);
  const chrome = { close: closeTool, hitRegions: align };
  const focusStyle = () => root.toggleAttribute('data-window-focused', document.hasFocus());
  focusStyle();
  window.addEventListener('focus', focusStyle, { signal });
  window.addEventListener('blur', focusStyle, { signal });
  const titleStyle = () => {
    root.dataset.tabStyle = windowControlsOverlay.matches ? 'window' : 'capsule';
    align();
  };
  titleStyle();
  const barSize = new ResizeObserver(() => { align(); workspace.refreshTabs(); });
  barSize.observe(titleBar);
  barSize.observe(sidebar);

  const isReady = (row) => !!row && !row.away && getComputer(row.computer)?.state.state === 'ready';
  const note = (key) => files.notify(t(key));
  function desktop(row) {
    const d = state.devices.find(({ id }) => id === row.computer);
    if (d) openComputerWindow(d, { refused: () => gotIt(t('terminal.windowBlocked')) });
  }

  function rename(row) {
    if (isReady(row)) nameDialog(t('terminal.rename_pane'), t('terminal.rename_pane'), terminalTitle(row),
      (name) => source.rename(row.id, name), { maxLength: 64 });
  }

  function endItem(row, item) {
    return item(t('terminal.end_terminal'), () => {
      workspace.ask(...endTerminalQuestion(row), async () => {
        if (!await source.end(row.id)) note('terminal.close_failed');
      }, true);
    }, { danger: true, disabled: !isReady(row) || !row?.closable });
  }

  function viewItems(row, item) {
    const d = state.devices.find(({ id }) => id === row?.computer);
    return [
      item(t('terminal.viewFiles'), () => files.open(row), { disabled: !isReady(row) }),
      item(t('terminal.viewDesktop'), () => desktop(row), { disabled: !d || noDesktop(d) }),
    ];
  }

  function terminalItems(row, item, pane, release) {
    if (!row) return [];
    const [viewFiles, viewDesktop] = viewItems(row, item);
    return [menuSeparator(), viewDesktop, viewFiles, menuSeparator(),
      pane?.terminal.attached ? item(t('terminal.putBack'), release) : null, endItem(row, item)];
  }

  const paneLayers = new WeakMap();
  const workspace = shellWorkspace({ source, env: {
    chrome, root, settings, fonts: [], mac: CONTROLLER_MAC, webgl: true,
    restore: () => layoutState, save: (value) => { layoutState = value; save(); },
    copy: async (text) => { if (!await copyText(text)) note('clip.denied'); },
    paste: async (_terminal, insert) => {
      try { insert(await navigator.clipboard.readText()); } catch { note('clip.denied'); }
    },
    openLink: (url) => { if (terminalUrl(url.href)) window.open(url.href, '_blank', 'noopener,noreferrer'); },
    shortcutWorks: (binding) => standalone() || !reserved.test(binding ?? ''),
    acceptShortcut: (target) => !target.closest?.('input, textarea:not(.xterm-helper-textarea), [contenteditable="true"]'),
    releaseOnClose: true, adoptTerminals: false, chooseComputer,
    initialLayout: (rows) => source.listed && firstLayout(isPortrait() ? [] : rows),
    focusChanged({ row, pane }) {
      portrait.focus({ row, pane });
      focus = row;
      const link = source.link(selection);
      const locked = !row && link?.state.state === 'locked';
      emptyAccess.show(locked ? link.channel.access : null, locked);
      picker.refresh();
    },
    canOpen,
    canFocus: () => !root.querySelector('.menu:not([hidden]), .workspace-access:not([hidden]) :focus'),
    tabTitle: (row) => windowControlsOverlay.matches ? null : {
      name: terminalTitle(row),
      folder: row.cwd?.split(/[/\\]/).filter(Boolean).at(-1),
    },
    // Every computer counts its terminals from 1, so a number alone names only the chosen computer's.
    tabNumber(row) {
      const name = row.computer !== selection && source.computers.length > 1 && getComputer(row.computer)?.name;
      return (name ? name + ' ' : '') + terminalNumber(row);
    },
    sidebar: {
      canCreate: canOpen,
      chooseComputer: (run) => chooseComputer({ creatingGroup: true, run }),
      partitions: (rows, groups) => sidebarScope(selection, source.computers, rows, groups).map((partition) => ({
        ...partition, heading: selection === null ? (el, expanded) => {
          const computer = getComputer(partition.id);
          el.replaceChildren(...[svg(computerIcon(computer)), expanded && h('bdi', {}, computer.name),
            expanded && computer.state.state !== 'ready' && h('small', {}, computerState(computer.state))].filter(Boolean));
          el.title = computer.name;
        } : null,
      })),
    },
    text: { take: takeQuestion },
    terminalItems,
    selectionItems(pane, item) {
      const row = source.rows.find(({ id }) => id === pane.id);
      const path = terminalPath(pane.term.getSelection());
      return path && isReady(row) ? [...terminalPathActions.map(([action, label]) =>
        item(t(label), () => files.usePath(row, action, path))), menuSeparator()] : [];
    },
    computerTag,
    labelComputer: (tag, row) => labelComputerTag(tag, getComputer(row?.computer)),
    updatePane(pane, row) {
      const link = pane.terminal.link;
      if (!link) return;
      if (!paneLayers.has(pane)) {
        const card = new WorkspaceAccessCard({ id: pane.id, unlock: (password) => link.unlock(password) });
        const text = h('span');
        const note = noteCard('shell-away-note', spinner(), text,
          noteButton({ onclick: () => link.retry() }, t('terminal.retryNow')));
        const layer = h('div', { class: 'shell-away' }, note);
        pane.insertLayers(card.el, layer);
        paneLayers.set(pane, { card, text, layer });
      }
      const { card, text, layer } = paneLayers.get(pane);
      const locked = link.state.state === 'locked';
      card.show(locked ? link.channel.access : null, locked);
      const away = row?.away ?? link.state.state !== 'ready';
      layer.hidden = !away || locked;
      pane.el.toggleAttribute('data-away', away && !locked);
      text.textContent = t('terminal.computerAway', { name: link.device.name });
      return locked || away;
    },
    // A program on another computer asks before it writes to this device's clipboard.
    programCopy: ({ terminal }, text) => files.clipboardOffer(terminal.link, terminal.number, text),
    paneTree: portrait.paneTree,
    chooseTerminal(pane) {
      if (isPortrait()) portrait.choose(pane);
      else {
        workspace.release(pane);
        picker.el.querySelector('button').click();
      }
    },
    paneCreated(pane, actions) {
      if (pane.provisional) portrait.opening();
      return input.create(pane, actions);
    },
    paneMounted: input.mount,
    paneRemoved(pane) {
      portrait.remember(pane);
      input.remove(pane);
      paneLayers.get(pane)?.card.destroy();
    },
  } });

  function refresh() {
    if (source.loaded && selection !== null && !getComputer(selection)) { selection = null; save(); }
    workspace.refresh();
    files.refresh();
    portrait.refresh();
    picker.refresh();
    choice.refresh();
    align();
  }

  function selectLayout(next) {
    if (next === toolLayout()) return;
    const fromSwitch = document.activeElement?.matches('[data-layout-switch]');
    root.dataset.layout = next;
    tabStore.set(layoutKey, next);
    labelSwitches();
    settings.layoutChanged();
    files.layoutChanged();
    portrait.layoutChanged();
    workspace.render();
    if (fromSwitch) {
      const button = isPortrait() ? portraitSwitch : landscapeSwitch;
      if (button.getClientRects().length) button.focus({ preventScroll: true });
      else $('pane-area').focus({ preventScroll: true });
    }
  }

  function viewport() {
    const { h, y } = visibleArea();
    root.style.setProperty('--tool-visible-height', `${h}px`);
    root.style.setProperty('--tool-visible-top', `${y}px`);
    input.layout();
  }
  workspace.initialize();
  viewport();
  window.addEventListener('resize', viewport, { signal });
  window.visualViewport?.addEventListener('resize', viewport, { signal });
  window.visualViewport?.addEventListener('scroll', viewport, { signal });
  navigator.virtualKeyboard?.addEventListener('geometrychange', viewport, { signal });
  ownWindowHistory(guard, portrait.back, signal);
  source.onChange(refresh);
  source.start();
  windowControlsOverlay.addEventListener('change', () => { titleStyle(); workspace.relabel(); }, { signal });
  window.addEventListener('pagehide', () => {
    workspace.checkpoint();
    source.onChange(undefined);
    source.stop();
  }, { signal });
  document.title = t('terminal.label') + ' · Deskway';

  return { signal, destroy() {
    lifetime.abort();
    barSize.disconnect();
    source.onChange(undefined);
    workspace.destroy();
    emptyAccess.destroy();
    files.destroy();
    source.stop();
    root.remove();
    document.body.classList.remove('shell-view');
    document.title = 'Deskway';
  } };
}
