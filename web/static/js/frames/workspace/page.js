import { copyToClipboard } from '../../ui/clipboard.js';
import { $app } from '../../core/page-roots.js';
import { byId as $, h, svg, visibleArea } from '../../core/dom.js';
import { computerIcon, iconButton, ICONS } from '../../ui/controls.js';
import { choiceDialog } from '../../ui/choice-dialog.js';
import { CONTROLLER_MAC, standalone, store, windowControlsOverlay } from '../../core/env.js';
import { nameDialog } from '../../ui/page-dialogs.js';
import { applyTexts, currentLang, t } from '../../core/i18n.js';
import { backTo, navigate, ownWindowHistory, registerPage, state, terminalToolGuard } from '../app/state.js';
import { WorkspaceAccessCard } from '../../ui/terminal/workspace-access.js';
import { foldedIds } from '../../ui/terminal/terminal-groups.js';
import { terminalPath, terminalPathActions, typedPath } from '../../ui/terminal/terminal-path.js';
import { shellWorkspace } from '../../ui/terminal/shell/workspace.js';
import { endTerminalQuestion, shellView } from '../../ui/terminal/shell/view.js';
import { alignTabs } from '../../ui/terminal/shell/tabs.js';
import { terminalNumber, terminalTitle } from '../../ui/terminal/shell/card.js';
import { moveChild, setAttr, syncChildren } from '../../ui/dom-update.js';
import { closeDropdown, dropdown, menuSeparator } from '../../ui/menu.js';
import { fitRow, fold } from '../../ui/window-title.js';
import { appLayout, onLayout } from '../app/layout.js';
import { frameBar, stickTitle } from '../app/frame.js';
import { chooseLanguage, noDesktop } from '../../pages/common.js';
import { aiTool } from '../../tools/ai/tool.js';
import { toHandle } from '../../tools/ai/attention.js';
import { toolIcon, toolName } from './tools.js';
import { workspaceSidebar } from './sidebar.js';
import { listFilter, portraitMenu } from './list-filter.js';
import { portraitBar } from './portrait-bar.js';
import { workspaceLayer } from './layer.js';
import { desktopPlace } from '../../tools/desktop/place.js';
import { terminalLinks } from '../../tools/terminal/links.js';
import { connectionStatus } from './connection.js';
import { movePlace, placeAt, placeKey, restorePlace, scopeOf, TOOLS } from '../../models/place.js';
import { desktopTool } from '../../tools/desktop/tool.js';
import { filesTool } from '../../tools/files/tool.js';
import { linkProblem } from './notice.js';
import { recentFolders } from '../../models/recent-folders.js';
import { pageComputers } from '../../session/computers.js';
import { firstLayout, sidebarScope, terminalTargets } from '../../tools/terminal/layout.js';
import { computerHint, computerTag, labelComputerTag } from '../../ui/terminal/picker.js';
import { computerItems } from '../../pages/computer.js';
import { terminalFiles } from '../../tools/files/files.js';
import { terminalSettings } from '../../tools/terminal/settings.js';
import { terminalInput } from '../../tools/terminal/input.js';
import { portraitPages } from '../../tools/terminal/portrait/page.js';
import { headingAction, titleArea } from '../../ui/page-bar.js';
import { failedCard } from '../../ui/waiting.js';
import { screenshot } from '../../tools/desktop/screenshot.js';
import { toast } from '../../ui/toast.js';
import { viewFrame } from './view-frame.js';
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

// Shows the workspace where `move` says (place.js), over the page that is open.
// `fromPage`: entered from a page outside the workspace, which Back from where it lands returns to.
export async function openWorkspace(move, { fromPage = false } = {}) {
  await mounting;
  if (mounted && !mounted.signal.aborted) { if (move) mounted.move(move, { fromPage }); return; }
  mounting = mountWorkspace(move, { fromPage }).finally(() => { mounting = undefined; });
  await mounting;
}

