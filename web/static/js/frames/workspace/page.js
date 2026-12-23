import { retryClient } from '../../client.js';
import { copyToClipboard } from '../../ui/clipboard.js';
import { $app } from '../../core/page-roots.js';
import { byId as $, h, svg, visibleArea } from '../../core/dom.js';
import { deviceIcon, ICONS } from '../../ui/controls.js';
import { choiceDialog } from '../../ui/choice-dialog.js';
import { CONTROLLER_MAC, standalone, windowControlsOverlay } from '../../core/env.js';
import { nameDialog } from '../../ui/page-dialogs.js';
import { applyTexts, currentLang, t } from '../../core/i18n.js';
import { backTo, navigate, ownWindowHistory, registerPage, rememberView, state, terminalToolGuard } from '../app/state.js';
import { WorkspaceAccessCard } from '../../ui/terminal/workspace-access.js';
import { foldedIds } from '../../ui/terminal/terminal-groups.js';
import { terminalPath, terminalPathActions } from '../../ui/terminal/terminal-path.js';
import { shellWorkspace } from '../../ui/terminal/shell/workspace.js';
import { endTerminalQuestion, shellView } from '../../ui/terminal/shell/view.js';
import { alignTabs } from '../../ui/terminal/shell/tabs.js';
import { terminalFolder, terminalNumber, terminalTitle } from '../../ui/terminal/shell/card.js';
import { moveChild } from '../../ui/dom-update.js';
import { closeDropdown, menuSeparator } from '../../ui/menu.js';
import { appLayout, onLayout } from '../app/layout.js';
import { frameBar, stickTitle } from '../app/frame.js';
import { chooseLanguage, noDesktop, noWorkspace } from '../../pages/common.js';
import { workspaceViews } from './views.js';
import { needsAttention, toHandle } from '../../tools/ai/attention.js';
import { toolIcon, toolName } from './tools.js';
import { workspaceSidebar } from './sidebar.js';
import { listFilter, computerFilterButton } from './list-filter.js';
import { portraitBar } from './portrait-bar.js';
import { workspaceLayer } from './layer.js';
import { desktopPlace } from '../../tools/desktop/place.js';
import { terminalLinks } from '../../tools/terminal/links.js';
import { connectionStatus } from './connection.js';
import { cardWorkspace, readWorkspace, saveWorkspace, WORKSPACE_SIDEBAR_WIDTH } from './saved.js';
import { appliedTo } from '../../models/named-layouts.js';
import { movePlace, visitOver, workspaceTransition, placeKey, placeAt, restorePlace, scopeOf, TOOLS } from '../../models/place.js';
import { desktopTool } from '../../tools/desktop/tool.js';
import { filesTool } from '../../tools/files/tool.js';
import { deviceTool } from '../../tools/device/view.js';
import { DEVICE_TOOLS, deviceTools, isDeviceTool } from '../../models/device-tools.js';
import { isComputer } from '../../models/device-kind.js';
import { linkProblem } from './notice.js';
import { recentFolders } from '../../models/recent-folders.js';
import { pageComputers } from '../../session/computers.js';
import { supportsWorkspace } from '../../session/workspace-link.js';
import { computerState } from '../../ui/computer-status.js';
import { firstLayout, sidebarScope, terminalTargets } from '../../tools/terminal/layout.js';
import { computerHint, computerTag, labelComputerTag } from '../../ui/terminal/picker.js';
import { computerItems } from '../../pages/computer.js';
import { terminalFiles } from '../../tools/files/files.js';
import { terminalSettings } from '../../tools/terminal/settings.js';
import { terminalInput } from '../../tools/terminal/input.js';
import { portraitPages } from '../../tools/terminal/portrait/page.js';
import { headingAction, titleArea } from '../../ui/page-bar.js';
import { failedCard, waitingCard } from '../../ui/waiting.js';
import { toast } from '../../ui/toast.js';
import { terminalIdentity } from '../../models/terminal-ids.js';
import { reduceLayout } from '../../ui/terminal/shell/layout.js';
import { canOpenWindows, desktopUrl, onWindows, openCardWindow, openWindow, ownCard, ownComputer, ownDesktop, ownTerminals, separateDesktops } from '../app/windows.js';
import { singleView, viewFrame } from './view-frame.js';
import { arrived } from '../transition.js';

let mounted;
registerPage('terminals', drawWorkspace, () => mounted?.leave());
const reserved = /^(?:Ctrl\+(?:Tab|Digit[0-9]|Equal|Minus|Shift\+(?:Tab|Key[ABCTW]|PageUp|PageDown))|Meta\+(?:Digit[0-9]|Key[DTW]|Equal|Minus|Comma)|Shift\+Meta\+(?:BracketLeft|BracketRight|Key[DW])|Alt\+(?:ArrowLeft|ArrowRight|F4|Meta\+KeyW))$/;

// The settings page's content (pages/settings.js): the workspace's own settings, bound to its preferences. The
// workspace is made for it when needed, out of sight while another page shows; `shown` and `left` tell it.
export async function workspaceSettings() {
  await mounting;
  if (!mounted || mounted.signal.aborted) {
    mounting = mountWorkspace(undefined, { hidden: true }).finally(() => { mounting = undefined; });
    await mounting;
  }
  mounted?.settings.relabel();
  return mounted?.settings;
}

export function closeWorkspace() {
  mounted?.destroy();
  mounted = undefined;
}

// A named layout (frames/workspace/layouts.js) in place of the landscape tabs, once the workspace is there.
export function useLayout(named) { mounted?.useLayout?.(named); }

// Shows the workspace where `move` says (place.js), over the page that is open.
// `fromPage`: entered from a page outside the workspace, which Back from where it lands returns to.
export async function openWorkspace(move, { fromPage = false } = {}) {
  await mounting;
  if (ownDesktop) {
    if (!mounted) mounted = desktopWindow(pageComputers);
    return;
  }
  if (mounted && !mounted.signal.aborted) { if (move) mounted.move(move, { fromPage }); return; }
  mounting = mountWorkspace(move, { fromPage }).finally(() => { mounting = undefined; });
  await mounting;
}

