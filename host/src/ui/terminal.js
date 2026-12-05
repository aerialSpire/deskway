import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { SCROLLBACK_VALUES } from '../../../web/static/js/terminal-scrollback.js';
import { MAX_TEXT_SIZE, MIN_TEXT_SIZE, textSize } from '../../../web/static/js/terminal-text-size.js';
import { h as groupElement, svg, ICONS } from './js/dom.js';
import { loadTerminalFont, terminalFont } from './js/terminal-font.js';
import { TerminalImeAnchor } from './js/terminal-ime-anchor.js';
import { TerminalSearch } from './js/terminal-search.js';
import { enableUnicode11 } from './js/terminal-unicode.js';
import { TerminalChannel } from './js/session/terminal-channel.js';
import { installTerminalLinks } from './js/session/terminal-interaction.js';
import { Control, PaneMsg, TerminalMsg, validate } from './js/proto.js';
import { closeDropdown, dropdown, menuSeparator, moreButton } from './js/views/menu.js';
import { confirmation } from './confirmation.js';
import { dialogKeys, showDialog } from './js/confirmation.js';
import { windowButton, windowIcon } from './window-buttons.js';
import { stepper } from './js/views/stepper.js';
import { clampRatio, emptyLayout, leaves, paneTab, reduceLayout } from './terminal-layout.js';
import { actions, chord, chordLabel, defaults, preferences, shellSelection } from './terminal-settings.js';
import { fitDirectory, paneTitle } from './terminal-title.js';
import { groupMark, groupSidebar, sidebarExpanded, sidebarSections } from './terminal-groups.js';
import { groupActions, groupName } from '../../../web/static/js/terminal-groups.js';

const encoder = new TextEncoder();
const panes = new Map();
const links = new Map();
const closing = new Set();
const created = new Set();
const confirm = $('confirm');
const settings = $('settings');
const confirmAction = $('confirm-action');
let pendingConfirmation;
const closeSettings = () => settings.close();
dialogKeys(settings, { enter: closeSettings, escape: closeSettings });
const setConfirm = confirmation(confirm, $('confirm-cancel'), confirmAction, (allow) => {
  const run = pendingConfirmation;
  pendingConfirmation = undefined;
  setConfirm(false);
  hitRegions();
  if (allow) run?.();
});

const titleBar = document.querySelector('.hbar');
const windowButtons = titleBar.querySelector('.window-buttons');
const minimize = windowButton('minimize', 'minimize', 'panel.minimize_aria', () => send({ cmd: 'minimize' }));
const maximize = windowButton('maximize', 'maximize', 'terminal.maximize', () => send({ cmd: 'toggle-maximize' }));
const maximizeIcon = maximize.firstElementChild;
const restoreIcon = windowIcon('restore');
restoreIcon.setAttribute('hidden', '');
maximize.append(restoreIcon);
windowButtons.append(minimize, maximize, windowButton('window-close', 'close', 'common.close', () => send({ cmd: 'close' })));
document.querySelector('.dialog-head').append(windowButton('settings-close', 'close', 'common.close', () => settings.close()));
let serial = 0, rows, epoch, restored, layout = emptyLayout(), pending, first = true;
let groups, groupRequest, groupFailed = false, groupTimer, sidebarPending = false;
let fonts = [], mac = false, homeDirectory, prefs, recording, visibleTree;
const shippedName = 'Maple Mono';
let shellRequest, shellSnapshot, shellFailed = false;
let tabMenu, menuPane, paneDrag;
// Each tab's element, kept from one render to the next so that becoming current moves (CSS
// transitions) instead of jumping; the tab shown last, to fade its panes in when another is chosen.
const tabElements = new Map();
let tabsDrawn = false, shownTab;
const selected = () => layout.tabs.find(({ id }) => id === (paneDrag?.tab ?? layout.selected));
const focused = () => panes.get(selected()?.focus);
const searchLabels = () => ({ search: t('terminal.search'), previous: t('terminal.previous'), next: t('terminal.next'), close: t('common.close') });
const search = new TerminalSearch(searchLabels(), () => focused()?.term?.focus());
const status = (id) => rows?.find((row) => row.id === id);
const busy = (row) => row?.attached && !row.here;
const actionName = (action) => t(`terminal.${action}`);

function save() {
  send({ cmd: 'save', state: { version: 1, prefs, epoch, layout } });
}

function change(event) {
  layout = reduceLayout(layout, event);
  render();
  save();
}

function ask(title, detail, label, run) {
  if (confirm.open) return;
  $('question').textContent = title;
  $('detail').textContent = detail;
  confirmAction.textContent = label;
  pendingConfirmation = run;
  setConfirm(true);
  hitRegions();
}

function take(pane) {
  const row = status(pane.id);
  if (!busy(row)) return;
  if (!pane.bound) { pane.takeOnBind = true; return; }
  ask(t('terminal.window_take_title', row), t('terminal.window_take_detail', { device: row.name }),
    t('terminal.window_take'), () => {
      if (!links.has(pane.serial) || row.holder_rev !== status(pane.id)?.holder_rev) return;
      mount(pane);
      pane.stream.start({ t: PaneMsg.TAKE, id: pane.id, holder_rev: row.holder_rev, rows: pane.term.rows, cols: pane.term.cols });
    });
}

function closePane(pane) {
  if (!pane?.stream?.attached || busy(status(pane.id))) return;
  const stream = pane.stream;
  ask(t('terminal.window_close_title', pane), t('terminal.window_close_detail'), t('common.close'),
    () => { if (pane.stream === stream) stream.terminate(); });
}

function closeTab(tab) {
  const ids = leaves(tab.tree);
  const held = ids.map((id) => [id, panes.get(id)?.stream])
    .filter(([id, stream]) => stream?.attached && !busy(status(id)));
  const occupied = ids.map(status).filter(busy);
  const detail = [
    held.length > 1 ? t('terminal.tab_close_detail') : held.length ? t('terminal.window_close_detail') : '',
    ...occupied.map((row) => t('terminal.window_stays', { id: row.id, device: row.name })),
  ].filter(Boolean).join('\n');
  const revision = ids.map((id) => status(id)?.holder_rev);
  ask(t('terminal.close_tab'), detail, t('common.close'), () => {
    if (ids.some((id, i) => status(id)?.holder_rev !== revision[i])) return;
    for (const [id, stream] of held) {
      if (panes.get(id)?.stream === stream && stream.terminate()) closing.add(id);
    }
    layout = reduceLayout(layout, { type: 'dismiss', id: tab.id, busy: occupied.map(({ id }) => id) });
    reconcile();
    save();
  });
}

