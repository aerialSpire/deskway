import { $app, byId as $, copyText, h, ICONS, spinner, svg, visibleArea } from '../dom.js';
import { CONTROLLER_MAC, standalone, store, windowControlsOverlay } from '../env.js';
import { dialog, gotIt, nameDialog } from '../dialogs.js';
import { t } from '../i18n.js';
import { observeDevices, ownWindowHistory, setView, state } from '../state.js';
import { openComputerWindow, pageUrl } from '../windows.js';
import { connectionDeps } from '../session/connection-deps.js';
import { WorkspaceAccessCard } from '../session/workspace-access.js';
import { terminalUrl } from '../session/terminal-interaction.js';
import { terminalPath, terminalPathActions } from '../session/terminal-path.js';
import { noteButton, noteCard } from '../session/progress.js';
import { shellWorkspace } from '../shell/workspace.js';
import { shellView } from '../shell/view.js';
import { paneTitle } from '../shell/title.js';
import { terminalNumber } from '../shell/card.js';
import { menuSeparator } from '../views/menu.js';
import { noDesktop } from '../views/common.js';
import { Computers } from './computers.js';
import { firstLayout, sidebarScope, terminalComputer } from './layout.js';
import { terminalId } from './terminal-ids.js';
import { computerIcon, computerPicker, computerState, computerTag, labelComputerTag } from './picker.js';
import { terminalFiles } from './files.js';
import { terminalSettings } from './settings.js';
import { terminalInput } from './input.js';
import { portraitPages } from './portrait/page.js';
import { titleOf } from './portrait/controls.js';

let mounted;
const stylesheets = ['../../shell.css', '../../vendor/xterm.css'];
const reserved = /^(?:Ctrl\+(?:Tab|Digit[0-9]|Equal|Minus|Shift\+(?:Tab|Key[BCTW]|PageUp|PageDown))|Meta\+(?:Digit[0-9]|Key[DTW]|Equal|Minus|Comma|Shift\+(?:BracketLeft|BracketRight|KeyD))|Alt\+(?:ArrowLeft|ArrowRight|F4|Meta\+KeyW))$/;

function closeTool() {
  if (window.opener) window.close();
  else location.replace(pageUrl());
}

export function closeTerminals() {
  mounted?.destroy();
  mounted = undefined;
}