// A computer window owns just one place. It never restores or saves the main workspace.
function desktopWindow(source) {
  const single = singleView();
  const root = h('main', { class: 'desktop-window' }, single.el);
  const device = () => state.devices.find(d => d.id === ownComputer);
  const place = desktopPlace({ source, slot: single.card,
    linkProblem: id => linkProblem(source.computers.find(d => d.id === id), device(), () => source.link(id).retry()),
    end() {
      closeWorkspace();
      window.close();
      if (!window.closed) location.replace(location.pathname);
    },
    instead: (id) => location.replace(desktopUrl(id)),
  });
  function refresh() {
    frameBar().relabel();
    place.refresh();
  }
  const stop = source.onChange(refresh);
  const resize = new ResizeObserver(() => place.remote?.layout());
  resize.observe(single.card);
  function attach() {
    $app.replaceChildren(root);
    frameBar().relabel();
    place.show(ownComputer);
  }
  attach();
  return { attach, leave: () => place.hide(), destroy() {
    stop();
    resize.disconnect();
    place.destroy();
    root.remove();
  } };
}

let mounting;
function drawWorkspace() {
  if (mounted && !mounted.signal?.aborted) mounted.attach();
}

async function mountWorkspace(move, { hidden = false, fromPage = false } = {}) {
  const account = state.me.user;
  const stylesheet = h('link', { rel: 'stylesheet', href: new URL('../../../vendor/xterm.css', import.meta.url) });
  const ready = new Promise((resolve, reject) => {
    stylesheet.onload = resolve;
    stylesheet.onerror = reject;
  });
  document.head.append(stylesheet);
  try { await ready; }
  catch {
    stylesheet.remove();
    if (state.view === 'terminals') $app.replaceChildren(failedCard(t('boot.startFailed'), () => retryClient()));
    return;
  }
  if ((!hidden && state.view !== 'terminals') || state.me?.user !== account) { stylesheet.remove(); return; }
  mounted = workspacePage({ account, source: pageComputers, move, hidden, fromPage });
  mounted.signal.addEventListener('abort', () => stylesheet.remove(), { once: true });
  if (hidden) mounted.leave();
}