function fit(pane) {
  if (!pane?.screen.clientWidth || !pane.screen.clientHeight || !pane.fit) return;
  pane.fit.fit();
  if (pane.stream?.attached) pane.stream.size(pane.term.rows, pane.term.cols);
}

function message(key) {
  $('status').textContent = key ? t(key) : '';
  $('status').hidden = !key;
}

function localTerminalLinks(screen, term) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  let press;
  screen.addEventListener('pointerdown', (event) => {
    press = event.isPrimary && event.button === 0
      ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  }, options);
  const moved = (event) => {
    if (press?.id === event.pointerId && (event.clientX !== press.x || event.clientY !== press.y)) press = null;
  };
  screen.addEventListener('pointermove', moved, options);
  screen.addEventListener('pointerup', moved, options);
  for (const type of ['pointerleave', 'pointercancel']) {
    screen.addEventListener(type, (event) => {
      if (event.target === screen && press?.id === event.pointerId) press = null;
    }, options);
  }
  const provider = installTerminalLinks(term, (event, url) => {
    if (!press || event.button !== 0 || event.detail !== 1) return;
    press = null;
    event.preventDefault();
    send({ cmd: 'open-url', url: url.href });
  });
  return {
    dispose() {
      listeners.abort();
      provider.dispose();
    },
  };
}

function mount(pane) {
  if (search.term === pane.term) search.close();
  pane.stream?.dispose();
  pane.terminalLinks?.dispose();
  pane.term?.dispose();
  // New panes and background tabs can mount before their elements enter the document.
  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue(name).trim();
  const fontFamily = terminalFont(prefs.family, pane.shippedFont);
  $('sample').style.fontFamily = fontFamily;
  const term = new Terminal({
    allowProposedApi: true,
    scrollback: prefs.scrollback, fontFamily, fontSize: prefs.size, rightClickSelectsWord: false,
    theme: { background: color('--screen'), foreground: color('--dark-ink'), cursor: color('--dark-ink'),
      selectionBackground: color('--dark-key-down') },
  });
  const fitter = new FitAddon();
  term.loadAddon(fitter);
  enableUnicode11(term);
  term.open(pane.screen);
  term.loadAddon(new TerminalImeAnchor());
  Object.assign(pane, { term, fit: fitter, terminalLinks: localTerminalLinks(pane.screen, term) });
  pane.stream = new TerminalChannel(pane.channel, (data, done) => term.write(data, done), (event) => {
    if (pane.term !== term) return;
    if (event.t === TerminalMsg.OPENED) {
      fit(pane);
      if (focused() === pane && !pane.nameField && !search.term && !document.querySelector('dialog[open]')) term.focus();
    } else if (event.t === TerminalMsg.ERROR) {
      message(event.why === 'close' ? 'terminal.close_failed' : 'terminal.open_failed');
      if (closing.delete(pane.id)) reconcile();
    }
  });
  term.onSelectionChange(() => { if (menuPane === pane) contextMenu.refresh(); });
  term.onData((value) => pane.stream.input(encoder.encode(value)));
  term.onBinary((value) => pane.stream.input(Uint8Array.from(value, (char) => char.charCodeAt(0))));
  fit(pane);
}

function connect(id, target) {
  const link = ++serial;
  const channel = {
    readyState: 'connecting',
    send(data) {
      const binary = typeof data !== 'string';
      send({ cmd: 'send', id: link, binary, data: binary ? btoa(String.fromCharCode(...data)) : data });
    },
    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed';
      send({ cmd: 'disconnect', id: link });
    },
  };
  const label = h('div', { class: 'pane-label' });
  const who = h('p');
  const button = h('button', { class: 'btn primary', type: 'button' });
  // Under the heading only: a taken pane still shows its name and can be dragged by it.
  const overlay = h('div', { class: 'pane-taken' }, h('div', {}, who, button));
  overlay.hidden = true;
  const screen = h('div', { class: 'emulator' });
  // The screen turns inert while taken, so the overlay is its sibling, not its child.
  const el = h('section', { class: 'pane' }, label, h('div', { class: 'pane-body' }, screen, overlay));
  const pane = { id, target, channel, el, label, screen, overlay, who, button, serial: link };
  screen.addEventListener('focusin', () => {
    if (pane.stream?.attached) pane.channel.send(JSON.stringify({ t: PaneMsg.FOCUS }));
  });
  button.onclick = () => take(pane);
  label.onpointerdown = (event) => startPaneDrag(event, pane);
  el.onpointerdown = (event) => {
    if (!event.defaultPrevented && !event.target.closest('button')) selectPane(pane);
  };
  screen.addEventListener('contextmenu', (event) => {
    // The emulator owns right-clicks on xterm's helper textarea too.
    event.preventDefault();
    if (event.button !== 2 || !pane.term || !pane.id || pane.term.modes.mouseTrackingMode !== 'none') return;
    selectPane(pane);
    pane.term.focus();
    menuPane = pane;
    contextMenu.open({ x: event.clientX, y: event.clientY });
  });
  if (id !== null) panes.set(id, pane);
  links.set(link, pane);
  send({ cmd: 'connect', id: link });
  return pane;
}

function disconnect(pane) {
  if (paneDrag?.pane === pane) endPaneDrag();
  if (menuPane === pane) {
    contextMenu.close();
    menuPane = undefined;
  }
  if (search.term === pane.term) search.close();
  pane.stream?.dispose();
  pane.channel.close();
  pane.terminalLinks?.dispose();
  pane.term?.dispose();
  pane.nameField = undefined;
  pane.headingSize?.disconnect();
  pane.el.remove();
  links.delete(pane.serial);
  panes.delete(pane.id);
}

function queryShell(request) {
  shellRequest = { link: ++serial, request };
  renderShellSelection();
  send({ cmd: 'connect', id: shellRequest.link });
}

function renderShellSelection() {
  const { choices, current, disabled } = shellSelection(shellSnapshot, !!shellRequest);
  shellPicker(choices.map(({ id, name }) => [id, name]), current, disabled);
  $('shell-warning').hidden = !shellFailed;
  $('shell-warning').textContent = shellFailed ? t('terminal.shell_set_failed') : '';
}

function shellReply(event) {
  if (validate('control', event)) return;
  const { request } = shellRequest;
  if (request.t === Control.SHELLS && event.t === Control.SHELL_SETTINGS) {
    shellSnapshot = event;
  } else if (request.t === Control.SET_SHELL && event.t === Control.SET_SHELL_RESULT && request.seq === event.seq) {
    shellFailed = !event.ok;
    if (settings.open && event.ok) { queryShell({ t: Control.SHELLS }); return; }
  } else return;
  shellRequest = undefined;
  renderShellSelection();
}