let mounting;
function drawWorkspace() {
  if (mounted && !mounted.signal.aborted) mounted.attach();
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
    if (state.view === 'terminals') $app.replaceChildren(failedCard(t('boot.downloadFailed'), () => location.reload()));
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
  const key = placeKey(account);
  let saved;
  try { saved = JSON.parse(store.get(key)); } catch { /* Invalid saved state opens a fresh layout. */ }
  let place = restorePlace(saved?.place);
  if (move) place = movePlace(place, move);
  const selection = () => scopeOf(place);
  let layoutState = saved?.workspace?.version === 1 ? saved.workspace : undefined;
  const folded = foldedIds(saved?.folded);
  const unfolded = { ...saved?.unfolded };
  const sidebarOpen = () => !$('group-sidebar').classList.contains('sidebar-compact');
  const save = () => store.set(key, JSON.stringify({ workspace: layoutState, place, unfolded, folded }));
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
  // The layout is the client's (frames/app/layout.js); the workspace's styles read it on its root too.
  const toolLayout = appLayout.get;
  const isPortrait = () => toolLayout() === 'portrait';
  // A filter edits the list. Leave a single computer's view without opening another.
  function showList() {
    if (selection() !== null) go({ type: 'all' });
    else refresh();
  }
  const filter = listFilter({ computers: () => source.computers, changed: showList });
  if (isPortrait() && place.tool === 'terminal') filter.reset(selection());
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
  const files = terminalFiles({ source, root, signal, layer, go: (next) => go(next), computer: getComputer, showDesktop: (id) => desktopInLayer(id),
    terminals: { openIn: (id, dir) => openTerminalIn(id, dir), insert: (id) => pathTarget(id) },
    changed: () => { portrait.refresh(); tools[place.tool]?.refresh(); } });
  const links = terminalLinks({ root, source, showDesktop: (computer) => desktopInLayer(computer), note: (text) => toast(text) });
  // The terminal a press in a pane was in.
  const paneRow = (event) => source.rows.find(({ id }) => id === event?.target?.closest?.('.pane')?.dataset.paneId);
  const input = terminalInput({ root, source, files, links, orientation: toolLayout, workspace: () => workspace, signal });
  // Portrait: a list (the terminals, the screens, the drives, AI) or a standard page (a folder) stands under the app bar
  // with the workspace's title area: the way back, its name, its search and filter and how its computer is
  // reached. A leaf (a terminal, its overview, one computer's desktop) takes the whole screen with a bar of its own.
  const heading = titleArea({ onBack: () => { if (!stepBack()) leaveForHome(); } });
  heading.el.classList.add('workspace-heading');
  const headingButton = (icon, label, run) => headingAction(icon, label, { onclick: run });
  const searchButton = headingButton(ICONS.search, t('terminal.search'), () => portraitView?.search?.());
  const filterMenu = dropdown('workspace-filter', headingButton(ICONS.filter, t('terminal.portrait.filter')),
    (item, heading, separator) => portraitView?.filter?.items(item, heading, separator) ?? [], portraitMenu);
  const headingConnection = h('span', { class: 'connection-slot' });
  let portraitView;
  root.append(heading.el);
  const portraitTop = portraitBar({ back: () => { if (!stepBack()) leaveForHome(); } });
  root.append(portraitTop.el);
  // The bars are placed once all of them exist (placeConnection).
  let barsBuilt = false;
  const portrait = portraitPages({ root, source, computerFilter: filter, files, getWorkspace: () => workspace,
    input, isPortrait, covered: () => place.tool !== 'terminal' || !!layer.view, tell: (text) => toast(text), barChanged: () => { if (barsBuilt) { drawPortrait(); placeConnection(); } }, folded, save, entered: () => atEntry(), rowActions: { view: viewItems, end: endItem }, rename, signal });
  input.button.classList.add('terminal-tool-keyboard');
  const toolMiddle = h('div', { class: 'tool-middle' }), toolActions = h('div', { class: 'tool-actions' });
  const connection = connectionStatus({ link: (id) => source.link(id), signal });
  // What the bar has no room for, and what a tool keeps out of it, is under ⋯ (toolMore).
  const moreButton = iconButton(ICONS.more, { size: 'compact', class: 'tool-more', 'data-keyboard-focus': true });
  const toolMore = dropdown('tool-more', moreButton, (item) => [...toolActions.children, ...(tools[place.tool]?.more?.() ?? [])]
    .filter((button) => button.hasAttribute('data-no-room') || !toolActions.contains(button))
    .map((button) => item(button.getAttribute('aria-label'), () => button.click(), {
      disabled: button.disabled, pressed: button.hasAttribute('aria-pressed') ? button.getAttribute('aria-pressed') === 'true' : null,
      leading: button.querySelector('svg')?.cloneNode(true),
    })), { compact: true });
  // The link's one button stands in the bar in sight (placeConnection): here in landscape.
  const landscapeSlot = h('span', { class: 'connection-slot' }, connection.button);
  barParts.append(toolMiddle, toolActions, toolMore.el, landscapeSlot, input.button);
  const emptyAccess = new WorkspaceAccessCard({ id: 'terminal-tool', unlock: (password) => source.link(selection()).unlock(password) });
  $('pane-area').append(emptyAccess.el);
  const choice = choiceDialog(root, { id: 'terminal-computer-dialog', cancelLabel: t('common.cancel'), signal });
  const targets = (request) => terminalTargets({ ...request, scope: selection(), computers: filter.shown() });
  const canOpen = () => targets().length > 0;
  let focus, releaseSelection, held;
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
  // Finding a terminal in landscape is the sidebar's search, the computers' list beside the view: folded, the sidebar
  // opens for it.
  function searchSidebar() {
    if (!sidebarOpen()) { unfolded[place.tool] = true; workspace.refresh(); }
    side.search.show();
  }

  const rail = $('tab-rail');
  const sidebar = $('group-sidebar');
  const align = () => alignTabs(rail, sidebar, windowControlsOverlay.matches);
  const chrome = { close: leaveForHome, hitRegions: align };
  align();
  const barSize = new ResizeObserver(() => { align(); workspace.refreshTabs(); fitBar(); });
  barSize.observe(bar.el);
  barSize.observe(sidebar);

  const isReady = (row) => !!row && !row.away && getComputer(row.computer)?.status.state === 'ready';
  const note = (key) => toast(t(key));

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
      item(t('terminal.viewDesktop'), () => openDesktop(row.computer), { disabled: !d || noDesktop(d) }),
    ];
  }

  function terminalItems(row, item, pane, release) {
    if (!row) return [];
    const [viewFiles, viewDesktop] = viewItems(row, item);
    return [menuSeparator(), viewDesktop, viewFiles, menuSeparator(),
      pane?.terminal.attached ? item(t('terminal.putBack'), release) : null, endItem(row, item)];
  }

  // The terminals' own slot in the sidebar: the shared sidebar draws them under each computer.
  const terminalSlot = { terminals: true, items: () => [],
    action: ({ id }) => ({ icon: ICONS.newTerminal, label: t('terminal.groupNewTerminal'), run: () => connected(id, () => workspace.startTerminal(id)) }) };
  // An action on a computer that is not connected yet connects first.
  async function connected(id, run) {
    const release = source.use(id);
    try {
      // A locked computer asks for the password where the action shows.
      if (['ready', 'locked'].includes(await source.link(id).settled(signal))) run();
    } finally { release?.(); }
  }
  // A computer pressed is chosen in the tool, away or not: the tool says why it cannot show it; its page is under ⋯.
  function pressComputer(id) {
    go({ type: 'computer', computer: id });
    if (getComputer(id).status.state === 'failed') source.link(id).retry();
  }
  const side = workspaceSidebar({ source, filter, scope: selection, tool: () => tools[place.tool]?.slot ?? terminalSlot, pressComputer,
    choose: () => { filter.reset(); showList(); }, selectTerminal: (row) => openTerminal(row),
    openFolder: (computer, at) => go({ type: 'open', tool: 'files', computer, at }), recentFolders: () => recentFolders(source.computers),
    lastShown: (id) => layoutState?.lastShown?.[id], refresh: () => workspace.refresh(),
    computerMenu(id, item) {
      const d = state.devices.find((device) => device.id === id);
      if (!d) return [];
      return [...TOOLS.filter((tool) => tool !== place.tool).map((tool) => item(toolName(tool), () => go({ type: 'open', tool, computer: id }),
        { leading: toolIcon(tool), disabled: !d.online || (tool === 'desktop' && noDesktop(d)) })),
      item(t('computer.details'), () => navigate('detail', id), { leading: svg(ICONS.info) }), menuSeparator(), ...computerItems(d, item)];
    } });
  const paneLayers = new WeakMap();
  const workspace = shellWorkspace({ source, env: {
    chrome, root, settings, fonts: [], mac: CONTROLLER_MAC, webgl: true,
    terminalOS: (pane) => pane.terminal.link?.device.os,
    restore: () => layoutState, save: (value) => { layoutState = value; save(); },
    copy: copyToClipboard,
    paste: async (_terminal, insert) => {
      try { insert(await navigator.clipboard.readText()); } catch { note('clip.denied'); }
    },
    // A plain press opens a link where it belongs; a modifier or the right button asks.
    openLink: (link, event) => links.open(link, { row: paneRow(event), ask: event?.ctrlKey || event?.metaKey || event?.altKey || event?.shiftKey, at: event && { x: event.clientX, y: event.clientY } }),
    askLink: (link, event) => links.open(link, { row: paneRow(event), ask: true, at: { x: event.clientX, y: event.clientY } }),
    shortcutWorks: (binding) => standalone() || !reserved.test(binding ?? ''),
    acceptShortcut: (target) => input.shortcutTarget(target)
      || !target.closest?.('input, textarea:not(.xterm-helper-textarea), [contenteditable="true"]'),
    releaseOnClose: true, adoptTerminals: false, chooseComputer, beforeSelectTerminal: portrait.opening,
    findTerminal: () => isPortrait() ? portrait.findTerminal() : searchSidebar(),
    openSettings: () => void openSettings(),
    initialLayout: (rows) => source.listed && firstLayout(isPortrait() ? [] : rows),
    focusChanged({ row, pane }) {
      portrait.focus({ row, pane });
      focus = row;
      if (row && place.tool === 'terminal') go({ type: 'at', tool: 'terminal', computer: row.computer, at: row.wire });
      const link = source.link(selection());
      const locked = !row && link?.status.state === 'locked';
      emptyAccess.show(locked ? link.status : null, locked);
    },
    canOpen,
    // An attachment can finish while the person is using a menu outside the workspace, in the app bar.
    canFocus: () => !document.querySelector('.menu:not([hidden]), .workspace-access:not([hidden]) :focus'),
    tabDescription: row => computerHint(getComputer(row.computer)),
    tabTitle: (row) => windowControlsOverlay.matches ? null : {
      name: terminalTitle(row),
      folder: row.cwd?.split(/[/\\]/).filter(Boolean).at(-1),
    },
    // Every computer counts its terminals from 1, so a number alone names only the chosen computer's.
    tabNumber(row) {
      const name = row.computer !== selection() && source.computers.length > 1 && getComputer(row.computer)?.name;
      return (name ? name + ' ' : '') + terminalNumber(row);
    },
    sidebar: {
      selectedComputer: selection,
      canCreate: canOpen,
      chooseComputer: (run) => chooseComputer({ creatingGroup: true, run }),
      partitions: (rows, groups, all) => sidebarScope(all ? null : selection(), filter.shown(), rows, groups),
      // A tool listing terminals its own way (tools/ai/tool.js): by status, only its own.
      byStatus: () => !!(tools[place.tool]?.slot ?? terminalSlot).byStatus,
      shows: (row) => (tools[place.tool]?.slot ?? terminalSlot).shows?.(row) ?? true,
      lead: side.lead, heading: side.heading, content: side.content,
      // The sidebar starts open in every tool; folded, it stays so for that tool.
      expansion: { get: () => unfolded[place.tool], set: (expanded) => { unfolded[place.tool] = expanded; } },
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
      if (!paneLayers.has(pane)) {
        const card = new WorkspaceAccessCard({ id: pane.id, unlock: (password) => link.unlock(password) });
        pane.insertLayers(card.el);
        paneLayers.set(pane, card);
      }
      const locked = link.status.state === 'locked';
      paneLayers.get(pane).show(locked ? link.status : null, locked);
      pane.el.toggleAttribute('data-away', !locked && (row?.away ?? link.status.state !== 'ready'));
      return locked || !!link.channel?.access?.reason;
    },
    programCopy: ({ terminal }, text) => files.clipboardOffer(terminal.link, terminal.number, text),
    paneTree: portrait.paneTree,
    showsTerminal: row => place.tool !== 'terminal' || isPortrait() || filter.shows(row.computer),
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
  for (const tool of ['desktop', 'files', 'ai']) {
    areas[tool] = viewFrame(tool);
    $('pane-area').after(areas[tool]);
  }
  const openTerminal = (row) => { go({ type: 'open', tool: 'terminal', computer: row.computer }); workspace.selectTerminal(row); };
  const openDesktop = (computer) => go({ type: 'open', tool: 'desktop', computer });
  const problem = (id) => linkProblem(getComputer(id), state.devices.find((d) => d.id === id), () => source.link(id).retry());
  // Files' "Open a terminal here": the terminals, with a new one starting in that folder.
  function openTerminalIn(computer, dir) {
    go({ type: 'open', tool: 'terminal', computer });
    workspace.startTerminal(computer, { dir });
  }

  // The terminal in sight on a computer: the focused pane there, or the first one running.
  function terminalInSight(computer) {
    const panes = workspace.openPanes().filter((pane) => pane.terminal?.link?.device.id === computer && pane.terminal.running);
    const pane = panes.find((candidate) => candidate.el.classList.contains('focused')) ?? panes[0];
    const row = pane && source.rows.find(({ id }) => id === pane.id);
    return row && { pane, row, name: terminalTitle(row) };
  }

  // The terminal a path from Files goes into, typed as the shell takes it.
  function pathTarget(computer) {
    const sight = terminalInSight(computer);
    return sight && { label: t('files.insertPath', { terminal: sight.name }), run: (path) => {
      sight.pane.term.paste(typedPath(path));
      toast(t('files.pathInserted', { terminal: sight.name }));
    } };
  }

  // Keep both ends of the transfer fixed while the person chooses the region.
  function screenshotFor(computer) {
    const sight = terminalInSight(computer);
    if (!sight) return;
    const label = t('tb.screenshotTo', { terminal: sight.name });
    return { label, run() {
      const remote = tools.desktop.remote;
      const current = () => !signal.aborted && remote && remote === tools.desktop.remote && remote.device.id === computer;
      screenshot(label, () => current() && remote.video.snapshot(), async (picture) => {
        if (!current() || !workspace.openPanes().includes(sight.pane) || sight.pane.id !== sight.row.id) return note('tb.targetGone');
        openTerminal(sight.row);
        for (let frame = 0; frame < 120 && !signal.aborted && !input.filesReady(sight.pane); frame++) await new Promise(requestAnimationFrame);
        if (signal.aborted || !input.filesReady(sight.pane) || sight.pane.id !== sight.row.id) return note('tb.targetGone');
        input.sendFiles([new File([picture], 'screenshot.png', { type: 'image/png' })]);
      });
    } };
  }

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
    if (place.tool === 'desktop' && selection() === computer) return;
    tools.desktop.lend(computer);
    const content = h('div', { class: 'layer-desktop' });
    const lent = desktopPlace({ source, root, slot: content, changed: () => lent.remote?.layout(), linkProblem: problem, layered: true, dropFiles: toDownloads,
      end: () => layer.close() });
    layer.open({ kind: 'desktop', icon: ICONS.screen, computer, name: getComputer(computer)?.name ?? '', place: toolName('desktop'), content,
      goTo: () => go({ type: 'open', tool: 'desktop', computer }), holds: () => !!lent.remote?.holds,
      resized: () => lent.remote?.layout(), closed: () => lent.destroy() });
    lent.show(computer);
  }
  const tools = {
    desktop: desktopTool({ source, filter, area: areas.desktop, root, go, changed: () => drawBar(), problem, shot: screenshotFor, dropFiles: toDownloads }),
    ai: aiTool({ source, filter, area: areas.ai, go, openTerminal, openDesktop: desktopInLayer }),
    files: filesTool({ source, filter, area: areas.files, files, go, problem, computerName: (id) => getComputer(id)?.name ?? '', changed: () => { drawBar(); workspace.refresh(); } }),
  };
  const filesAccess = new WorkspaceAccessCard({ id: 'files-tool', unlock: (password) => source.link(selection()).unlock(password) });
  areas.files.append(filesAccess.el);

  // Where the workspace was entered from a page, and what showed there: Back from there goes back out to that page,
  // wherever it was (a computer's page, My computers); from deeper it comes back here first. A move made inside, other
  // than a terminal coming into sight, makes the place the person's own and Back walks the workspace's steps again.
  let entry;
  function enteredAt(move) {
    entry = move && { tool: place.tool, computer: scopeOf(place), view: place.tool !== 'terminal' ? 'tool' : move.at === undefined ? 'list' : 'terminal' };
  }
  function atEntry() {
    if (!entry || layer.view || place.tool !== entry.tool || scopeOf(place) !== entry.computer) return false;
    if (entry.view === 'tool' || !isPortrait()) return true;
    const leaf = !!portrait.view()?.leaf, kind = portrait.view()?.kind;
    return entry.view === 'list' ? !leaf : kind === 'terminal';
  }

  // Every move goes through here: the place changes, is kept, and the page follows it.
  function go(next) {
    // Link and inventory refreshes do not add a navigation step.
    if (next?.type !== 'at' && next?.type !== 'computers') entry = undefined;
    const before = place;
    place = movePlace(place, next);
    if (next.type === 'tool' || (next.type === 'open' && (before.tool !== place.tool || !filter.shows(next.computer)))) {
      filter.reset();
      if (place === before) refresh();
    }
    if (next.type === 'open' && place.tool === 'terminal' && isPortrait() && next.at === undefined) filter.reset(next.computer);
    if (place !== before) {
      save();
      apply(before, next);
    }
    want(next);
  }

  // A computer's terminals asked for: one named (its number, or null for a new one) shows as soon as the computer has
  // listed them; none named narrows the list to that computer and leaves the choice, and the connecting, to the person.
  function want(move) {
    if (move?.type !== 'open' || move.tool !== 'terminal') return;
    wanted = undefined;
    if (move.at === undefined) { portrait.toList(); return; }
    wanted = { computer: move.computer, at: move.at };
    showWanted();
  }

  let wanted;
  function showWanted() {
    if (!wanted || !source.link(wanted.computer)?.channel?.snapshot) return;
    const { computer, at } = wanted;
    wanted = undefined;
    if (at === null) { workspace.startTerminal(computer); return; }
    const row = source.rows.find((candidate) => candidate.computer === computer && !candidate.away && candidate.wire === at);
    if (row) workspace.selectTerminal(row);
    else portrait.toList();
  }

  // Back in a tool other than the terminals, in portrait: an open menu closes, one computer gives way to all of them,
  // unless the workspace was entered there.
  function toolBack() {
    if (!isPortrait() || place.tool === 'terminal') return false;
    if (root.querySelector('.menu:not([hidden])')) { closeDropdown(); return true; }
    if (atEntry() || selection() === null) return false;
    go({ type: 'all' });
    return true;
  }

  // `move`, when a move brought the place here: a tool may show what it was opened for (tools/files/tool.js).
  function apply(before, move) {
    const { tool } = place;
    root.dataset.tool = tool;
    barParts.dataset.tool = tool;
    const computer = selection();
    if (held !== computer) {
      releaseSelection?.();
      releaseSelection = computer ? source.use(computer) : undefined;
      held = computer;
    }
    if (before && before.tool !== tool) tools[before.tool]?.hide();
    // The terminals' list shows the place's computer, or all of them; a change of either brings the list back.
    if (before && tool === 'terminal' && (before.tool !== tool || before.computer !== place.computer)) portrait.toList();
    // Leaving the terminals closes what was open on them: a selection, a search.
    if (before?.tool === 'terminal' && tool !== 'terminal') for (const pane of workspace.openPanes()) pane.touch?.closeTerminalTools();
    for (const [name, area] of Object.entries(areas)) area.hidden = name !== tool;
    $('pane-area').hidden = tool !== 'terminal';
    tools[tool]?.show(computer, placeAt(place, tool, computer), move);
    if (before && before.tool !== tool) arrived(areas[tool]);
    drawBar();
    refresh();
  }

  function drawBar() {
    const tool = tools[place.tool];
    // Keep the desktop controls mounted while their menus are open.
    syncChildren(toolMiddle, tool?.middle?.() ?? []);
    syncChildren(toolActions, tool?.actions?.() ?? []);
    fitBar();
  }

  // The tool's actions fold into ⋯ from the last one while the bar has no room.
  function fitBar() {
    const extra = tools[place.tool]?.more?.() ?? [];
    toolMore.el.hidden = false;
    fitRow(bar.el, [...toolActions.children].reverse().map((button) => (hide) => fold(button, hide)));
    toolMore.el.hidden = !extra.length && ![...toolActions.children].some((button) => button.hasAttribute('data-no-room'));
    toolMore.refresh();
  }

  function refresh() {
    if (source.loaded) go({ type: 'computers', ids: source.computers.map(({ id }) => id) });
    workspace.refresh();
    // A locked computer asks for its password over its files, as over its terminals.
    const shownLink = place.tool === 'files' && selection() !== null ? source.link(selection()) : undefined;
    const filesLocked = shownLink?.status.state === 'locked';
    filesAccess.show(filesLocked ? shownLink.status : null, filesLocked);
    files.refresh();
    portrait.refresh();
    tools[place.tool]?.refresh();
    showWanted();
    setAttr(moreButton, 'aria-label', t('tb.more'));
    const waiting = toHandle(source.rows).length > 0;
    if (root.parentElement === $app) bar.update({ tool: place.tool, waiting, signedIn: true });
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
    filterMenu.el.querySelector('button').toggleAttribute('data-filtered', !!view.filter?.active());
    heading.set({ title: view.title, end: [view.connection && headingConnection, view.search && searchButton, view.filter && filterMenu.el] });
    filterMenu.refresh();
  }

  // Where no list beside it shows the computer's signal, the bar in sight does, by one button (connection.js): in
  // portrait the layer's, the terminal's or its overview's, or the tool's. Landscape lists the computers beside the
  // view, each with its signal, and a page about all computers names none: the button rests out of sight.
  function placeConnection() {
    const at = !isPortrait() ? { slot: landscapeSlot }
      : layer.view ? { slot: layer.slot, computer: layer.view.computer }
      : place.tool === 'terminal' ? portrait.bar ?? { slot: landscapeSlot }
      : portraitView?.leaf ? { slot: portraitTop.slot, computer: selection() ?? undefined }
      : portraitView?.connection ? { slot: headingConnection, computer: selection() ?? undefined }
      : { slot: landscapeSlot };
    if (connection.button.parentElement !== at.slot) moveChild(at.slot, connection.button);
    connection.update(at.computer == null ? undefined : getComputer(at.computer));
  }

  function layoutChanged() {
    filter.reset();
    // The other layout starts on all computers and the tool's list, as a tool chosen by hand does.
    go({ type: 'all' });
    portrait.toList();
    bar.relabel();
    settings.layoutChanged();
    layer.layout();
    portrait.layoutChanged();
    tools[place.tool]?.refresh();
    drawBar();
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
  // One step back inside the workspace: the layer, then what the terminals or the tool have open, then their own levels
  // down to where the workspace was entered. False when none is left: every way back then leaves (leaveForHome).
  function stepBack() {
    return layer.close() || (place.tool === 'terminal' || !isPortrait() ? portrait.back() : toolBack());
  }
  function leaveForHome() {
    leaving = true;
    const above = history.state?.deskway === terminalToolGuard ? 2 : 1;
    if (history.state?.back) history.go(-above);
    else backTo('list');
  }
  const unobserve = source.onChange(refresh);
  const unoffer = source.onOffer((link, message) => files.fileOffer(link, message));
  apply(undefined, move);
  want(move);
  if (fromPage) enteredAt(move);
  windowControlsOverlay.addEventListener('change', () => { align(); workspace.relabel(); }, { signal });
  window.addEventListener('pagehide', () => workspace.checkpoint(), { signal });

  let language = currentLang();
  function relabel() {
    if (language === currentLang()) return;
    language = currentLang();
    // The bar and Settings can be outside the workspace root. Relabel them in place too.
    applyTexts();
    searchButton.ariaLabel = t('terminal.search');
    filterMenu.el.querySelector('button').ariaLabel = t('terminal.portrait.filter');
    files.relabel();
    for (const tool of Object.values(tools)) tool.relabel?.();
    workspace.relabel();
    drawBar();
    refresh();
  }

  // The settings page's content: shown in that page, back here when it is left.
  const settingsContent = $('settings');
  const settingsHere = h('div', { hidden: true }, settingsContent);
  root.append(settingsHere);
  // The hidden workspace stays in the document so its parts can find each other by id.
  return { signal, move(next, { fromPage = false } = {}) { go(next); if (fromPage) enteredAt(next); }, settings: {
    el: settingsContent, relabel,
    shown() { workspace.settingsShown(); },
    left() { workspace.settingsLeft(); settingsHere.append(settingsContent); },
  }, leave() {
    tools[place.tool]?.hide();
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
    pushGuard();
    files.resume();
    viewport();
    apply();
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