function workspacePage({ account, source, move, hidden = false, fromPage = false }) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const saved = readWorkspace(account);
  let place = restorePlace(saved.place);
  let entry;
  const selection = () => scopeOf(place);
  let layoutState = saved.workspace;
  const folded = foldedIds(saved.folded);
  let expanded = saved.expanded ?? saved.unfolded?.[place.tool];
  let landscape = layoutState?.layout;
  let selectedComputers = saved.selectedComputers;
  let portraitLayout;
  const toolLayout = ownCard ? () => 'landscape' : appLayout.get;
  const isPortrait = () => toolLayout() === 'portrait';
  let portraitMode = isPortrait();
  const sidebarOpen = () => !$('group-sidebar').classList.contains('sidebar-compact');
  const save = () => saveWorkspace(account, { workspace: layoutState, place, expanded, folded, selectedComputers });
  // The terminals of a layout stay listed, away, until their computers say whether they still run: a restored pane
  // waits for its own terminal and never takes another.
  function retainLayout(layout) {
    if (!Array.isArray(layout?.tabs)) return;
    const ids = [];
    function retain(tree) {
      if (typeof tree === 'string') ids.push(tree);
      else if (tree && typeof tree === 'object') { retain(tree.first); retain(tree.second); }
    }
    for (const { tree } of layout.tabs) retain(tree);
    source.retain(ids);
  }
  retainLayout(layoutState?.layout);
  const root = h('div', { class: 'terminal-tool', 'data-terminal-tool': '' });
  // The layout is the client's (frames/app/layout.js); the workspace's styles read it on its root too.
  root.toggleAttribute('data-card-window', ownCard);
  // A filter edits the list. Leave a single computer's view without opening another.
  function showList() {
    if (!isPortrait()) {
      selectedComputers = filter.selection;
      save();
    }
    if (selection() !== null) go({ type: 'all' });
    else refresh();
  }
  const filter = listFilter({ computers: () => source.computers, changed: showList });
  if (!portraitMode) filter.restore(selectedComputers);
  function transition(event, options = {}) {
    const result = workspaceTransition({ place, entry, portrait: isPortrait(), shows: filter.shows, ...options }, event);
    if (!result.leave) {
      ({ place, entry } = result);
      if (isPortrait()) {
        if (result.origin) filter.restore(result.origin.filter);
        else if (result.filter !== undefined) filter.reset(result.filter);
      }
    }
    return result;
  }
  // A device's own tool is no place: the workspace opens where it was, with that view in it (openResource).
  const start = isDeviceTool(move?.tool) ? undefined : move;
  transition(start, { mounting: true, fromPage });
  root.dataset.layout = toolLayout();
  signal.addEventListener('abort', onLayout(() => { root.dataset.layout = toolLayout(); layoutChanged(); }), { once: true });
  $app.replaceChildren(root);
  // What the workspace places in the app bar's middle (frames/app/app-bar.js): kept here while another page shows.
  const barParts = h('div', { class: 'app-bar-parts' });
  const bar = frameBar();
  bar.place(barParts);
  const settings = terminalSettings({ source, layout: toolLayout, selectLayout: appLayout.select, relanguage: chooseLanguage });
  shellView({ bar: barParts, settingsRows: settings.rows, settingsWarnings: settings.warnings, root });
  const getComputer = (id) => source.computers.find((computer) => computer.id === id);
  const layer = workspaceLayer({ root, signal, changed: () => portrait.refresh() });
  function openedOn(device) {
    if (signal.aborted) return;
    toast(t('terminal.openedOn', { name: device.name }), 5000, {
      label: t('terminal.viewDesktop'), run: () => { if (!signal.aborted) desktopInLayer(device.id); },
    });
  }
  const files = terminalFiles({ source, root, signal, layer, center: bar.transfers,
    foreground: () => { if (state.view !== 'terminals') navigate('terminals'); }, go: (next) => go(next), computer: getComputer, showDesktop: (id) => desktopInLayer(id),
    terminals: { openedOn, openIn: (id, dir) => openTerminalIn(id, dir) },
    changed: () => {
      if (isPortrait()) { portrait.refresh(); tools[place.tool]?.refresh(); }
      else workspace.render();
    } });
  const links = terminalLinks({ root, source, files, openedOn, note: toast });
  // The terminal a press in a pane was in.
  const paneRow = (event) => source.rows.find(({ id }) => id === event?.target?.closest?.('.pane')?.dataset.paneId);
  const input = terminalInput({ account, root, source, files, links, orientation: toolLayout, workspace: () => workspace, signal });
  // Portrait: a list (the terminals, the screens, the drives, AI) or a standard page (a folder) stands under the app bar
  // with the workspace's title area: the way back, its name, its search and filter and how its computer is
  // reached. A leaf (a terminal, its overview, one computer's desktop) takes the whole screen with a bar of its own.
  const onBack = () => { if (!stepBack()) leaveForHome(); };
  const heading = titleArea({ onBack });
  heading.el.classList.add('workspace-heading');
  const headingButton = (icon, label, run) => headingAction(icon, label, { onclick: run });
  const searchButton = headingButton(ICONS.search, t('terminal.search'), () => portraitView?.search?.());
  const newTerminal = headingButton(ICONS.plus, t('terminal.window_new'), () => workspace.startTerminal());
  const filterMenu = computerFilterButton(filter,
    (item, heading, separator) => portraitView?.filter?.items(item, heading, separator) ?? []);
  const headingConnection = h('span', { class: 'connection-slot' });
  let portraitView;
  root.append(heading.el);
  const portraitTop = portraitBar({ back: onBack, items: desktopItems });
  root.append(portraitTop.el);
  // The bars are placed once all of them exist (placeConnection).
  let barsBuilt = false;
  const portrait = portraitPages({ root, source, computerFilter: filter, files, getWorkspace: () => workspace,
    input, isPortrait, covered: () => place.tool !== 'terminal' || !!layer.view, tell: (text) => toast(text, 2000), barChanged: () => { if (barsBuilt) { drawPortrait(); placeConnection(); } }, folded, save, entered: atEntry, onBack, rowActions: { view: terminalViews, end: endItem }, rename, signal });
  const connection = connectionStatus({ link: (id) => source.link(id), signal });
  // The link's one button stands in the bar in sight (placeConnection): here in landscape.
  const landscapeSlot = h('span', { class: 'connection-slot' }, connection.button);
  barParts.append(landscapeSlot);
  const emptyAccess = new WorkspaceAccessCard({ id: 'terminal-tool', unlock: (password) => source.link(selection()).unlock(password) });
  const inventoryWait = waitingCard(undefined, { over: true });
  $('pane-area').append(emptyAccess.el, inventoryWait);
  const choice = choiceDialog(root, { id: 'terminal-computer-dialog', cancelLabel: t('common.cancel'), signal });
  const targets = (request) => terminalTargets({ ...request, scope: workspace.byStatus ? null : selection(),
    computers: filter.shown().filter(({ id }) => supportsWorkspace(source.link(id).device)) });
  const canOpen = () => targets().length > 0;
  let focus, shownPane, releaseSelection, held;
  let lastTerminal = layoutState?.lastTerminal;
  function chooseComputer({ computer, group, pane = focus, creatingGroup = false, run }) {
    if (choice.open) return;
    const candidates = () => targets({ computer, group, creatingGroup });
    async function start({ id, status }) {
      // An on-demand link may need to connect first. A locked one prompts in the new pane.
      if (status.state === 'ready' || status.state === 'locked') return run(id);
      const release = source.use(id);
      try {
        const state = await source.link(id).settled(signal);
        if (signal.aborted) return;
        if (state === 'ready' || state === 'locked') run(id);
        else note('terminal.start_failed');
      } finally { release?.(); }
    }
    const available = candidates();
    if (available.length < 2) {
      if (available.length) start(available[0]);
      return;
    }
    void choice.choose({
      heading: t(creatingGroup ? 'terminal.groupCreate' : 'terminal.window_new'),
      line: t('terminal.chooseComputer'),
      initialFocus: pane?.computer,
      rows: () => candidates().map((item) => ({
        id: item.id, name: item.name, icon: deviceIcon(item),
      })),
    }).then((id) => {
      if (id === undefined || signal.aborted) return;
      const host = candidates().find(item => item.id === id);
      if (host) start(host);
      else note(creatingGroup ? 'terminal.groupFailed' : 'terminal.start_failed');
    });
  }
  // Finding a terminal in landscape is the sidebar's search, the computers' list beside the view: folded, the sidebar
  // opens for it.
  function searchSidebar() {
    if (!sidebarOpen()) { expanded = true; workspace.refresh(); }
    side.search.show();
  }

  const rail = $('tab-rail');
  const sidebar = $('group-sidebar');
  const align = () => {
    if (barParts.parentElement !== bar.slot) return;
    bar.align(isPortrait() ? 0 : sidebar.offsetWidth, !isPortrait() && !sidebarOpen());
    alignTabs(rail, sidebar, windowControlsOverlay.matches);
  };
  const chrome = { close: ownCard ? () => window.close() : leaveForHome, hitRegions: align };
  align();
  const barSize = new ResizeObserver(() => { align(); workspace.refreshTabs(); });
  barSize.observe(bar.el);
  barSize.observe(sidebar);
  // Switching tools can resize the strip without changing the bar or the sidebar.
  barSize.observe(rail);

  const isReady = (row) => !!row && !row.away && getComputer(row.computer)?.status.state === 'ready';
  const note = (key) => toast(t(key));

  function rename(row) {
    if (isReady(row)) nameDialog(t('terminal.rename_pane'), t('terminal.rename_pane'), terminalTitle(row),
      (name) => source.rename(row.id, name), { maxLength: 64 });
  }

  function endItem(row, item) {
    return item(t('terminal.end_terminal'), () => {
      workspace.ask(...endTerminalQuestion(row), async () => {
        if (!await workspace.endTerminal(row.id)) return note('terminal.close_failed');
        if (signal.aborted) return;
        // The shell only owns the active layout. Remove the same leaf from the parked one.
        const remove = { type: 'replace-pane', id: row.id, replacement: null };
        if (portraitMode && landscape) {
          landscape = reduceLayout(landscape, remove);
          layoutState = { ...layoutState, layout: landscape };
          save();
        } else if (!portraitMode && portraitLayout) portraitLayout = reduceLayout(portraitLayout, remove);
      }, { danger: true });
    }, { danger: true, disabled: !isReady(row) || !row?.closable });
  }

  // The tools that look into a device, in its menus.
  const deviceToolItems = (d, item) => deviceTools(d).map((tool) => item(toolName(tool), () => go({ type: 'open', tool, computer: d.id }),
    { leading: toolIcon(tool), disabled: !d.online || (isComputer(d) && noWorkspace(d)) }));

  function desktopItems(item) { return viewItems({ computer: selection() }, item); }

  // A terminal opens Files at its working directory in a layer. The desktop visits the tool itself.
  function viewItems({ computer, row }, item) {
    const d = state.devices.find(({ id }) => id === computer);
    const host = getComputer(computer);
    function view(tool, label) {
      if (tool === 'desktop') return item(t(label), () => openDesktop(computer), { disabled: !d || noDesktop(d) });
      if (row) return item(t(label), () => files.open(row), { disabled: !isReady(row) });
      const reason = !host || !d ? t('status.offline') : host.status.state !== 'ready' ? computerState(host.status, host)
        : !supportsWorkspace(d) ? t(tool === 'terminal' ? 'terminal.unavailable' : 'files.relayUnsupported') : null;
      return item(t(label), () => go({ type: 'open', tool, computer }),
        { disabled: !!reason, why: () => toast(reason, 3000) });
    }
    const viewFiles = view('files', 'terminal.viewFiles');
    return row ? [viewFiles, view('desktop', 'terminal.viewDesktop')] : [view('terminal', 'terminal.viewTerminals'), viewFiles, ...d ? deviceToolItems(d, item) : []];
  }

  function terminalViews(row, item) {
    return row ? viewItems({ computer: row.computer, row }, item) : [];
  }

  function terminalItems(row, item, pane, release) {
    if (!row) return [];
    const [viewFiles, viewDesktop] = terminalViews(row, item);
    return [menuSeparator(), viewDesktop, viewFiles, menuSeparator(),
      pane?.terminal.attached ? item(t('terminal.putBack'), release) : null, endItem(row, item)];
  }

  // The terminals' own slot in the sidebar: the shared sidebar draws them under each computer.
  const terminalSlot = { terminals: true,
    action: ({ id }) => ({ icon: ICONS.newTerminal, label: t('terminal.groupNewTerminal'), run: () => workspace.startTerminal(id) }) };
  // A computer pressed is chosen in the tool, away or not: the tool says why it cannot show it; its page is under ⋯.
  function pressComputer(id) {
    go({ type: 'computer', computer: id });
    if (getComputer(id).status.state === 'failed') source.link(id).retry();
  }
  const views = workspaceViews({ saved: layoutState?.views, source, files, go, workspace: () => workspace,
    filter, visible: () => !isPortrait() && !root.hidden, problem: id => problem(id), dropFiles: toDownloads });
  function popout(pane) {
    const { id, el } = pane;
    const view = views.descriptor(id);
    const tool = view?.tool ?? 'terminal';
    const computer = view ? view.computer : terminalIdentity(id)?.computer;
    if (computer === undefined) return;
    if (tool === 'desktop' && computer) {
      const device = state.devices.find(d => d.id === computer);
      if (device) openWindow(device, { pane: el, onOpen() {
        if (!signal.aborted && place.tool === tool && selection() === computer) go({ type: 'all' });
      } });
      return;
    }
    const saved = cardWorkspace({ id, tool, computer, view, epoch: source.epoch, layout: firstLayout([{ id }]),
      selectedComputers, saved: layoutState });
    if (openCardWindow(el, placeKey(account), saved, bar.transfers.historyKey)) workspace.release(pane);
  }
  const attention = {
    active: false,
    matches: row => !attention.active || needsAttention(row),
    toggle() { attention.active = !attention.active; workspace.refresh(); },
  };
  const side = workspaceSidebar({ source, views, current: () => place.tool, filter, attention,
    scope: () => place.tool === 'desktop' && separateDesktops() ? null : selection(),
    tool: () => tools[place.tool]?.slot ?? terminalSlot, pressComputer,
    selectTerminal: (row) => openTerminal(row),
    openFolder: (computer, at) => go({ type: 'open', tool: 'files', computer, at }), recentFolders: () => recentFolders(source.computers),
    lastShown: (id) => layoutState?.lastShown?.[id], refresh: () => workspace.refresh(),
    actions: { list: (words) => workspace.paletteActions(words), run: (action) => workspace.runAction(action) },
    computerMenu(id, item) {
      const d = state.devices.find((device) => device.id === id);
      if (!d) return [];
      // A phone or tablet has its desktop only: no terminals or files (its caps say which).
      return [...TOOLS.filter((tool) => tool !== place.tool).map((tool) => item(toolName(tool), () => go({ type: 'open', tool, computer: id }),
        { leading: toolIcon(tool), disabled: !d.online || (tool === 'desktop' ? noDesktop(d) : noWorkspace(d)) })),
      ...deviceToolItems(d, item),
      item(t('computer.details'), () => navigate('detail', id), { leading: svg(ICONS.info) }), menuSeparator(), ...computerItems(d, item)];
    } });
  const paneLayers = new WeakMap();
  const workspace = shellWorkspace({ source, env: {
    chrome, root, settings, views, fonts: [], mac: CONTROLLER_MAC, webgl: true,
    popout: canOpenWindows() ? popout : undefined,
    terminalOS: (pane) => pane.terminal.link?.device.os,
    restore: () => portraitMode && layoutState ? { ...layoutState, layout: portraitLayout } : layoutState,
    save(value) {
      if (ownCard && !value.layout.tabs.length) window.close();
      if (portraitMode) portraitLayout = value.layout;
      else landscape = value.layout;
      layoutState = { ...value, layout: landscape, lastTerminal, views: views.snapshot(landscape ?? { tabs: [] }) };
      save();
    },
    copy: copyToClipboard,
    paste: input.paste,
    // A plain press opens a link where it belongs; a modifier or the right button asks.
    openLink: (link, event) => links.open(link, { row: paneRow(event), ask: event?.ctrlKey || event?.metaKey || event?.altKey || event?.shiftKey, at: event && { x: event.clientX, y: event.clientY } }),
    askLink: (link, event) => links.open(link, { row: paneRow(event), ask: true, at: { x: event.clientX, y: event.clientY } }),
    shortcutWorks: (binding) => standalone() || !reserved.test(binding ?? ''),
    acceptShortcut: (target) => input.shortcutTarget(target)
      || !target.closest?.('input, textarea:not(.xterm-helper-textarea), [contenteditable="true"]'),
    renameTab: (title, save) => nameDialog(t('terminal.renameTab'), t('common.name'), title, save, { maxLength: 64 }),
    tabTools: item => ['desktop', 'files'].map(tool => item(toolName(tool), () => views.open({ type: 'tool', tool }, true), { leading: toolIcon(tool) })),
    releaseOnClose: true, adoptTerminals: false, chooseComputer, beforeSelectTerminal: portrait.opening,
    findTerminal: ownCard ? undefined : () => isPortrait() ? portrait.findTerminal() : searchSidebar(),
    openSettings: () => void openSettings(),
    initialLayout: (rows) => source.listed && firstLayout(isPortrait() ? [] : rows),
    focusChanged({ row, pane }) {
      portrait.focus({ row, pane: pane?.terminal ? pane : undefined });
      focus = row;
      shownPane = pane?.id;
      if (row && !portraitMode) lastTerminal = row.id;
      if (row && place.tool === 'terminal') go({ type: 'at', tool: 'terminal', computer: row.computer, at: row.wire });
      const link = source.link(selection());
      const locked = !pane && place.tool === 'terminal' && link?.status.state === 'locked';
      emptyAccess.show(locked ? link.status : null, locked);
    },
    canOpen,
    // An attachment can finish while the person is using a menu outside the workspace, in the app bar.
    canFocus: () => !document.querySelector('.menu:not([hidden]), .workspace-access:not([hidden]) :focus, .side-search:focus-within, .side-results:focus-within'),
    tabDescription: row => computerHint(getComputer(row.computer)),
    tabTitle: (row) => row.view ? { name: row.view, folder: row.host } : windowControlsOverlay.matches ? null : {
      name: terminalTitle(row),
      folder: terminalFolder(row),
    },
    // Every computer counts its terminals from 1, so a number alone names only the chosen computer's.
    tabNumber(row) {
      const name = row.computer !== selection() && source.computers.length > 1 && getComputer(row.computer)?.name;
      return (name ? name + ' ' : '') + terminalNumber(row);
    },
    sidebar: {
      width: WORKSPACE_SIDEBAR_WIDTH, selectedComputer: selection,
      canCreate: () => targets({ creatingGroup: true }).length > 0,
      chooseComputer: (run) => chooseComputer({ creatingGroup: true, run }),
      partitions(rows, groups) {
        if (attention.active) {
          rows = rows.filter(attention.matches);
          const used = new Set(rows.map(row => row.group));
          groups = groups.filter(group => used.has(group.id));
        }
        return sidebarScope(filter.shown(), rows, groups)
          .filter(part => !attention.active || part.rows.length)
          .map(part => ({ ...part, id: part.host.id }));
      },
      lead: side.lead, heading: side.heading, content: side.content,
      expansion: { get: () => expanded, set: value => { expanded = value; } },
    },
    terminalItems, terminalViews,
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
        pane.insertLayers(card.el);
        paneLayers.set(pane, card);
      }
      const access = link.status.state === 'locked' || link.status.reason === 'no_user_session'
        ? link.status : link.channel?.access;
      const denied = !!access?.reason;
      paneLayers.get(pane).show(access, denied);
      pane.el.toggleAttribute('data-away', !denied && (row?.away ?? link.status.state !== 'ready'));
      return denied;
    },
    programCopy: ({ terminal, touch }, text) => files.clipboardOffer(terminal.link, terminal.number, text, touch?.notices.stack),
    // The saved tree can arrive before the computer links on a cold start.
    // Keep its tabs and ratios, but mount the panes only once their hosts are known.
    paneTree: (tree, focus) => source.loaded ? portrait.paneTree(tree, focus) : undefined,
    chooseTerminal(pane) {
      if (isPortrait()) portrait.choose(pane);
      else {
        workspace.release(pane);
        searchSidebar();
      }
    },
    paneCreated(pane, actions) {
      if (pane.provisional) portrait.opening();
      return input.create(pane, actions);
    },
    paneMounted: input.mount,
    paneRemoved(pane) {
      input.remove(pane);
      paneLayers.get(pane)?.destroy();
    },
  } });

  // ---- the tools ----

  const areas = {};
  for (const tool of ['desktop', 'files']) {
    areas[tool] = viewFrame(tool);
    $('pane-area').after(areas[tool]);
  }
  const openTerminal = (row) => { go({ type: 'open', tool: 'terminal', computer: row.computer }); workspace.selectTerminal(row); };
  const openDesktop = (computer) => go({ type: 'open', tool: 'desktop', computer });
  const problem = (id) => linkProblem(getComputer(id), state.devices.find((d) => d.id === id), () => source.link(id).retry());
  // Files' "Open a terminal here": the terminals, with a new one starting in that folder.
  const openTerminalIn = (computer, dir) => go({ type: 'open', tool: 'terminal', computer, at: null, dir });

  // Files dropped on a desktop go to the computer's Downloads, uploaded as Files uploads them, of any size.
  async function toDownloads(computer, dropped) {
    const view = await files.whenReady(computer);
    try {
      if (!view?.canUploadElsewhere) throw new Error();
      const places = view.places?.length ? view.places : (await view.manager.request('places', {}, 'places')).items ?? [];
      const downloads = places.find(({ kind }) => kind === 'downloads');
      if (!downloads) throw new Error();
      await view.uploadInto(downloads.path, dropped);
    } catch { toast(t('files.disconnected')); }
  }

  // A computer's desktop in the layer: the desktop tool lends its desk, and takes it again when it is shown.
  function desktopInLayer(computer) {
    const device = state.devices.find(d => d.id === computer);
    const before = place;
    if (device && openWindow(device, { fallback: () => {
      if (!signal.aborted && before === place && !layer.view) showDesktopLayer(computer);
    } })) return;
    showDesktopLayer(computer);
  }

  function showDesktopLayer(computer) {
    if (place.tool === 'desktop' && selection() === computer) return;
    tools.desktop.lend(computer);
    const content = h('div', { class: 'layer-desktop' });
    const lent = desktopPlace({ source, slot: content, changed: () => lent.remote?.layout(), linkProblem: problem, layered: true, dropFiles: toDownloads,
      end: () => layer.close() });
    layer.open({ kind: 'desktop', icon: ICONS.screen, computer, name: getComputer(computer)?.name ?? '', place: toolName('desktop'), content,
      goTo: () => go({ type: 'open', tool: 'desktop', computer }), holds: () => !!lent.remote?.holds,
      resized: () => lent.remote?.layout(), closed: () => lent.destroy() });
    lent.show(computer);
  }

  // A device's own tool in portrait: a page over the tool in use.
  function showDeviceTool({ tool, computer }) {
    const content = h('div', { class: 'layer-device-tool' });
    const release = source.use(computer);
    const view = deviceTool({ tool, computer, link: () => source.link(computer), area: content, problem, showDesktop: () => openDesktop(computer) });
    layer.open({ kind: tool, icon: ICONS[DEVICE_TOOLS[tool].icon], computer, name: getComputer(computer)?.name ?? '', place: toolName(tool), content,
      refresh: view.refresh, closed() { view.destroy(); release?.(); } });
    view.show();
  }

  const tools = {
    desktop: desktopTool({ source, filter, area: areas.desktop, go, problem, dropFiles: toDownloads }),
    files: filesTool({ source, filter, area: areas.files, files, go, problem, computerName: (id) => getComputer(id)?.name ?? '', changed: () => workspace.refresh() }),
  };
  const filesAccess = new WorkspaceAccessCard({ id: 'files-tool', unlock: (password) => source.link(selection()).unlock(password) });
  areas.files.append(filesAccess.el);

  // What shows now, for Back to return to: the place, the pane in view and, in portrait, the terminals' page and the
  // list's filter. A folder moves within Files; the place takes the one in view.
  function here() {
    const folder = place.tool === 'files' && tools.files.path;
    if (folder) place = movePlace(place, { type: 'at', tool: 'files', computer: selection(), at: folder });
    const tool = isPortrait() || !shownPane ? place.tool : views.descriptor(shownPane)?.tool ?? 'terminal';
    return { tool, place, pane: shownPane, view: portrait.view().kind, filter: isPortrait() ? filter.selection : null };
  }

  // Back at what here() told: its place is set, its pane or page comes into view.
  function resume({ place: { tool, computer }, pane, view }) {
    if (isPortrait()) {
      if (tool !== 'terminal' || (view && view === portrait.view().kind && pane === shownPane)) return;
      if (!view) { portrait.toList(); return; }
    }
    if (views.descriptor(pane) || source.rows.some(({ id }) => id === pane)) workspace.selectTerminal({ id: pane });
    else if (isPortrait()) portrait.toList();
    else openResource({ type: computer === null ? 'tool' : 'open', tool, computer });
  }

  // Whether the tool shows what it was entered at, from a page or from another tool: Back from there goes back out to
  // where it was opened; from deeper it comes back here first. A move made inside, other than a terminal coming into
  // sight, makes the place the person's own and Back walks the tool's steps again.
  function atEntry() {
    if (!entry || layer.view || place.tool !== entry.tool || scopeOf(place) !== entry.computer) return false;
    if (entry.view === 'tool' || !isPortrait()) return true;
    const leaf = !!portrait.view()?.leaf, kind = portrait.view()?.kind;
    return entry.view === 'list' ? !leaf : kind === 'terminal';
  }

  // Every move goes through here: the place changes, is kept, and the page follows it.
  function go(event, options) {
    if (isDeviceTool(event.tool)) {
      const showing = here();
      if (!isPortrait() && showing.tool !== event.tool) entry = visitOver({ place, entry, showing });
      openResource(event);
      return true;
    }
    const before = place;
    if (!event.windowChecked && event.computer && ['computer', 'open'].includes(event.type)
        && (event.tool ?? place.tool) === 'desktop') {
      const device = state.devices.find(d => d.id === event.computer);
      if (device && openWindow(device, { fallback: () => {
        if (!signal.aborted && before === place && root.parentElement === $app) go({ ...event, windowChecked: true }, options);
      } })) return true;
    }
    const result = transition(event, { ...options, showing: here() });
    if (result.leave) return false;
    if (result.list && isPortrait()) portrait.toList();
    if (place !== before) {
      save();
      apply(before, result.move);
    } else if (result.filter !== undefined) refresh();
    if (result.origin) resume(result.origin);
    else openResource(result.move);
    want(result.move);
    return true;
  }

  // The switch selects an overview or the last terminal without replacing the current tab.
  function openResource(move) {
    if (isDeviceTool(move?.tool)) return isPortrait() ? showDeviceTool(move) : views.open(move);
    if (isPortrait() || !move || !['open', 'computer', 'tool'].includes(move.type)) return;
    const tool = move.tool ?? place.tool;
    if (tool !== 'terminal') views.open({ ...move, tool });
    else if (move.type === 'tool') workspace.showTerminal(lastTerminal, filter.shows);
  }

  // A numbered terminal waits for an authoritative list. Only null requests a new shell.
  function want(move) {
    if (move?.type !== 'open' || move.tool !== 'terminal') return;
    wanted = undefined;
    if (move.at === undefined) return;
    wanted = { computer: move.computer, at: move.at, dir: move.dir };
    showWanted();
  }

  let wanted;
  function showWanted() {
    if (!wanted || !source.link(wanted.computer)?.channel?.snapshot) return;
    const { computer, at, dir } = wanted;
    wanted = undefined;
    if (at === null) { workspace.startTerminal(computer, { dir }); return; }
    const row = source.rows.find((candidate) => candidate.computer === computer && !candidate.away && candidate.wire === at);
    if (row) workspace.selectTerminal(row);
    else portrait.toList();
  }

  // `move`, when a move brought the place here: a tool may show what it was opened for (tools/files/tool.js).
  function apply(before, move) {
    const { tool } = place;
    if (state.view === 'terminals' && !ownComputer && !ownCard && !ownTerminals && before?.tool !== tool) rememberView(tool);
    root.dataset.tool = tool;
    barParts.dataset.tool = tool;
    const computer = selection();
    if (held !== computer) {
      releaseSelection?.();
      releaseSelection = computer ? source.use(computer) : undefined;
      held = computer;
    }
    if (before && before.tool !== tool) tools[before.tool]?.hide();
    // Leaving the terminals closes what was open on them: a selection, a search.
    if (before?.tool === 'terminal' && tool !== 'terminal') for (const pane of workspace.openPanes()) pane.touch?.closeTerminalTools();
    for (const [name, area] of Object.entries(areas)) area.hidden = !isPortrait() || name !== tool;
    $('pane-area').hidden = isPortrait() && tool !== 'terminal';
    if (isPortrait()) tools[tool]?.show(computer, placeAt(place, tool, computer), move);
    refresh();
    if (!isPortrait() && before && before.tool !== tool) arrived($('group-sidebar-scroll'), { stationary: true });
  }

  function refresh() {
    inventoryWait.hidden = source.loaded || isPortrait();
    if (source.loaded) go({ type: 'computers', ids: source.computers.map(({ id }) => id) });
    workspace.refresh();
    // A locked computer asks for its password over its files, as over its terminals.
    const shownLink = place.tool === 'files' && selection() !== null ? source.link(selection()) : undefined;
    const filesLocked = shownLink?.status.state === 'locked';
    filesAccess.show(filesLocked ? shownLink.status : null, filesLocked);
    files.refresh();
    portrait.refresh();
    tools[place.tool]?.refresh();
    layer.view?.refresh?.();
    showWanted();
    if (root.parentElement === $app) bar.update({ tool: place.tool, attention: toHandle(source.rows), signedIn: true });
    drawPortrait();
    placeConnection();
    choice.refresh();
    align();
  }

  // What portrait shows of the view: the title area over a list or a page, or a leaf that takes the whole screen (the
  // app bar out of sight). The terminals say which (portrait/page.js), every other tool by its portrait().
  let portraitKind;
  function drawPortrait() {
    const portraitShown = isPortrait() && root.parentElement === $app;
    const view = !portraitShown ? null : layer.view ? { leaf: true } : place.tool === 'terminal' ? portrait.view() : tools[place.tool].portrait();
    portraitView = view;
    // A list for its leaf and back, the overview: the view that now shows comes in (a layer comes in by itself).
    const shownKind = view && [place.tool, view.leaf ? view.kind ?? 'leaf' : 'list', !!layer.view].join('|');
    if (shownKind !== portraitKind && portraitKind !== undefined && shownKind && !layer.view) arrived(areas[place.tool]);
    portraitKind = shownKind;
    stickTitle();
    // When a keyboard choice takes away the app bar, continue at the leaf's Back button.
    const leavingBar = view?.leaf && bar.el.contains(document.activeElement);
    bar.hide(!!view?.leaf);
    if (leavingBar) [...root.querySelectorAll('.page-bar .title-back')].find(button => button.offsetWidth)?.focus({ preventScroll: true });
    heading.el.hidden = !view || !!view.leaf;
    root.toggleAttribute('data-leaf', !!view?.leaf);
    if (view?.leaf && place.tool === 'desktop' && !layer.view) {
      portraitTop.update({ ...view, computer: getComputer(selection()) });
    }
    if (!view || view.leaf) return;
    searchButton.setAttribute('aria-pressed', String(!!view.searching));
    const showNew = place.tool === 'terminal' && workspace.byStatus;
    if (showNew) newTerminal.disabled = !canOpen();
    heading.set({ title: view.title, end: [view.connection && headingConnection, showNew && newTerminal,
      view.search && searchButton, view.filter && filterMenu.el] });
    filterMenu.update(view.filter?.statusLabel);
  }

  // Where no list beside it shows the computer's signal, the bar in sight does, by one button (connection.js): in
  // portrait the layer's, the terminal's or its overview's, or the tool's. Landscape lists the computers beside the
  // view, each with its signal, and a page about all computers names none: the button rests out of sight.
  function placeConnection() {
    const at = !isPortrait() || (layer.view?.kind ?? place.tool) === 'desktop' ? { slot: landscapeSlot }
      : layer.view ? { slot: layer.slot, computer: layer.view.computer }
      : place.tool === 'terminal' ? portrait.bar ?? { slot: landscapeSlot }
      : portraitView?.connection ? { slot: headingConnection, computer: selection() ?? undefined }
      : { slot: landscapeSlot };
    if (connection.button.parentElement !== at.slot) moveChild(at.slot, connection.button);
    connection.update(at.computer == null ? undefined : getComputer(at.computer));
  }

  function layoutChanged() {
    if (portraitMode !== isPortrait()) {
      workspace.checkpoint();
      tools[place.tool]?.hide();
      portraitMode = isPortrait();
      filter.restore(portraitMode ? null : selectedComputers);
      if (portraitMode && focus && place.tool === 'terminal') {
        portrait.opening();
        portraitLayout = firstLayout([{ id: focus.id }]);
      }
      workspace.switchLayout(portraitMode ? portraitLayout : landscape);
    }
    go({ type: 'layout' });
    apply();
    bar.relabel();
    settings.layoutChanged();
    layer.layout();
    portrait.layoutChanged();
    tools[place.tool]?.refresh();
    refresh();
    workspace.render();
  }

  function viewport() {
    const { h, y } = visibleArea();
    root.style.setProperty('--tool-visible-height', `${h}px`);
    root.style.setProperty('--tool-visible-top', `${y}px`);
    input.layout();
    tools.desktop.layout();
  }
  barsBuilt = true;
  workspace.initialize();
  signal.addEventListener('abort', onWindows(workspace.refresh), { once: true });
  viewport();
  window.addEventListener('resize', viewport, { signal });
  window.visualViewport?.addEventListener('resize', viewport, { signal });
  window.visualViewport?.addEventListener('scroll', viewport, { signal });
  navigator.virtualKeyboard?.addEventListener('geometrychange', viewport, { signal });
  // Back goes through the workspace's own steps first; past them it is the page before.
  let leaving = false;
  // Back closes the layer first, then what the page has open.
  // Made hidden to lend its settings to the Settings page, it adds its history entry only once it is shown (attach).
  const pushGuard = ownWindowHistory(terminalToolGuard, () => !leaving && state.view === 'terminals'
    && (stepBack() || (leaveForHome(), false)), signal, { shown: !hidden });
  // What the workspace showed at each of its places in the history: a page opened from it can open it again elsewhere.
  const stays = new Map();
  let stayKey = hidden ? undefined : history.state?.key;
  // One step back inside the workspace: the layer, then what the terminals or the tool have open, then their own levels
  // down to where the workspace was entered. False when none is left: every way back then leaves (leaveForHome).
  function stepBack() {
    if (bar.transfers.close()) return true;
    if (layer.close()) return true;
    if (place.tool === 'terminal' || !isPortrait()) {
      if (portrait.back()) return true;
    } else if (root.querySelector('.menu:not([hidden])')) { closeDropdown(); return true; }
    return go({ type: 'back' }, { atEntry: atEntry() });
  }
  function leaveForHome() {
    leaving = true;
    const above = history.state?.deskway === terminalToolGuard ? 2 : 1;
    if (history.state?.back) history.go(-above);
    else backTo('list');
  }
  const unobserve = source.onChange(refresh);
  const unoffer = source.onOffer((link, message) => files.fileOffer(link, message));
  apply(undefined, start);
  openResource(move);
  want(move);
  windowControlsOverlay.addEventListener('change', () => { align(); workspace.relabel(); }, { signal });
  window.addEventListener('pagehide', () => workspace.checkpoint(), { signal });

  let language = currentLang();
  function relabel() {
    if (language === currentLang()) return;
    language = currentLang();
    // The bar and Settings can be outside the workspace root. Relabel them in place too.
    applyTexts();
    searchButton.ariaLabel = t('terminal.search');
    files.relabel();
    for (const tool of Object.values(tools)) tool.relabel?.();
    workspace.relabel();
    refresh();
  }

  // The settings page's content: shown in that page, back here when it is left.
  const settingsContent = $('settings');
  const settingsHere = h('div', { hidden: true }, settingsContent);
  root.append(settingsHere);
  // A named layout restores as the saved workspace does on a reload: a resource that is gone or offline keeps its pane
  // as the vacancy it would show then. Portrait keeps its own view and shows the layout on the way back to landscape.
  function useLayout(named) {
    views.adopt(named.views);
    retainLayout(named.layout);
    landscape = named.layout;
    layoutState = appliedTo(layoutState, { layout: landscape, views: views.snapshot(landscape) });
    if (!portraitMode) workspace.switchLayout(landscape);
    save();
  }

  // The hidden workspace stays in the document so its parts can find each other by id.
  return { signal, move: go, useLayout, settings: {
    el: settingsContent, relabel,
    shown() { workspace.settingsShown(); },
    left() { workspace.settingsLeft(); settingsHere.append(settingsContent); },
  }, leave() {
    stays.set(stayKey, { entry, showing: here() });
    tools[place.tool]?.hide();
    views.hide();
    files.pause();
    // Its bar parts stay with it, out of sight: its parts look each other up by id.
    root.append(barParts);
    root.hidden = true;
    document.body.classList.remove('shell-view');
    document.body.append(root);
  }, attach() {
    relabel();
    if (root.parentElement === $app) return;
    root.hidden = false;
    document.body.classList.add('shell-view');
    $app.replaceChildren(root);
    arrived(root);
    bar.place(barParts);
    leaving = false;
    const key = history.state?.key, stay = key !== stayKey && stays.get(key);
    stayKey = key;
    if (stay) {
      ({ entry, showing: { place } } = stay);
      if (isPortrait()) filter.restore(stay.showing.filter);
    }
    pushGuard();
    files.resume();
    viewport();
    apply();
    if (stay) resume(stay.showing);
  }, destroy() {
    lifetime.abort();
    barSize.disconnect();
    unobserve();
    unoffer();
    releaseSelection?.();
    for (const tool of Object.values(tools)) tool.destroy();
    workspace.destroy();
    emptyAccess.destroy();
    filesAccess.destroy();
    files.destroy();
    if (barParts.parentElement === bar.slot) bar.place();
    root.remove();
    document.body.classList.remove('shell-view');
  } };
}