window.terminalConnected = async (id) => {
  if (id === groupRequest?.link) {
    send({ cmd: 'send', id, binary: false, data: JSON.stringify(groupRequest.request) });
    return;
  }
  if (id === shellRequest?.link) {
    send({ cmd: 'send', id, binary: false, data: JSON.stringify(shellRequest.request) });
    return;
  }
  const pane = links.get(id);
  if (!pane) return;
  const shippedFont = await loadTerminalFont();
  if (links.get(id) !== pane) return;
  pane.shippedFont = shippedFont;
  pane.channel.readyState = 'open';
  mount(pane);
  const bind = { t: PaneMsg.BIND, id: pane.id, rows: pane.term.rows, cols: pane.term.cols, group: pane.target?.group };
  if (pane.id === null) pane.stream.start(bind);
  else pane.channel.send(JSON.stringify(bind));
};

window.terminalMessage = (id, binary, data) => {
  if (id === groupRequest?.link && !binary) {
    const reply = JSON.parse(data);
    if (reply.t === Control.TERMINAL_GROUP_RESULT && reply.seq === groupRequest.request.seq) {
      finishGroupRequest(!reply.ok);
    }
    return;
  }
  if (id === shellRequest?.link) {
    if (!binary) shellReply(JSON.parse(data));
    return;
  }
  const pane = links.get(id);
  if (!pane) return;
  if (!binary) {
    const event = JSON.parse(data);
    if (event.t === PaneMsg.BOUND) {
      pane.bound = true;
      pane.shell = event.shell;
      if (pane.id === null) {
        pane.id = event.id;
        panes.set(pane.id, pane);
        if (!status(pane.id)) created.add(pane.id);
        pending = undefined;
        change({ ...pane.target, type: 'open', id: pane.id });
        reconcile();
      } else {
        render();
      }
      if (pane.takeOnBind) { pane.takeOnBind = false; take(pane); }
      return;
    }
    if (event.t === PaneMsg.SEND_UNAVAILABLE) {
      pane.sendNotice?.remove();
      const notice = pane.sendNotice = h('div', { class: 'notice terminal-send-unavailable', role: 'status' },
        t('terminal.send_unavailable'));
      pane.screen.parentElement.append(notice);
      setTimeout(() => notice.remove(), 4000);
      return;
    }
    if (event.t === PaneMsg.ATTACH_READY) {
      mount(pane);
      pane.stream.size(pane.term.rows, pane.term.cols, pane.id);
      return;
    }
  }
  pane.channel.onmessage?.({ data: binary ? Uint8Array.from(atob(data), (char) => char.charCodeAt(0)).buffer : data });
};

window.terminalEnded = (id) => {
  if (id === groupRequest?.link) { finishGroupRequest(true); return; }
  if (id === shellRequest?.link) {
    shellFailed = shellRequest.request.t === Control.SET_SHELL;
    if (!shellFailed) shellSnapshot = undefined;
    shellRequest = undefined;
    renderShellSelection();
    return;
  }
  const pane = links.get(id);
  if (!pane) return;
  pane.channel.readyState = 'closed';
  pane.channel.onclose?.();
  disconnect(pane);
  if (pending === pane) pending = undefined;
  if (created.delete(pane.id)) reconcile();
};

function open(direction, pane = focused(), group) {
  if (!rows || pending) return;
  const tab = pane ? paneTab(layout, pane.id) : selected();
  pending = connect(null, { tab: tab?.id, focus: pane?.id ?? tab?.focus, direction, group });
}

function selectGroupTerminal(row) {
  closeDropdown();
  search.close();
  const tab = paneTab(layout, row.id);
  if (tab) {
    layout = reduceLayout(layout, { type: 'select', id: tab.id });
    change({ type: 'focus', id: row.id });
  } else change({ type: 'open', id: row.id });
  const pane = panes.get(row.id);
  if (busy(row)) take(pane);
  else pane?.term?.focus();
}

const wideSidebar = matchMedia('(min-width: 900px)');
const groupDialog = $('group-dialog');

function groupDialogBody(title, body, submit) {
  closeDropdown();
  $('group-dialog-title').textContent = title;
  $('group-dialog-content').replaceChildren(body);
  $('group-dialog-cancel').textContent = t('common.cancel');
  $('group-dialog-cancel').onclick = () => groupDialog.close();
  $('group-dialog-save').textContent = t('common.save');
  $('group-dialog-save').hidden = !submit;
  $('group-dialog-error').hidden = true;
  $('group-dialog-form').onsubmit = (event) => {
    event.preventDefault();
    if (submit?.()) groupDialog.close();
  };
  showDialog(groupDialog);
  hitRegions();
}

groupDialog.addEventListener('close', () => hitRegions());

function groupField(title, value, run, isName) {
  const field = h('input', { class: 'input', value, type: 'text', 'aria-label': title });
  groupDialogBody(title, field, () => {
    const text = field.value.trim();
    if (isName && (!text || [...text].length > 40)) {
      $('group-dialog-error').textContent = t('terminal.groupNameInvalid');
      $('group-dialog-error').hidden = false;
      return false;
    }
    run(text);
    return true;
  });
  field.select();
}

function editGroup(change) {
  if (!rows || groupRequest) return;
  const link = ++serial;
  groupRequest = { link, request: { t: Control.TERMINAL_GROUP, seq: link, op: change } };
  groupFailed = false;
  renderSidebar();
  send({ cmd: 'connect', id: link });
}

function finishGroupRequest(failed) {
  groupRequest = undefined;
  groupFailed = failed;
  renderSidebar();
}

function sidebarActions() {
  return groupActions({ t, groups, edit: editGroup, open: (group) => open(undefined, focused(), group),
    input: (title, value, run) => groupField(title, value, run, true),
    directory: (group, run) => groupField(t('terminal.groupDirectory'), group.directory ?? '', run, false),
    choose: (title, choices) => groupDialogBody(title, h('div', { class: 'group-dialog-choices' },
      choices.map(([label, run, color]) => groupElement('button', { class: 'btn compact', type: 'button', onclick: () => {
        groupDialog.close();
        run();
      } }, color && groupMark(h, { color }), label)))),
    confirm: (title, label, run) => ask(title, '', label, run),
  });
}

function toggleSidebar(group) {
  prefs.groupsExpanded = group ? true : !sidebarExpanded(prefs.groupsExpanded, wideSidebar.matches);
  renderSidebar();
  save();
  if (group) [...$('group-sidebar-list').children].find((section) => section.dataset.group === group)?.scrollIntoView({ block: 'nearest' });
}