export async function showTerminals() {
  setView('terminals');
  const account = state.me.user;
  const links = stylesheets.map((href) => h('link', { rel: 'stylesheet', href: new URL(href, import.meta.url) }));
  const ready = Promise.all(links.map((el) => new Promise((resolve, reject) => {
    el.onload = resolve;
    el.onerror = reject;
  })));
  document.head.append(...links);
  try {
    await ready;
    if (state.view === 'terminals' && state.me?.user === account) {
      mounted = mountTerminals({ account, observe: observeDevices, deps: connectionDeps() });
      mounted.signal.addEventListener('abort', () => links.forEach((el) => el.remove()), { once: true });
    } else links.forEach((el) => el.remove());
  } catch {
    links.forEach((el) => el.remove());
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
  const folded = new Set(Array.isArray(saved?.folded) ? saved.folded : []);
  const save = () => store.set(key, JSON.stringify({ workspace: layoutState, computer: selection, filesWidth, folded: [...folded] }));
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
  if (CONTROLLER_MAC) root.dataset.mac = '';
  $app.replaceChildren(root);
  const brand = h('div', { class: 'brand shell-brand' }, svg(ICONS.mark), 'Deskway');
  const dragSpace = h('span', { class: 'shell-drag-space', 'aria-hidden': 'true' });
  const captionLine = h('span', { class: 'shell-caption-line', 'aria-hidden': 'true' },
    h('span', { class: 'glow' }), h('span', { class: 'line' }));
  const titleBar = h('header', { class: 'hbar' }, brand, dragSpace, captionLine);
  root.append(titleBar);
  const settings = terminalSettings(source);
  shellView({ bar: titleBar, afterTabs: dragSpace, afterSettings: captionLine, settingsRows: settings.rows, root });
  const getComputer = (id) => source.computers.find((computer) => computer.id === id);
  const files = terminalFiles({ source, root, signal, computer: getComputer, width: () => filesWidth, saveWidth: (width) => { filesWidth = width; save(); },
    changed: () => portrait.refresh() });
  const input = terminalInput({ root, source, files, workspace: () => workspace, signal });
  const portrait = portraitPages({ root, source, files, getWorkspace: () => workspace,
    input, folded, save, close: closeTool, rowActions: { view: viewItems, end: endItem }, rename, signal });
  input.button.classList.add('terminal-tool-keyboard');
  titleBar.append(input.button);
  const emptyAccess = new WorkspaceAccessCard({ id: 'terminal-tool', unlock: (password) => source.link(selection).unlock(password) });
  $('pane-area').append(emptyAccess.el);
  const withReady = () => source.computers.map(({ id, state }) => ({
    id, ready: state.state === 'ready' && !!source.link(id)?.channel?.snapshot,
  }));
  let focus;
  const targetComputer = (request) => terminalComputer({ ...request, scope: selection, computers: withReady() });
  const picker = computerPicker({
    source, scope: () => selection, focused: () => focus?.computer, target: () => targetComputer({ pane: focus }),
    choose(id) {
      selection = id;
      if (id && getComputer(id)?.state.state === 'unavailable') source.link(id)?.retry();
      save();
      refresh();
    },
    select: (row) => workspace.selectTerminal(row),
    start: (computer) => workspace.startTerminal(computer),
  });
  brand.after(picker.el);

  const chrome = { close: closeTool, hitRegions: alignTabs };
  const rail = $('tab-rail');
  const sidebar = $('group-sidebar');
  const focusStyle = () => root.toggleAttribute('data-window-focused', document.hasFocus());
  focusStyle();
  window.addEventListener('focus', focusStyle, { signal });
  window.addEventListener('blur', focusStyle, { signal });
  const titleStyle = () => {
    root.dataset.tabStyle = windowControlsOverlay.matches ? 'window' : 'capsule';
    alignTabs();
  };
  function alignTabs() {
    const align = windowControlsOverlay.matches && !sidebar.hidden;
    const previous = parseFloat(rail.style.marginLeft) || 0;
    const offset = align ? Math.max(0, Math.round(sidebar.getBoundingClientRect().right - rail.getBoundingClientRect().left + previous)) : 0;
    rail.classList.toggle('sidebar-aligned', offset > 0);
    rail.style.marginLeft = offset + 'px';
  }
  titleStyle();
  const barSize = new ResizeObserver(() => { alignTabs(); workspace.refreshTabs(); });
  barSize.observe(titleBar);
  barSize.observe(sidebar);

  const isReady = (row) => !!row && !row.away && getComputer(row.computer)?.state.state === 'ready';
  const note = (key) => files.notify(t(key));
  function desktop(row) {
    const d = state.devices.find(({ id }) => id === row.computer);
    if (d) openComputerWindow(d, { refused: () => gotIt(t('terminal.windowBlocked')) });
  }

  function rename(row) {
    if (isReady(row)) nameDialog(t('terminal.rename_pane'), t('terminal.rename_pane'), titleOf(row),
      (name) => source.rename(row.id, name), { maxLength: 64 });
  }

  function endItem(row, item) {
    return item(t('terminal.end_terminal'), () => {
      dialog(t('terminal.window_close_title', { id: row.number }), t('terminal.window_close_detail'), [
        { label: t('common.cancel') },
        { label: t('terminal.end_terminal'), primary: true, danger: true, run: async () => {
          if (!await source.end(row.id)) note('terminal.close_failed');
        } },
      ]);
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
    releaseOnClose: true, adoptTerminals: false, targetComputer,
    initialLayout: (rows) => source.listed && firstLayout(input.orientation === 'portrait' ? [] : rows),
    focusChanged({ row, pane }) {
      portrait.focus({ row, pane });
      focus = row;
      const link = source.link(selection);
      const locked = !row && link?.state.state === 'locked';
      emptyAccess.show(locked ? link.channel.access : null, locked);
      picker.refresh();
    },
    canOpen: (pane) => !!targetComputer({ pane }),
    canFocus: () => !root.querySelector('.menu:not([hidden]), .workspace-access:not([hidden]) :focus'),
    tabTitle: (row) => windowControlsOverlay.matches ? null : {
      name: paneTitle(row, 'program').text || row.shell || terminalNumber(row),
      folder: row.cwd?.split(/[/\\]/).filter(Boolean).at(-1),
    },
    // Every computer counts its terminals from 1, so a number alone names only the chosen computer's.
    tabNumber(row) {
      const name = row.computer !== selection && source.computers.length > 1 && getComputer(row.computer)?.name;
      return (name ? name + ' ' : '') + terminalNumber(row);
    },
    sidebar: {
      computer: () => targetComputer({ pane: focus }),
      ungrouped: (computer) => terminalId(computer, source.link(computer)?.channel?.snapshot?.epoch ?? '', 'other'),
      partitions: (rows, groups) => sidebarScope(selection, source.computers, rows, groups).map((partition) => ({
        ...partition, heading: selection === null ? (el, expanded) => {
          const computer = getComputer(partition.id);
          el.replaceChildren(...[svg(computerIcon(computer)), expanded && h('bdi', {}, computer.name),
            expanded && computer.state.state !== 'ready' && h('small', {}, computerState(computer.state))].filter(Boolean));
          el.title = computer.name;
        } : null,
      })),
    },
    text: {
      take: (row) => [t('terminal.window_take_title', { id: row.number }),
        t('terminal.window_take_detail', { device: row.name }), t('terminal.window_take')],
    },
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
      if (!pane.accessCard) {
        pane.accessCard = new WorkspaceAccessCard({ id: pane.id, unlock: (password) => link.unlock(password) });
        pane.awayText = h('span');
        pane.awayNote = noteCard('shell-away-note', spinner(), pane.awayText,
          noteButton({ onclick: () => link.retry() }, t('terminal.retryNow')));
        pane.awayLayer = h('div', { class: 'shell-away' }, pane.awayNote);
        pane.screen.after(pane.accessCard.el, pane.awayLayer);
      }
      const locked = link.state.state === 'locked';
      pane.accessCard.show(locked ? link.channel.access : null, locked);
      const away = row?.away ?? link.state.state !== 'ready';
      pane.awayLayer.hidden = !away || locked;
      pane.el.toggleAttribute('data-away', away && !locked);
      pane.awayText.textContent = t('terminal.computerAway', { name: link.device.name });
      return locked || away;
    },
    // A program on another computer asks before it writes to this device's clipboard.
    programCopy: ({ terminal }, text) => files.clipboardOffer(terminal.link, terminal.number, text),
    paneTree: portrait.paneTree,
    chooseTerminal(pane) {
      if (input.orientation === 'portrait') portrait.choose(pane);
      else {
        workspace.release(pane);
        picker.el.querySelector('button').click();
      }
    },
    paneCreated: input.create,
    paneMounted: input.mount,
    paneRemoved(pane) {
      portrait.remember(pane);
      input.remove(pane);
      pane.accessCard?.destroy();
    },
  } });

  function refresh() {
    if (source.loaded && selection !== null && !getComputer(selection)) { selection = null; save(); }
    workspace.refresh();
    files.refresh();
    portrait.refresh();
    picker.refresh();
    alignTabs();
  }

  let viewportWidth;
  function viewport() {
    const { h, y } = visibleArea();
    root.style.setProperty('--tool-visible-height', `${h}px`);
    root.style.setProperty('--tool-visible-top', `${y}px`);
    const width = document.documentElement.clientWidth;
    // A text field can shorten the visual viewport without rotating the window.
    if (width !== viewportWidth || !document.activeElement?.matches('input, textarea')) {
      portrait.orient(input.orientation === 'portrait');
      viewportWidth = width;
    }
    input.layout();
  }
  workspace.initialize();
  viewport();
  window.addEventListener('resize', viewport, { signal });
  window.visualViewport?.addEventListener('resize', viewport, { signal });
  window.visualViewport?.addEventListener('scroll', viewport, { signal });
  navigator.virtualKeyboard?.addEventListener('geometrychange', viewport, { signal });
  ownWindowHistory('terminal-tool', portrait.back, signal);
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