const sidebarList = $('group-sidebar-list');

function flushSidebar() {
  queueMicrotask(() => { if (sidebarPending) renderSidebar(); });
}

sidebarList.addEventListener('focusout', flushSidebar);
sidebarList.addEventListener('toggle', flushSidebar, true);

function renderSidebar() {
  clearTimeout(groupTimer);
  $('group-sidebar').hidden = !rows || !groups || !prefs;
  if ($('group-sidebar').hidden) { sidebarPending = false; return; }
  const expanded = sidebarExpanded(prefs.groupsExpanded, wideSidebar.matches);
  $('group-sidebar').classList.toggle('sidebar-compact', !expanded);
  $('group-sidebar').setAttribute('aria-label', t('terminal.groupSidebar'));
  $('group-toggle').textContent = expanded ? '«' : '»';
  $('group-toggle').setAttribute('aria-label', t('terminal.groupSidebar'));
  $('group-toggle').setAttribute('aria-expanded', String(expanded));
  $('group-create').hidden = !expanded;
  $('group-create').disabled = !!groupRequest;
  $('group-create').setAttribute('aria-label', t('terminal.groupCreate'));
  $('group-warning').hidden = !groupFailed || !expanded;
  $('group-warning').textContent = groupFailed ? t('terminal.groupFailed') : '';
  const now = Date.now() / 1000;
  const sections = sidebarSections(groups, rows, now, t, (row) => paneTitle(row, prefs.titleMode, homeDirectory, !mac).text);
  const next = Math.min(...sections.flatMap(({ rows }) => rows.map((row) => row.recentUntil ?? Infinity)));
  if (Number.isFinite(next)) groupTimer = setTimeout(renderSidebar, (next - now) * 1000);
  if (sidebarList.querySelector('[role="menu"]:not([hidden]), .group-sidebar-row :focus')) {
    sidebarPending = true;
    return;
  }
  sidebarPending = false;
  sidebarList.replaceChildren(...groupSidebar({ h: groupElement, t, groups, sections, expanded, actions: sidebarActions(),
    selected: focused()?.id, select: selectGroupTerminal, drag: startSidebarDrag, toggle: toggleSidebar,
    menu: (key, name, commands) => dropdown(key, moreButton(t('terminal.groupMenu', { name })),
      (item) => commands.map(([label, run]) => item(label, run)), { floating: 'top-layer', className: 'host-menu' }),
  }));
}

$('group-toggle').onclick = () => toggleSidebar();
$('group-create').onclick = () => sidebarActions().create();
wideSidebar.addEventListener('change', renderSidebar);

function tabLabel(tab) {
  const ids = leaves(tab.tree);
  const [before, after] = t('terminal.window_tab', { id: '\u0001' }).split('\u0001');
  const content = h('span', { class: 'tab-title' }, before);
  ids.forEach((id, i) => content.append(i ? ' · ' : '', h('span', { class: busy(status(id)) ? 'warn' : '' }, String(id))));
  content.append(after);
  return content;
}

function select(id) {
  closeDropdown();
  search.close();
  change({ type: 'select', id });
  focused()?.term?.focus();
}

function selectPane(pane) {
  if (!pane.id || paneDrag?.active || focused() === pane) return;
  layout = reduceLayout(layout, { type: 'focus', id: pane.id });
  showFocus();
  save();
}

const paneArea = $('pane-area');
const dropPreview = $('pane-drop-preview');
const PANE_DRAG_THRESHOLD = 4;
const TAB_HOVER_MS = 300;

function startPaneDrag(event, pane) {
  if (paneDrag || !event.isPrimary || event.button !== 0 || event.target.closest('.dropdown, button, input')) return;
  capturePaneDrag(event, pane, false);
}

function startSidebarDrag(event, id) {
  if (paneDrag || !event.isPrimary || event.button !== 0) return;
  capturePaneDrag(event, { id, el: event.currentTarget }, true);
}

function capturePaneDrag(event, pane, sidebar) {
  paneDrag = { pane, sidebar, pointer: event.pointerId, x: event.clientX, y: event.clientY,
    tab: layout.selected, origin: layout.selected };
  // This element stays attached when the panes are replaced during a tab preview.
  if (!sidebar) paneArea.setPointerCapture(event.pointerId);
  hitRegions();
}

function paneDropTarget(event) {
  const { clientX, clientY } = event;
  const el = document.elementFromPoint(clientX, clientY);
  const tab = el?.closest('[data-tab-id]');
  if (tab) return { tab: Number(tab.dataset.tabId) };
  const add = $('add').getBoundingClientRect();
  const tabEnd = $('tabs').getBoundingClientRect().right;
  if (!paneDrag.sidebar && (el === $('drag') || (el === titleBar && clientX >= tabEnd && clientX < add.left))) {
    return { action: { type: 'move-to-new-tab' }, rect: new DOMRect(add.left - 3, add.top, 2, add.height) };
  }
  const pane = el?.closest('.pane');
  const target = Number(pane?.dataset.paneId);
  if (!pane || target === paneDrag.pane.id) return {};
  const rect = pane.getBoundingClientRect();
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  const nearest = Math.min(x, 1 - x, y, 1 - y);
  const acrossTabs = paneDrag.sidebar ? paneTab(layout, paneDrag.pane.id)?.id !== paneDrag.tab : paneDrag.tab !== paneDrag.origin;
  if (nearest >= .25) return acrossTabs || paneDrag.sidebar ? {} : { action: { type: 'swap-panes', target }, rect };

  const side = nearest === x ? 'left' : nearest === 1 - x ? 'right' : nearest === y ? 'up' : 'down';
  const horizontal = side === 'left' || side === 'right';
  const width = horizontal ? rect.width / 2 : rect.width;
  const height = horizontal ? rect.height : rect.height / 2;
  return {
    action: { type: acrossTabs ? 'move-to-tab' : 'move-pane', tab: paneDrag.tab, target, side },
    rect: new DOMRect(side === 'right' ? rect.right - width : rect.left,
      side === 'down' ? rect.bottom - height : rect.top, width, height),
  };
}

function trackPaneDrag(event) {
  const drag = paneDrag;
  if (drag?.pointer !== event.pointerId) return;
  if (!drag.active) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= PANE_DRAG_THRESHOLD) return;
    if (drag.sidebar) paneArea.setPointerCapture(event.pointerId);
    drag.active = true;
    closeDropdown();
    search.close();
    drag.pane.el.classList.add('dragged');
    document.body.classList.add('pane-dragging');
  }
  const { action, rect, tab } = paneDropTarget(event);
  if (tab !== drag.hover) {
    clearTimeout(drag.timer);
    drag.hover = tab;
    if (tab != null && tab !== drag.tab) {
      drag.timer = setTimeout(() => {
        if (!layout.tabs.some(({ id }) => id === tab)) return;
        drag.tab = tab;
        render();
      }, TAB_HOVER_MS);
    }
  }
  dropPreview.hidden = !rect;
  if (rect) {
    dropPreview.classList.toggle('tab-insertion', action.type === 'move-to-new-tab');
    for (const key of ['left', 'top', 'width', 'height']) dropPreview.style[key] = rect[key] + 'px';
  }
}

function endPaneDrag(event) {
  const drag = paneDrag;
  if (!drag) return;
  const action = event && drag.active ? paneDropTarget(event).action : null;
  paneDrag = undefined;
  clearTimeout(drag.timer);
  if (paneArea.hasPointerCapture(drag.pointer)) paneArea.releasePointerCapture(drag.pointer);
  dropPreview.hidden = true;
  drag.pane.el.classList.remove('dragged');
  document.body.classList.remove('pane-dragging');
  hitRegions();
  if (action) {
    const { id } = drag.pane;
    if (drag.sidebar && !paneTab(layout, id)) layout = reduceLayout(layout, { type: 'open', id });
    movePane({ ...action, id });
  }
  else if (drag.tab !== layout.selected) {
    render();
    focused()?.term?.focus();
  }
}

window.addEventListener('pointermove', trackPaneDrag);
window.addEventListener('pointerup', (event) => {
  if (paneDrag?.pointer === event.pointerId) endPaneDrag(event);
});
window.addEventListener('pointercancel', (event) => {
  if (paneDrag?.pointer === event.pointerId) endPaneDrag();
});
paneArea.onlostpointercapture = (event) => {
  if (event.target === paneArea && paneDrag?.pointer === event.pointerId) endPaneDrag();
};
window.addEventListener('blur', () => endPaneDrag());

function showFocus() {
  const pane = focused();
  if (search.term && (search.term !== pane?.term || busy(status(pane.id)))) search.close();
  for (const item of panes.values()) item.el.classList.toggle('focused', item === pane);
}

function splitView(tree, tab, path = []) {
  if (typeof tree === 'number') {
    const { el } = panes.get(tree);
    // A pane that was in a split keeps that share; alone again, it fills its place.
    el.style.flex = '';
    return el;
  }
  const first = splitView(tree.first, tab, [...path, 'first']);
  const second = splitView(tree.second, tab, [...path, 'second']);
  const seam = h('div', { class: 'gap' });
  const root = h('div', { class: 'split ' + tree.direction }, first, seam, second);
  function resize(ratio) {
    first.style.flex = String(ratio);
    second.style.flex = String(1 - ratio);
  }
  resize(tree.ratio);
  let ratio;
  seam.onpointerdown = (event) => seam.setPointerCapture(event.pointerId);
  seam.onpointermove = (event) => {
    if (!seam.hasPointerCapture(event.pointerId)) return;
    const rect = root.getBoundingClientRect();
    ratio = clampRatio(tree.direction === 'right' ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height);
    resize(ratio);
  };
  seam.onlostpointercapture = () => {
    if (ratio != null) change({ type: 'resize', id: tab.id, path, ratio });
    ratio = undefined;
  };
  return root;
}

const titleMeasure = document.createElement('canvas').getContext('2d');
const displayedTitle = (pane) => paneTitle(status(pane.id), prefs.titleMode, homeDirectory, !mac);

function renderPaneTitle(pane) {
  const label = pane.titleLabel;
  if (!label || pane.nameField) return;
  const { text, path } = displayedTitle(pane);
  if (path) {
    const style = getComputedStyle(label);
    titleMeasure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  }
  const shown = path ? fitDirectory(text, label.clientWidth, (value) => titleMeasure.measureText('· ' + value).width) : text;
  label.textContent = shown ? '· ' + shown : '';
  label.toggleAttribute('data-directory', !!path);
  if (path) label.title = path;
  else label.removeAttribute('title');
}

function renamePane(pane) {
  if (pane.nameField) return pane.nameField.focus();
  selectPane(pane);
  const label = pane.titleLabel;
  const field = h('input', { type: 'text', class: 'input', maxlength: 64, 'aria-label': t('terminal.rename_pane') });
  field.value = displayedTitle(pane).text;
  pane.nameField = field;
  label.removeAttribute('title');
  label.classList.add('editing');
  label.replaceChildren(h('span', { 'aria-hidden': 'true' }, '·'), field);
  function finish(save) {
    if (pane.nameField !== field) return;
    pane.nameField = undefined;
    if (save && pane.channel.readyState === 'open') {
      pane.channel.send(JSON.stringify({ t: PaneMsg.RENAME, name: field.value }));
    }
    label.classList.remove('editing');
    renderPaneTitle(pane);
  }
  field.onblur = () => finish(true);
  field.onkeydown = (event) => {
    if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    finish(event.key === 'Enter');
    if (focused() === pane) pane.term?.focus();
  };
  field.focus();
  field.select();
}

function renderPaneHeading(pane, row) {
  if (!pane.titleLabel) {
    pane.heading = h('b');
    pane.groupLabel = h('span', { class: 'pane-group', hidden: true });
    pane.titleLabel = h('span', { class: 'pane-title' });
    pane.headingSize = new ResizeObserver(() => renderPaneTitle(pane));
    pane.headingSize.observe(pane.titleLabel);
    pane.splitButton = h('button', { class: 'btn on-dark icon inline', type: 'button' }, $('split-icon').content.cloneNode(true));
    pane.splitMenu = dropdown('pane-split:' + pane.id, pane.splitButton, (item) => paneSplitItems(item, pane),
      { floating: 'top-layer', className: 'host-menu' });
    pane.closeButton = h('button', { class: 'btn on-dark icon inline', type: 'button' },
      svg(ICONS.close));
    pane.closeButton.onclick = () => closePane(pane);
    pane.label.append(pane.heading, pane.groupLabel, pane.titleLabel, pane.splitMenu.el, pane.closeButton);
  }
  pane.splitButton.setAttribute('aria-label', t('terminal.split_pane'));
  pane.closeButton.setAttribute('aria-label', t('terminal.close_pane'));
  pane.closeButton.hidden = !!busy(row);
  pane.heading.textContent = [t('terminal.window_tab', { id: pane.id }), pane.shell ?? row?.shell].filter(Boolean).join(' · ');
  const group = groups?.find((group) => group.id === row?.group);
  pane.groupLabel.hidden = !group;
  if (group) {
    pane.groupLabel.replaceChildren(groupMark(h, group), h('bdi', {}, groupName(group, t)));
    pane.groupLabel.title = group.directory ?? groupName(group, t);
  }
  pane.splitMenu.refresh();
  renderPaneTitle(pane);
}

// An entrance played once: `cls` starts the CSS animation `name`, and goes when that ends (not when
// another animation of the element or its pseudo-elements does).
function playOnce(el, cls, name) {
  el.classList.add(cls);
  const ended = (event) => {
    if (event.animationName !== name) return;
    el.classList.remove(cls);
    el.removeEventListener('animationend', ended);
  };
  el.addEventListener('animationend', ended);
}

function render() {
  const activeTab = selected();
  const tabEls = layout.tabs.map((tab) => {
    const active = tab === activeTab;
    const id = tab.id;
    let el = tabElements.get(id);
    if (!el) {
      el = h('div', { class: 'tab', role: 'tab', 'data-tab-id': id });
      el.onclick = (event) => { if (!event.target.closest('button, .dropdown')) select(id); };
      // A tab opened while the window is up arrives; the ones there when it opens are simply there.
      if (tabsDrawn) playOnce(el, 'entering', 'tab-in');
      tabElements.set(id, el);
    }
    el.setAttribute('aria-selected', String(active));
    el.replaceChildren(tabLabel(tab));
    if (active) {
      const close = h('button', { class: 'btn on-dark icon inline', type: 'button', 'aria-label': t('terminal.close_tab') }, svg(ICONS.close));
      close.onclick = () => closeTab(tab);
      const split = h('button', { class: 'btn on-dark icon inline', id: 'split', type: 'button', 'aria-label': t('terminal.split') }, $('split-icon').content.cloneNode(true));
      const menu = dropdown('split:' + tab.id, split, splitItems,
      { floating: 'top-layer', align: 'start', verticalAnchor: titleBar, className: 'host-menu' });
      menu.el.querySelector('.menu').id = 'split-menu';
      el.append(menu.el, close);
    }
    return el;
  });
  for (const id of [...tabElements.keys()]) if (!layout.tabs.some((tab) => tab.id === id)) tabElements.delete(id);
  // Put back only when the order changed: a tab taken out of the page and put back starts over,
  // without its transition.
  const tabStrip = $('tabs');
  if (tabEls.length !== tabStrip.children.length || tabEls.some((el, i) => tabStrip.children[i] !== el)) tabStrip.replaceChildren(...tabEls);
  const tabList = h('button', { class: 'btn icon compact', type: 'button', 'aria-label': t('terminal.all_tabs') }, svg(ICONS.chevron));
  tabMenu = dropdown('tab-list', tabList, (item) => layout.tabs.map((tab) => {
    const directory = status(tab.focus)?.cwd;
    return item([tabLabel(tab), directory ? h('small', { class: 'tip-text' }, directory) : null], () => select(tab.id));
  }), { floating: 'top-layer', verticalAnchor: titleBar, className: 'host-menu' });
  tabMenu.el.id = 'tab-picker';
  const previousPicker = $('tab-picker');
  tabMenu.el.hidden = previousPicker.hidden;
  previousPicker.replaceWith(tabMenu.el);

  const ids = activeTab ? leaves(activeTab.tree) : [];
  const visible = new Set(ids);
  let untaken;
  for (const { tree } of layout.tabs) for (const id of leaves(tree)) {
    if (!panes.has(id)) connect(id);
    const pane = panes.get(id);
    const row = status(id);
    pane.el.dataset.paneId = id;
    const taken = !!busy(row);
    if (pane.screen.inert && !taken && id === activeTab?.focus) untaken = pane;
    pane.screen.inert = taken;
    pane.overlay.hidden = !taken;
    pane.who.textContent = row ? t('terminal.window_using', { device: row.name, id }) : '';
    pane.button.textContent = t('terminal.window_take');
    // Every pane has its heading, alone in its tab or not, and is closed from there.
    pane.label.hidden = !visible.has(id);
    if (!pane.label.hidden) renderPaneHeading(pane, row);
  }

  if (visibleTree !== activeTab?.tree || ids.some((id) => !$('panes').contains(panes.get(id)?.el))) {
    visibleTree = activeTab?.tree;
    $('panes').replaceChildren(...(activeTab ? [splitView(activeTab.tree, activeTab)] : []));
    // Another tab chosen: its terminals fade in rather than snap.
    if (tabsDrawn && activeTab && activeTab.id !== shownTab) playOnce($('panes').firstElementChild, 'arriving', 'panes-in');
  }
  shownTab = activeTab?.id;
  tabsDrawn = true;
  showFocus();
  renderSidebar();
  overflow();
  for (const id of ids) fit(panes.get(id));
  if (untaken?.stream?.attached && !untaken.nameField && !document.querySelector('dialog[open]')) untaken.term.focus();
}

function overflow() {
  const tabs = $('tabs');
  const over = tabs.scrollWidth > tabs.clientWidth;
  tabs.classList.toggle('overflow', over);
  $('tab-picker').hidden = !over;
  if (!over) tabMenu?.close();
  tabs.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function reconcile() {
  if (!rows) return;
  const newRows = Array.from(created, (id) => ({ id, here: true, attached: true }));
  const live = [...rows, ...newRows].filter(({ id }) => !closing.has(id));
  const next = reduceLayout(layout, { type: 'reconcile', rows: live });
  const changed = JSON.stringify(next) !== JSON.stringify(layout);
  layout = next;
  if (paneDrag && !layout.tabs.some(({ id }) => id === paneDrag.tab)) endPaneDrag();
  const remaining = new Set(layout.tabs.flatMap(({ tree }) => leaves(tree)));
  for (const pane of panes.values()) {
    if (!remaining.has(pane.id) && !closing.has(pane.id)) disconnect(pane);
  }
  render();
  if (changed) save();
}

window.setTerminalStatus = (list, locked, incarnation, definitions) => {
  const previous = rows;
  rows = list;
  groups = definitions;
  $('add').disabled = !list;
  if (!list) {
    endPaneDrag();
    if (!settings.open) closeDropdown();
    for (const pane of links.values()) disconnect(pane);
    pending = undefined;
    $('panes').replaceChildren();
    $('tabs').replaceChildren();
    $('tab-picker').hidden = true;
    message(locked ? 'terminal.window_locked' : 'terminal.window_unavailable');
    renderSidebar();
    return;
  }
  if (!previous) message();
  if (epoch !== incarnation) {
    endPaneDrag();
    for (const pane of links.values()) disconnect(pane);
    pending = undefined;
    closing.clear();
    created.clear();
    epoch = incarnation;
    layout = restored?.epoch === epoch && Array.isArray(restored.layout?.tabs) && Array.isArray(restored.layout.waiting)
      ? restored.layout : emptyLayout();
    restored = undefined;
  }
  const live = new Set(list.map(({ id }) => id));
  for (const id of closing) if (!live.has(id)) closing.delete(id);
  for (const id of created) if (live.has(id)) created.delete(id);
  if (pending) return;
  reconcile();
  if (first && !layout.tabs.length) open();
  first = false;
};

function settingsPicker(label, choose) {
  const value = h('span', { id: label + '-value' });
  const button = h('button', { class: 'btn compact picker menu-trigger', type: 'button',
    'aria-labelledby': label + ' ' + value.id }, value, svg(ICONS.chevron));
  let choices, current;
  const { el, refresh } = dropdown(label, button, (item) => choices.map(([id, name]) =>
    item(name, () => choose(id), { checked: id === current })),
  { floating: 'top-layer', align: 'start', compact: true, minAnchorWidth: true, className: 'host-menu' });
  $(label).parentElement.append(el);
  return (nextChoices, nextValue, disabled = false) => {
    choices = nextChoices;
    current = nextValue;
    value.textContent = choices.find(([id]) => id === current)?.[1] ?? '';
    button.disabled = disabled;
    refresh();
  };
}

const shellPicker = settingsPicker('shell-label', (id) => {
  if (shellRequest || id === shellSnapshot?.current?.id) return;
  shellFailed = false;
  queryShell({ t: Control.SET_SHELL, seq: (serial + 1) >>> 0, id });
});
const historyPicker = settingsPicker('history-label', (lines) => { prefs.scrollback = lines; applyPreferences(); });
const fontPicker = settingsPicker('font-label', (font) => { prefs.family = font; applyPreferences(); });
const titlePicker = settingsPicker('title-mode-label', (mode) => { prefs.titleMode = mode; applyPreferences(); });
const sizeStepper = stepper(MIN_TEXT_SIZE, MAX_TEXT_SIZE, (size) => { prefs.size = textSize(size); applyPreferences(); });
$('text-size-label').parentElement.append(sizeStepper.el);

function renderSettings() {
  renderShellSelection();
  fontPicker([[null, shippedName], ...fonts.map((font) => [font,
    font.toLowerCase() === shippedName.toLowerCase() ? t('terminal.installed_font', { font }) : font,
  ])], prefs.family);
  sizeStepper.update(prefs.size, t('terminal.smaller'), t('terminal.larger'));
  const number = new Intl.NumberFormat(lang() === 'zh-Hant' ? 'zh-TW' : lang());
  historyPicker(SCROLLBACK_VALUES.map((lines) => [lines, number.format(lines)]), prefs.scrollback);
  titlePicker([['program', t('terminal.title_program')], ['cwd', t('terminal.title_directory')]], prefs.titleMode);
  $('sample').style.fontFamily = terminalFont(prefs.family, focused()?.shippedFont);
  $('sample').style.fontSize = prefs.size + 'px';
  $('shortcuts').replaceChildren(...actions.map((action) => {
    const button = h('button', { type: 'button', class: 'btn compact' },
      action === recording ? t('terminal.record') : chordLabel(prefs.bindings[action], mac));
    button.onclick = () => {
      recording = action;
      $('shortcut-warning').hidden = true;
      renderSettings();
    };
    return h('div', { class: 'setting-row dense' }, h('span', {}, actionName(action)), button);
  }));
}

function applyPreferences() {
  for (const pane of panes.values()) {
    renderPaneTitle(pane);
    if (!pane.term) continue;
    pane.term.options.fontFamily = terminalFont(prefs.family, pane.shippedFont);
    pane.term.options.fontSize = prefs.size;
    pane.term.options.scrollback = prefs.scrollback;
    fit(pane);
  }
  renderSettings();
  save();
}

const shortcutActions = {
  right: (pane) => open('right', pane),
  down: (pane) => open('down', pane),
  close_pane: closePane,
  copy: (pane) => {
    const text = pane?.term?.getSelection();
    if (text) send({ cmd: 'copy', text });
  },
  paste: (pane) => {
    if (pane?.stream?.running) send({ cmd: 'paste', id: pane.serial });
  },
  search: (pane) => { if (pane?.term && !pane.screen.inert) search.open(pane.term, $('pane-area')); },
};

function actionItem(item, action, run, disabled = false) {
  const label = chordLabel(prefs.bindings[action], mac);
  return item(actionName(action), run, { disabled, hint: label && h('small', { class: 'menu-hint' }, label) });
}

function splitItems(item, pane) {
  return ['right', 'down'].map((action) => actionItem(item, action, () => shortcutActions[action](pane ?? focused())));
}

function paneSplitItems(item, pane) {
  const source = paneTab(layout, pane.id);
  const tabs = layout.tabs.filter((tab) => tab !== source);
  const submenu = h('div', { class: 'menu host-menu pane-merge-menu', role: 'menu', hidden: true },
    ...tabs.map((tab) => item(tabLabel(tab), () => {
      movePane({ type: 'move-to-tab', id: pane.id, tab: tab.id });
    })));
  const trigger = h('button', { class: 'menu-item pane-merge-trigger', type: 'button', role: 'menuitem',
    disabled: !tabs.length, 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
  t('terminal.merge_pane'), h('span', { 'aria-hidden': 'true' }, '›'));
  function showSubmenu() {
    if (trigger.disabled) return;
    submenu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    const rect = trigger.getBoundingClientRect();
    const width = submenu.offsetWidth;
    const left = rect.right + width <= document.documentElement.clientWidth ? rect.right : rect.left - width;
    submenu.style.left = Math.max(0, left) + 'px';
    submenu.style.top = Math.max(0, Math.min(rect.top, innerHeight - submenu.offsetHeight)) + 'px';
  }
  trigger.onclick = showSubmenu;
  trigger.onpointerenter = showSubmenu;
  const group = h('div', {}, trigger, submenu);
  group.onpointerleave = () => {
    submenu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  };
  return [
    ...splitItems(item, pane), menuSeparator(),
    item(t('terminal.rename_pane'), () => renamePane(pane), { disabled: !pane.bound }), group,
    item(t('terminal.detach_pane'), () => movePane({ type: 'move-to-new-tab', id: pane.id }),
      { disabled: !source || typeof source.tree === 'number' }),
  ];
}

function movePane(event) {
  search.close();
  change(event);
  focused()?.term?.focus();
}

const contextMenu = dropdown('terminal-context', null, (item) => {
  const pane = menuPane;
  const entry = (action, disabled) => actionItem(item, action, () => shortcutActions[action](pane), disabled);
  return [
    entry('copy', !pane.term.hasSelection()), entry('paste'), entry('search'), menuSeparator(),
    ...paneSplitItems(item, pane), menuSeparator(), entry('close_pane'),
  ];
}, { className: 'host-menu' });
contextMenu.el.id = 'terminal-context-menu';
document.body.append(contextMenu.el);

window.terminalPaste = (id, text) => {
  const pane = links.get(id);
  if (pane?.stream?.running) pane.term.paste(text);
};

window.addEventListener('keydown', (event) => {
  if (event.target.closest?.('.pane-title input, #group-dialog')) return;
  if (event.key === 'Escape' && paneDrag) {
    event.preventDefault();
    event.stopPropagation();
    endPaneDrag();
    return;
  }
  if (!prefs || event.defaultPrevented) return;
  if (recording && settings.open) {
    const candidate = chord(event);
    if (!candidate && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key !== 'Escape') {
      const used = actions.find((action) => action !== recording && prefs.bindings[action] === candidate);
      if (used) {
        $('shortcut-warning').textContent = t('terminal.shortcut_conflict', { chord: chordLabel(candidate, mac), action: actionName(used) });
        $('shortcut-warning').hidden = false;
        return;
      }
      prefs.bindings[recording] = candidate;
      save();
    }
    recording = undefined;
    $('shortcut-warning').hidden = true;
    renderSettings();
    return;
  }
  if (confirm.open || settings.open) return;
  if (search.escape(event) || search.el.contains(event.target)) return;
  const pressed = chord(event);
  const action = actions.find((item) => prefs.bindings[item] === pressed);
  if (action) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) shortcutActions[action](focused());
  }
}, true);

$('add').onclick = () => open();
$('gear').onclick = () => {
  closeDropdown();
  if (!shellRequest) shellSnapshot = undefined;
  shellFailed = false;
  renderSettings();
  showDialog(settings);
  hitRegions();
  if (!shellRequest) queryShell({ t: Control.SHELLS });
};
// A press outside the dialog closes it. A press on its backdrop is told to the dialog itself.
settings.onpointerdown = (event) => {
  const { left, top, right, bottom } = settings.getBoundingClientRect();
  if (event.target === settings && (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom)) {
    event.preventDefault();
    settings.close();
  }
};
settings.onclose = () => {
  closeDropdown();
  hitRegions();
  if (shellRequest?.request.t === Control.SHELLS) {
    send({ cmd: 'disconnect', id: shellRequest.link });
    shellRequest = undefined;
  }
  recording = undefined;
  $('shortcut-warning').hidden = true;
};
$('restore').onclick = () => { recording = undefined; $('shortcut-warning').hidden = true; prefs = defaults(mac); applyPreferences(); };
// Moving the window takes the mouse until the button is up, so the page never sees a double
// click there: a second press soon after the first maximizes or restores instead.
const DOUBLE_PRESS_MS = 500;
let lastPress = -Infinity;
for (const id of ['drag', 'brand']) {
  $(id).onpointerdown = (event) => {
    if (event.button !== 0 || paneDrag?.active) return;
    const double = event.timeStamp - lastPress < DOUBLE_PRESS_MS;
    lastPress = double ? -Infinity : event.timeStamp;
    send({ cmd: double ? 'toggle-maximize' : 'drag' });
  };
}
let sentRegions;
function hitRegions() {
  if (!prefs || mac) return;
  const rect = (id) => {
    const { x, y, width, height } = $(id).getBoundingClientRect();
    return [x, y, width, height];
  };
  const modal = settings.open || confirm.open || groupDialog.open;
  if (modal) window.setShellMaximizeHover(false);
  const empty = [0, 0, 0, 0];
  const blocked = modal || paneDrag;
  const regions = { cmd: 'regions', maximize: blocked ? empty : rect('maximize'),
    drag: blocked ? [empty, empty] : [rect('drag'), rect('brand')] };
  const serialized = JSON.stringify(regions);
  if (sentRegions !== serialized) {
    sentRegions = serialized;
    send(regions);
  }
}
const layoutObserver = new ResizeObserver(() => {
  overflow();
  hitRegions();
  for (const pane of panes.values()) fit(pane);
});
for (const id of ['panes', 'drag', 'brand', 'maximize']) layoutObserver.observe($(id));

const resizeDirections = ['north', 'east', 'south', 'west', 'north-east', 'north-west', 'south-east', 'south-west'];
const labelMaximize = () => maximize.setAttribute('aria-label',
  t(document.body.classList.contains('maximized') ? 'terminal.restore_down' : 'terminal.maximize'));
window.setShellMaximized = (on) => {
  document.body.classList.toggle('maximized', on);
  maximizeIcon.toggleAttribute('hidden', on);
  restoreIcon.toggleAttribute('hidden', !on);
  labelMaximize();
  hitRegions();
};
window.setShellMaximizeHover = (on) => maximize.classList.toggle('is-hovered', on && !settings.open && !confirm.open);

window.initShell = (isMac, installed, saved, inset, home) => {
  fonts = installed;
  mac = isMac;
  homeDirectory = home;
  document.body.classList.toggle('mac', mac);
  document.body.classList.toggle('windows', !mac);
  if (!mac && !$('resize-strips').childElementCount) {
    for (const direction of resizeDirections) {
      const strip = h('div', { 'data-direction': direction });
      strip.onpointerdown = (event) => {
        if (event.button !== 0 || !event.isPrimary || settings.open || confirm.open
            || document.body.classList.contains('maximized')) return;
        send({ cmd: 'resize', direction });
      };
      $('resize-strips').append(strip);
    }
  }
  if (mac) titleBar.style.paddingLeft = inset + 'px';
  $('brand').hidden = windowButtons.hidden = mac;
  restored = saved?.version === 1 ? saved : undefined;
  prefs = preferences(restored?.prefs, mac, fonts);
  renderSettings();
  hitRegions();
};

followLanguage(() => {
  for (const [id, key] of [
    ['add', 'terminal.window_new'], ['gear', 'terminal.settings'],
  ]) $(id).setAttribute('aria-label', t(key));
  labelMaximize();
  search.labels(searchLabels());
  if (prefs) {
    for (const { term, shippedFont } of panes.values()) {
      if (term) term.options.fontFamily = terminalFont(prefs.family, shippedFont);
    }
    renderSettings();
    render();
  }
});
send({ cmd: 'ready', bar_height: titleBar.getBoundingClientRect().height });
