import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { SCROLLBACK_VALUES } from '../../../web/static/js/terminal-scrollback.js';
import { DEFAULT_TEXT_SIZE, MAX_TEXT_SIZE, MIN_TEXT_SIZE, textSize } from '../../../web/static/js/terminal-text-size.js';
import { svg, ICONS } from './js/dom.js';
import { loadTerminalFont, terminalFont } from './js/terminal-font.js';
import { TerminalImeAnchor } from './js/terminal-ime-anchor.js';
import { TerminalSearch } from './js/terminal-search.js';
import { enableUnicode11 } from './js/terminal-unicode.js';
import { TerminalChannel } from './js/session/terminal-channel.js';
import { installTerminalLinks } from './js/session/terminal-interaction.js';
import { Control, PaneMsg, TerminalMsg, validate } from './js/proto.js';
import { closeDropdown, dropdown, menuSeparator } from './js/views/menu.js';
import { confirmation } from './confirmation.js';
import { dialogKeys, showDialog } from './js/confirmation.js';
import { windowButton, windowIcon } from './window-buttons.js';
import { appearanceOptions, hostAppearance } from './appearance.js';
import { stepper } from './js/views/stepper.js';
import { clampRatio, dragDivider, emptyLayout, leaves, paneDivider, paneInDirection, paneTab, reduceLayout } from './terminal-layout.js';
import { actions, chord, chordLabel, defaults, preferences, shellSelection, shortcutFor, shortcutGroups } from './terminal-settings.js';
import { fitDirectory, inlineRename, paneTitle as formatPaneTitle, textWidthFor } from './terminal-title.js';
import { terminalAppIcon, terminalSidebar } from './terminal-sidebar.js';
import { terminalTabPreview } from './terminal-tab-preview.js';
import { outputTimes, recordShownOutput, setAttr, terminalProgress } from '../../../web/static/js/terminal-groups.js';

const encoder = new TextEncoder();
const PANE_HEADING_CONTROLS = '.dropdown, button, input';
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
windowButtons.append(minimize, maximize, windowButton('window-close', 'close', 'terminal.close_window', closeWindow));
document.querySelector('.dialog-head').append(windowButton('settings-close', 'close', 'common.close', () => settings.close()));
let serial = 0, rows, epoch, restored, layout = emptyLayout(), pending, first = true;
let lastShown = {}, shownOutputDirty = false;
const dismissed = new Set();
let fonts = [], mac = false, homeDirectory, prefs, recording, visibleTree;
const shippedName = 'Maple Mono';
let shellRequest, shellSnapshot, shellWarning;
let menuPane, paneDrag;
// Each tab's element, kept from one render to the next so that becoming current moves (CSS
// transitions) instead of jumping; the tab shown last, to fade its panes in when another is chosen.
const tabElements = new Map();
let tabsDrawn = false, shownTab, zoomedTab;
const selected = () => layout.tabs.find(({ id }) => id === (paneDrag?.tab ?? layout.selected));
const focused = () => panes.get(selected()?.focus);
const presentedTree = (tab) => tab && (zoomedTab === tab.id ? tab.focus : tab.tree);
const searchLabels = () => ({ search: t('terminal.search'), previous: t('terminal.previous'), next: t('terminal.next'), close: t('common.close') });
const search = new TerminalSearch(searchLabels(), () => focused()?.term?.focus());
const status = (id) => rows?.find((row) => row.id === id);
const busy = (row) => row?.attached && !row.here;
const actionName = (action) => /^tab_[1-8]$/.test(action)
  ? t('terminal.tab_position', { position: action.at(-1) })
  : t(`terminal.${action}`);
const isProvisional = (id) => id < 0;
const boundTerminalId = (id) => id && !isProvisional(id) ? id : null;

function paneTitle(id, { shell, compact = false } = {}) {
  const title = isProvisional(id) ? t('terminal.window_new')
    : compact ? String(id) : t('terminal.window_tab', { id });
  return shell ? `${title} · ${shell}` : title;
}

const paneHeadingLabel = (id, row) => paneTitle(id, { shell: panes.get(id)?.shell ?? row?.shell });
const terminalTitle = (row) => formatPaneTitle(row, prefs.titleMode, homeDirectory, !mac);

function withoutProvisionalPanes(layout) {
  return layout.tabs.flatMap(({ tree }) => leaves(tree)).filter(isProvisional)
    .reduce((result, id) => reduceLayout(result, { type: 'replace-pane', id, replacement: null }), layout);
}

function save() {
  const savedLayout = withoutProvisionalPanes(layout);
  send({ cmd: 'save', state: { version: 1, prefs, epoch, layout: savedLayout, lastShown } });
  shownOutputDirty = false;
}

function checkpointShownOutput() {
  if (shownOutputDirty) save();
}

function closeWindow() {
  checkpointShownOutput();
  send({ cmd: 'close' });
}

window.addEventListener('blur', checkpointShownOutput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) checkpointShownOutput();
  else if (rows) render();
});

function recordPaneOutput(pane, row) {
  if (document.hidden || !pane.stream?.running || !row || busy(row)) return false;
  if (!recordShownOutput(lastShown, row)) return false;
  shownOutputDirty = true;
  return true;
}

function change(event) {
  layout = reduceLayout(layout, event);
  render();
  save();
}

function ask(title, detail, label, run, danger = false) {
  if (confirm.open) return;
  $('question').textContent = title;
  $('detail').textContent = detail;
  confirmAction.textContent = label;
  confirmAction.classList.toggle('danger', danger);
  pendingConfirmation = run;
  setConfirm(true);
  hitRegions();
}

function confirmTerminalClose(title, detail, label, run, danger) {
  if (prefs.confirmTerminalClose) ask(title, detail, label, run, danger);
  else run();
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
  if (pane?.errorNotice) {
    if (status(pane.id) || created.delete(pane.id)) dismissed.add(pane.id);
    layout = reduceLayout(layout, { type: 'replace-pane', id: pane.id, replacement: null });
    reconcile();
    save();
    return;
  }
  if (!pane?.stream?.attached || busy(status(pane.id))) return;
  const stream = pane.stream;
  const revision = status(pane.id)?.holder_rev;
  confirmTerminalClose(t('terminal.window_close_title', pane), t('terminal.window_close_detail'), t('terminal.end_terminal'),
    () => { if (pane.stream === stream && !busy(status(pane.id)) && status(pane.id)?.holder_rev === revision) stream.terminate(); }, true);
}

function canCloseTab(tab) {
  return leaves(tab.tree).every((id) => {
    const pane = panes.get(id);
    return busy(status(id)) || pane?.errorNotice || pane?.stream?.attached;
  });
}

function updateCloseTab() {
  for (const tab of layout.tabs) {
    const close = tabElements.get(tab.id)?.close;
    if (close) {
      close.disabled = !canCloseTab(tab);
      close.title = actionTitle('close_tab');
    }
  }
}

function closeTab(tab) {
  if (!tab) return;
  if (!canCloseTab(tab)) return;
  const ids = leaves(tab.tree);
  const held = ids.map((id) => [id, panes.get(id)?.stream])
    .filter(([id, stream]) => stream?.attached && !busy(status(id)));
  const occupied = ids.map(status).filter(busy);
  const detail = [
    held.length ? t(`terminal.tab_close_detail.${held.length === 1 ? 'one' : 'other'}`, { count: held.length }) : '',
    ...occupied.map((row) => t('terminal.window_stays', { id: row.id, device: row.name })),
  ].filter(Boolean).join('\n');
  const revision = ids.map((id) => status(id)?.holder_rev);
  confirmTerminalClose(t('terminal.close_tab'), detail, t('terminal.close_tab'), () => {
    if (layout.tabs.find(({ id }) => id === tab.id)?.tree !== tab.tree
        || ids.some((id, i) => status(id)?.holder_rev !== revision[i])) return;
    for (const [id, stream] of held) {
      if (panes.get(id)?.stream === stream && stream.terminate()) closing.add(id);
    }
    for (const id of ids) if (panes.get(id)?.errorNotice && !closing.has(id) && status(id)) dismissed.add(id);
    layout = reduceLayout(layout, { type: 'dismiss', id: tab.id, busy: occupied.map(({ id }) => id) });
    reconcile();
    save();
  }, held.length > 0);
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

function paneNotice(pane, text, actions = []) {
  const notice = h('div', { class: 'note warn terminal-pane-notice', role: 'status' }, text,
    actions.length ? h('div', { class: 'terminal-pane-notice-actions' }, actions) : null);
  pane.screen.before(notice);
  fit(pane);
  return notice;
}

function retryPane(pane) {
  const provisional = isProvisional(pane.id);
  if (pane.retryButton.disabled || (provisional && pending)) return;
  pane.retryButton.disabled = true;
  if (provisional) pending = pane;
  if (pane.attachReady) {
    openBoundPane(pane);
  } else if (pane.channel.readyState !== 'closed') {
    pane.retryAfterEnd = true;
    if (pane.stream?.attached) pane.stream.send({ t: TerminalMsg.CLOSE });
  } else {
    links.delete(pane.serial);
    linkPane(pane);
  }
}

function paneError(pane, why) {
  if (pending === pane) pending = undefined;
  pane.retryAfterEnd = false;
  if (pane.id === null) {
    // A failed start has a pane before the host has assigned a terminal ID.
    pane.id = -pane.serial;
    panes.set(pane.id, pane);
    layout = reduceLayout(layout, { ...pane.target, type: 'open', id: pane.id });
  }
  pane.errorNotice?.remove();
  pane.retryButton = h('button', { class: 'btn compact', type: 'button' }, t('local.retry'));
  pane.retryButton.onclick = () => retryPane(pane);
  const close = h('button', { class: 'btn compact', type: 'button' }, t('terminal.close_error_pane'));
  close.onclick = () => closePane(pane);
  const key = { open: 'terminal.open_refused', start: 'terminal.start_failed', close: 'terminal.close_failed', busy: 'terminal.pipe_busy' }[why];
  pane.errorNotice = paneNotice(pane, t(key ?? 'terminal.open_failed'), [pane.retryButton, close]);
  closing.delete(pane.id);
  reconcile();
}

function localTerminalLinks(screen, term) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  const bubble = { signal: listeners.signal };
  const grid = term.element.querySelector('.xterm-screen');
  let press;
  const provider = installTerminalLinks(term, (event, url) => {
    if (!press || event.button !== 0 || event.detail !== 1) return;
    press = null;
    event.preventDefault();
    send({ cmd: 'open-url', url: url.href });
  });
  function forwardPress() {
    const down = press?.down;
    press = null;
    if (down) term.element.dispatchEvent(new MouseEvent('mousedown', down));
  }
  screen.addEventListener('pointerdown', (event) => {
    press = event.isPrimary && event.button === 0
      ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  }, options);
  // The grid records the link press before xterm's outer element reports it to the program.
  grid.addEventListener('mousedown', (event) => {
    const forceSelection = mac ? event.altKey && term.options.macOptionClickForcesSelection : event.shiftKey;
    if (!press || event.button !== 0 || event.detail !== 1 || term.modes.mouseTrackingMode === 'none'
        || forceSelection || !provider.hasHoveredLink) return;
    press.down = event;
    event.preventDefault();
    event.stopPropagation();
  }, bubble);
  screen.addEventListener('mouseup', (event) => {
    if (event.button === 0 && press?.down) forwardPress();
  }, bubble);
  const moved = (event) => {
    if (press?.id === event.pointerId && (event.clientX !== press.x || event.clientY !== press.y)) forwardPress();
  };
  screen.addEventListener('pointermove', moved, options);
  screen.addEventListener('pointerup', moved, options);
  screen.addEventListener('pointerleave', (event) => {
    if (event.target === screen && press?.id === event.pointerId) forwardPress();
  }, options);
  screen.addEventListener('pointercancel', (event) => {
    if (press?.id === event.pointerId) press = null;
  }, options);
  return {
    dispose() {
      listeners.abort();
      provider.dispose();
    },
  };
}

function terminalGutterColor(slot, cell) {
  const inverse = cell?.isInverse();
  let palette = '', background = '';
  if (inverse && cell.isFgDefault()) {
    // The DOM renderer uses this palette entry for the default foreground under inverse video.
    palette = 'xterm-bg-257';
  } else if (cell && (inverse || !cell.isBgDefault())) {
    const color = inverse ? cell.getFgColor() : cell.getBgColor();
    if (inverse ? cell.isFgRGB() : cell.isBgRGB()) background = `#${color.toString(16).padStart(6, '0')}`;
    else palette = `xterm-bg-${color}`;
  }
  if (slot.className !== palette) slot.className = palette;
  slot.style.backgroundColor = background;
}

function paintTerminalGutters(term) {
  if (!term.element.querySelector('.xterm-rows')) return;
  const [left, right] = ['start', 'end'].map((edge) => h('div', {
    class: 'terminal-gutter', 'data-edge': edge, 'aria-hidden': 'true',
  }));
  term.element.querySelector('.xterm-screen').append(left, right);
  const cell = term.buffer.active.getNullCell();
  term.onRender(({ start, end }) => {
    if (left.childElementCount !== term.rows) {
      for (const edge of [left, right]) edge.replaceChildren(...Array.from({ length: term.rows }, () => h('span')));
      start = 0;
      end = term.rows - 1;
    }
    const buffer = term.buffer.active;
    const last = term.cols - 1;
    for (let y = start; y <= end; y++) {
      const line = buffer.getLine(buffer.viewportY + y);
      terminalGutterColor(left.children[y], line?.getCell(0, cell));
      const lastCell = line?.getCell(last, cell);
      // A wide glyph's background is set on the cell where it begins.
      terminalGutterColor(right.children[y], last > 0 && lastCell?.getWidth() === 0 ? line.getCell(last - 1, cell) : lastCell);
    }
  });
}

function mount(pane) {
  if (search.term === pane.term) search.close();
  pane.stream?.dispose();
  pane.terminalLinks?.dispose();
  pane.term?.dispose();
  // Read the Shell palette even when a new pane is mounted before it enters the document.
  const css = getComputedStyle(document.body);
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
  paintTerminalGutters(term);
  term.loadAddon(new TerminalImeAnchor());
  Object.assign(pane, { term, fit: fitter, terminalLinks: localTerminalLinks(pane.screen, term) });
  pane.stream = new TerminalChannel(pane.channel, (data, done) => term.write(data, done), (event) => {
    if (pane.term !== term) return;
    if ([TerminalMsg.OPENED, TerminalMsg.CLOSED, TerminalMsg.EXIT, TerminalMsg.DETACHED].includes(event.t)) {
      pane.errorNotice?.remove();
      pane.errorNotice = undefined;
      updateCloseTab();
    }
    if (event.t === TerminalMsg.DETACHED && closing.delete(pane.id)) {
      // A takeover can win after we sent terminate. Keep the dismissed tab closed while the new holder is active.
      if (!paneTab(layout, pane.id)) layout = { ...layout, waiting: [...layout.waiting, pane.id] };
      if (busy(status(pane.id))) reconcile();
      save();
    }
    if (event.t === TerminalMsg.OPENED) {
      fit(pane);
      const row = status(pane.id);
      if ($('panes').contains(pane.el) && recordPaneOutput(pane, row)) {
        renderPaneHeading(pane, row);
        sidebar.render();
      }
      if (focused() === pane && !pane.nameField && !search.term && !document.querySelector('dialog[open]')) term.focus();
    } else if (event.t === TerminalMsg.ERROR) {
      paneError(pane, event.why);
    }
  });
  term.onSelectionChange(() => { if (menuPane === pane) contextMenu.refresh(); });
  term.onData((value) => pane.stream?.input(encoder.encode(value)));
  term.onBinary((value) => pane.stream?.input(Uint8Array.from(value, (char) => char.charCodeAt(0))));
  fit(pane);
}

function linkPane(pane) {
  const link = ++serial;
  pane.stream?.dispose();
  pane.stream = undefined;
  pane.bound = false;
  pane.attachReady = false;
  pane.retryAfterEnd = false;
  pane.serial = link;
  pane.channel = {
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
  links.set(link, pane);
  send({ cmd: 'connect', id: link });
}

function connect(id, target) {
  const label = h('div', { class: 'pane-label' });
  const who = h('p');
  const button = h('button', { class: 'btn primary', type: 'button' });
  // Under the heading only: a taken pane still shows its name and can be dragged by it.
  const overlay = h('div', { class: 'pane-taken' }, h('div', {}, who, button));
  overlay.hidden = true;
  const screen = h('div', { class: 'emulator' });
  // The screen turns inert while taken, so the overlay is its sibling, not its child.
  const el = h('section', { class: 'pane' }, label, h('div', { class: 'pane-body' }, screen, overlay));
  const pane = { id, target, el, label, screen, overlay, who, button };
  screen.addEventListener('focusin', () => {
    if (pane.stream?.attached) pane.channel.send(JSON.stringify({ t: PaneMsg.FOCUS }));
  });
  button.onclick = () => take(pane);
  label.onpointerdown = (event) => startPaneDrag(event, pane);
  label.ondblclick = (event) => {
    if (!event.target.closest(PANE_HEADING_CONTROLS)) setTitleMode(prefs.titleMode === 'program' ? 'cwd' : 'program');
  };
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
  linkPane(pane);
  return pane;
}

function disconnect(pane) {
  if (pending === pane) pending = undefined;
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

function disconnectPanes() {
  for (const pane of new Set([...links.values(), ...panes.values()])) disconnect(pane);
  pending = undefined;
  closing.clear();
}

function queryShell(request) {
  const id = ++serial;
  shellRequest = { id, request };
  renderShellSelection();
  send({ cmd: 'control', id, request });
}

function renderShellSelection() {
  const { choices, current, disabled } = shellSelection(shellSnapshot, !!shellRequest);
  shellPicker(choices.map(({ id, name }) => [id, name]), current, disabled);
  $('shell-warning').hidden = !shellWarning;
  $('shell-warning').textContent = shellWarning ? t(shellWarning) : '';
}

function shellReply(event) {
  const { request } = shellRequest;
  shellRequest = undefined;
  if (request.t === Control.SHELLS) {
    shellSnapshot = event?.t === Control.SHELL_SETTINGS && !validate('control', event) ? event : undefined;
    shellWarning = shellSnapshot?.current ? undefined : 'terminal.shell_load_failed';
  } else {
    const saved = event?.t === Control.SET_SHELL_RESULT && event.seq === request.seq && event.ok === true;
    shellWarning = saved ? undefined : 'terminal.shell_set_failed';
    if (saved) return queryShell({ t: Control.SHELLS });
  }
  renderShellSelection();
  sidebar.render();
}

window.terminalControlReply = (id, data) => {
  const reply = data === null ? null : JSON.parse(data);
  if (id === shellRequest?.id) shellReply(reply);
  else sidebar.controlReply(id, reply);
};

window.terminalConnected = async (id) => {
  const pane = links.get(id);
  if (!pane) return;
  const shippedFont = await loadTerminalFont();
  if (links.get(id) !== pane) return;
  pane.shippedFont = shippedFont;
  pane.channel.readyState = 'open';
  mount(pane);
  const terminalId = boundTerminalId(pane.id);
  const bind = { t: PaneMsg.BIND, id: terminalId, rows: pane.term.rows, cols: pane.term.cols,
    ...(terminalId === null && { group: pane.target?.group }) };
  if (terminalId === null) pane.stream.start(bind);
  else pane.channel.send(JSON.stringify(bind));
};

function openBoundPane(pane) {
  pane.attachReady = false;
  pane.retryAfterEnd = false;
  mount(pane);
  pane.stream.size(pane.term.rows, pane.term.cols, pane.id);
}

window.terminalMessage = (id, binary, data) => {
  const pane = links.get(id);
  if (!pane) return;
  if (!binary) {
    const event = JSON.parse(data);
    if (event.t === PaneMsg.BOUND) {
      pane.bound = true;
      pane.shell = event.shell;
      if (boundTerminalId(pane.id) === null) {
        const previous = pane.id;
        panes.delete(previous);
        pane.id = event.id;
        panes.set(pane.id, pane);
        if (!status(pane.id)) created.add(pane.id);
        pending = undefined;
        change(previous === null ? { ...pane.target, type: 'open', id: pane.id }
          : { type: 'replace-pane', id: previous, replacement: pane.id });
        reconcile();
      } else {
        if (pane.errorNotice && busy(status(pane.id))) pane.retryButton.disabled = false;
        render();
      }
      if (pane.takeOnBind) { pane.takeOnBind = false; take(pane); }
      return;
    }
    if (event.t === PaneMsg.SEND_UNAVAILABLE) {
      pane.sendNotice?.remove();
      const notice = pane.sendNotice = paneNotice(pane, t('terminal.send_unavailable'));
      setTimeout(() => { notice.remove(); fit(pane); }, 4000);
      return;
    }
    if (event.t === PaneMsg.ATTACH_READY) {
      pane.attachReady = true;
      if (!pane.errorNotice || pane.retryButton.disabled) openBoundPane(pane);
      return;
    }
  }
  pane.channel.onmessage?.({ data: binary ? Uint8Array.from(atob(data), (char) => char.charCodeAt(0)).buffer : data });
};

window.terminalEnded = (id, why) => {
  const pane = links.get(id);
  if (!pane) return;
  pane.channel.readyState = 'closed';
  links.delete(id);
  if (pane.retryAfterEnd) { linkPane(pane); return; }
  if (pane.stream) pane.stream.channelClosed(() => {
    if (pane.errorNotice) return;
    disconnect(pane);
    if (created.delete(pane.id)) reconcile();
  });
  else paneError(pane, why);
};

function open(direction, pane = focused(), group) {
  if (!rows || pending) return;
  if (direction) zoomedTab = undefined;
  const tab = pane ? paneTab(layout, pane.id) : selected();
  pending = connect(null, { tab: tab?.id, focus: pane?.id ?? tab?.focus, direction, group });
}

function selectGroupTerminal(row) {
  dismissed.delete(row.id);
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

const sidebar = terminalSidebar({
  $, t, lang, send, nextLink: () => ++serial, hitRegions, holdPaneWidth, ask, save,
  preferences: () => prefs,
  onViewChange: () => renderSidebarSettings(),
  defaultShell: () => shellSnapshot?.current?.name,
  focusedId: () => focused()?.id,
  lastShown: (id) => lastShown[id],
  describeHeading: (row) => ({ label: paneHeadingLabel(row.id, row), detail: terminalTitle(row).text }),
  open: (group) => open(undefined, focused(), group),
  select: selectGroupTerminal,
  drag: startSidebarDrag,
});

function tabLabel(ids) {
  if (ids.length === 1 && isProvisional(ids[0])) return h('span', { class: 'tab-title' }, paneTitle(ids[0]));
  const [before, after] = t('terminal.window_tab', { id: '\u0001' }).split('\u0001');
  const content = h('span', { class: 'tab-title' }, before);
  ids.forEach((id, i) => content.append(i ? ' · ' : '', h('span', { class: busy(status(id)) ? 'warn' : '' },
    paneTitle(id, { compact: true }))));
  content.append(after);
  return content;
}

function select(id) {
  closeDropdown();
  search.close();
  if (layout.selected !== id) change({ type: 'select', id });
  focused()?.term?.focus();
}

function tabDisplay(tab) {
  const ids = leaves(tab.tree);
  const icons = h('span', { class: 'tab-icons', 'aria-hidden': 'true' }, ...ids.slice(0, 3).map((id) => {
    const terminal = status(id) ?? {};
    const icon = terminalAppIcon();
    icon.el.classList.add('tab-icon-tile');
    icon.update(terminal.program, terminalProgress(terminal, t, lastShown[id]).tone);
    return icon.el;
  }));
  return h('span', { class: 'tab-display' }, icons, tabLabel(ids));
}

function tabPickerItem(item, tab) {
  const entry = item(tabDisplay(tab), () => select(tab.id));
  entry.dataset.previewTab = tab.id;
  setAttr(entry, 'aria-current', tab.id === layout.selected ? 'true' : null);
  return entry;
}

const tabList = h('button', { class: 'btn icon compact', type: 'button' }, svg(ICONS.chevron));
const tabPreview = terminalTabPreview(sidebar.previewItem, (id) => {
  const tab = layout.tabs.find((entry) => entry.id === id);
  if (!tab) return;
  const ids = leaves(tab.tree);
  return { title: tabLabel(ids).textContent,
    rows: sidebar.previewRows(ids.map((id) => status(id) ?? { id, shell: panes.get(id)?.shell })) };
});
const tabMenu = dropdown('tab-list', tabList, (item) => layout.tabs.map((tab) => tabPickerItem(item, tab)),
  { floating: 'top-layer', verticalAnchor: titleBar, className: 'host-menu', compact: true });
tabMenu.el.id = 'tab-picker';
tabMenu.el.hidden = true;
tabMenu.el.querySelector('[role="menu"]').addEventListener('beforetoggle', (event) => {
  if (event.newState === 'closed') tabPreview.dismiss();
});
$('tab-picker').replaceWith(tabMenu.el);

function createTab(id, display) {
  const close = h('button', { class: 'btn icon inline tab-close', type: 'button' }, windowIcon('close'));
  close.onclick = () => {
    if (layout.selected !== id) select(id);
    closeTab(layout.tabs.find((tab) => tab.id === id));
  };
  const el = h('div', { class: 'tab', role: 'tab', 'data-tab-id': id }, display, close);
  el.onclick = (event) => { if (!event.target.closest('button')) select(id); };
  return { el, display, close };
}

function selectPane(pane) {
  if (!pane.id || paneDrag?.active || focused() === pane) return;
  if (zoomedTab === layout.selected) change({ type: 'focus', id: pane.id });
  else {
    layout = reduceLayout(layout, { type: 'focus', id: pane.id });
    showFocus();
    sidebar.render();
    save();
  }
}

const paneArea = $('pane-area');
function holdPaneWidth(held) {
  if (held === paneArea.hasAttribute('data-sidebar-motion')) return;
  if (held) paneArea.style.setProperty('--held-panes-width', `${$('panes').getBoundingClientRect().width}px`);
  else paneArea.style.removeProperty('--held-panes-width');
  paneArea.toggleAttribute('data-sidebar-motion', held);
}

const dropPreview = $('pane-drop-preview');
const PANE_DRAG_THRESHOLD = 4;
const TAB_HOVER_MS = 300;
const PANE_DROP_LABELS = {
  left: 'terminal.paneDropLeft', right: 'terminal.paneDropRight',
  up: 'terminal.paneDropAbove', down: 'terminal.paneDropBelow', center: 'terminal.paneDropSwap',
};

function startPaneDrag(event, pane) {
  if (pane.id == null || paneDrag || !event.isPrimary || event.button !== 0 || event.target.closest(PANE_HEADING_CONTROLS)) return;
  capturePaneDrag(event, pane, false);
}

function startSidebarDrag(event, id) {
  if (paneDrag || !event.isPrimary || event.button !== 0) return;
  capturePaneDrag(event, { id }, true);
}

function capturePaneDrag(event, pane, sidebar) {
  paneDrag = { pane, sidebar, pointer: event.pointerId, x: event.clientX, y: event.clientY,
    tab: layout.selected, origin: layout.selected };
  hitRegions();
}

function terminalDropTarget(event) {
  const { clientX, clientY } = event;
  const el = document.elementFromPoint(clientX, clientY);
  const groupTarget = sidebar.dropTarget(el, paneDrag.pane.id, clientY);
  if (groupTarget) return groupTarget;
  const tab = el?.closest('[data-tab-id]');
  if (tab) return { tab: Number(tab.dataset.tabId) };
  if (!paneDrag.sidebar && (el === $('drag') || el?.closest('#add'))) {
    const add = $('add').getBoundingClientRect();
    return { action: { type: 'move-to-new-tab' }, rect: new DOMRect(add.left - 3, add.top, 2, add.height) };
  }
  const pane = el?.closest('.pane');
  if (!pane) return {};
  const target = Number(pane.dataset.paneId);
  const rect = pane.getBoundingClientRect();
  if (target === paneDrag.pane.id) return { rect, returnToPane: true };
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  let side;
  if (x < 1 / 3) side = 'left';
  else if (x >= 2 / 3) side = 'right';
  else if (y < 1 / 3) side = 'up';
  else if (y >= 2 / 3) side = 'down';
  const zone = side ?? 'center';
  const acrossTabs = paneDrag.sidebar ? paneTab(layout, paneDrag.pane.id)?.id !== paneDrag.tab : paneDrag.tab !== paneDrag.origin;
  let noteKey;
  if (!side && paneDrag.sidebar) noteKey = 'terminal.paneDropSidebar';
  else if (!side && acrossTabs) noteKey = 'terminal.paneDropAcrossTabs';
  if (noteKey) return { rect, zone, forbidden: true, noteKey, noteByPointer: true };

  const action = side ? { type: acrossTabs ? 'move-to-tab' : 'move-pane', tab: paneDrag.tab, target, side }
    : { type: 'swap-panes', target };
  return { rect, zone, action, labelKey: PANE_DROP_LABELS[zone] };
}

function trackPaneDrag(event) {
  const drag = paneDrag;
  if (drag?.pointer !== event.pointerId) return;
  if (!drag.active) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= PANE_DRAG_THRESHOLD) return;
    // Capture only after a drag starts so an ordinary double-click still reaches the heading.
    paneArea.setPointerCapture(event.pointerId);
    drag.active = true;
    closeDropdown();
    search.close();
    tabPreview.dismiss();
    document.body.classList.add('pane-dragging');
    const { id, shell } = drag.pane;
    sidebar.dragItem.show(status(id) ?? { id, shell });
  }
  drag.point = { clientX: event.clientX, clientY: event.clientY };
  updatePaneDrop(drag);
}

function updatePaneDrop(drag) {
  const target = terminalDropTarget(drag.point);
  const { action, rect, tab, forbidden, insertion, zone, labelKey, returnToPane } = target;
  sidebar.dragItem.move(drag.point.clientX, drag.point.clientY);
  sidebar.showDrop(target);
  document.body.classList.toggle('pane-drop-forbidden', !!forbidden);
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
  setAttr(dropPreview, 'data-pane-zone', zone);
  setAttr(dropPreview, 'data-drop-label', labelKey ? t(labelKey) : null);
  dropPreview.toggleAttribute('data-pane-return', !!returnToPane);
  dropPreview.hidden = !rect;
  if (rect) {
    dropPreview.classList.toggle('tab-insertion', action?.type === 'move-to-new-tab');
    dropPreview.classList.toggle('group-insertion', !!insertion);
    for (const key of ['left', 'top', 'width', 'height']) dropPreview.style[key] = rect[key] + 'px';
  }
}

function endPaneDrag(event) {
  const drag = paneDrag;
  if (!drag) return;
  const { action, membership } = event && drag.active ? terminalDropTarget(event) : {};
  paneDrag = undefined;
  clearTimeout(drag.timer);
  if (paneArea.hasPointerCapture(drag.pointer)) paneArea.releasePointerCapture(drag.pointer);
  dropPreview.hidden = true;
  setAttr(dropPreview, 'data-pane-zone', null);
  setAttr(dropPreview, 'data-drop-label', null);
  dropPreview.removeAttribute('data-pane-return');
  sidebar.dragItem.hide();
  sidebar.showDrop();
  document.body.classList.remove('pane-dragging', 'pane-drop-forbidden');
  hitRegions();
  if (action) {
    const { id } = drag.pane;
    if (drag.sidebar && !paneTab(layout, id)) layout = reduceLayout(layout, { type: 'open', id });
    movePane({ ...action, id });
  }
  else {
    if (drag.tab !== layout.selected) {
      render();
      focused()?.term?.focus();
    }
    if (membership) sidebar.dropGroup(membership);
  }
}

window.addEventListener('pointermove', trackPaneDrag);
$('group-sidebar-scroll').addEventListener('scroll', () => {
  if (paneDrag?.point) updatePaneDrop(paneDrag);
});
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
  dragDivider(seam, {
    move(event) {
      const rect = root.getBoundingClientRect();
      const ratio = clampRatio(tree.direction === 'right' ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height);
      resize(ratio);
      return ratio;
    },
    finish: (ratio) => change({ type: 'resize', id: tab.id, path, ratio }),
  });
  return root;
}

const displayedTitle = (pane) => terminalTitle(status(pane.id));

function renderPaneTitle(pane) {
  const label = pane.titleLabel;
  if (!label || pane.nameField) return;
  const { text, path } = displayedTitle(pane);
  const measure = path && textWidthFor(label);
  const shown = path ? fitDirectory(text, label.clientWidth, (value) => measure('· ' + value)) : text;
  label.textContent = shown ? '· ' + shown : '';
  label.toggleAttribute('data-directory', !!path);
  if (path) label.title = path;
  else label.removeAttribute('title');
}

function renamePane(pane) {
  if (pane.nameField) return pane.nameField.focus();
  selectPane(pane);
  const { field } = inlineRename(h, pane.titleLabel, {
    value: status(pane.id)?.custom_name ?? displayedTitle(pane).text, maxLength: 64, name: t('terminal.rename_pane'),
    prefix: h('span', { 'aria-hidden': 'true' }, '·'),
    submit(name) {
      if (pane.channel.readyState === 'open') pane.channel.send(JSON.stringify({ t: PaneMsg.RENAME, name }));
    },
    done: () => {
      pane.nameField = undefined;
      renderPaneTitle(pane);
    },
  });
  pane.nameField = field;
  field.addEventListener('keydown', (event) => {
    if (event.defaultPrevented && focused() === pane) pane.term?.focus();
  });
  field.focus();
  field.select();
}

function renderPaneHeading(pane, row) {
  if (!pane.titleLabel) {
    pane.heading = h('b');
    pane.icon = terminalAppIcon();
    pane.groupLabel = h('span', { class: 'pane-group', hidden: true });
    pane.titleLabel = h('span', { class: 'pane-title' });
    pane.headingSize = new ResizeObserver(() => renderPaneTitle(pane));
    pane.headingSize.observe(pane.titleLabel);
    pane.splitButton = h('button', { class: 'btn on-dark icon inline', type: 'button' }, $('split-icon').content.cloneNode(true));
    pane.splitMenu = dropdown('pane-split:' + pane.id, pane.splitButton, (item, submenu) => paneSplitItems(item, submenu, pane),
      { floating: 'top-layer', className: 'host-menu' });
    pane.closeButton = h('button', { class: 'btn on-dark icon inline', type: 'button' },
      svg(ICONS.close));
    pane.closeButton.onclick = () => closePane(pane);
    pane.label.append(pane.icon.el, pane.heading, pane.groupLabel, pane.titleLabel,
      h('div', { class: 'terminal-actions' }, pane.splitMenu.el, pane.closeButton));
  }
  pane.splitButton.setAttribute('aria-label', t('terminal.split_pane'));
  pane.closeButton.setAttribute('aria-label', t('terminal.close_pane'));
  pane.closeButton.title = actionTitle('close_pane');
  pane.closeButton.hidden = !!busy(row);
  pane.heading.textContent = paneHeadingLabel(pane.id, row);
  const { tone } = terminalProgress(row ?? {}, t, lastShown[pane.id]);
  pane.icon.update(row?.program, tone);
  sidebar.heading(pane.groupLabel, row?.group);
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
  if (zoomedTab !== activeTab?.id || typeof activeTab?.tree === 'number') zoomedTab = undefined;
  const treeView = presentedTree(activeTab);
  const tabEls = layout.tabs.map((tab) => {
    const active = tab === activeTab;
    const id = tab.id;
    const display = tabDisplay(tab);
    let view = tabElements.get(id);
    if (!view) {
      view = createTab(id, display);
      // A tab opened while the window is up arrives; the ones there when it opens are simply there.
      if (tabsDrawn) playOnce(view.el, 'entering', 'tab-in');
      tabElements.set(id, view);
    } else if (!view.display.isEqualNode(display)) {
      view.display.replaceChildren(...display.childNodes);
    }
    setAttr(view.el, 'aria-selected', active);
    setAttr(view.close, 'aria-label', t('terminal.close_tab'));
    view.close.classList.toggle('on-dark', active);
    return view.el;
  });
  for (const id of tabElements.keys()) if (!layout.tabs.some((tab) => tab.id === id)) tabElements.delete(id);
  // Put back only when the order changed: a tab taken out of the page and put back starts over,
  // without its transition.
  const tabStrip = $('tabs');
  if (tabEls.length !== tabStrip.children.length || tabEls.some((el, i) => tabStrip.children[i] !== el)) tabStrip.replaceChildren(...tabEls);
  setAttr(tabList, 'aria-label', t('terminal.all_tabs'));
  tabMenu.refresh();
  tabPreview.refresh();

  const ids = activeTab ? leaves(treeView) : [];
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
    if (!pane.label.hidden) {
      recordPaneOutput(pane, row);
      renderPaneHeading(pane, row);
    }
  }
  updateCloseTab();

  if (visibleTree !== treeView || ids.some((id) => !$('panes').contains(panes.get(id)?.el))) {
    visibleTree = treeView;
    $('panes').replaceChildren(...(activeTab ? [splitView(treeView, activeTab)] : []));
    // Another tab chosen: its terminals fade in rather than snap.
    if (tabsDrawn && activeTab && activeTab.id !== shownTab) playOnce($('panes').firstElementChild, 'arriving', 'panes-in');
  }
  shownTab = activeTab?.id;
  tabsDrawn = true;
  showFocus();
  sidebar.render();
  overflow();
  for (const id of ids) fit(panes.get(id));
  if (untaken?.stream?.attached && !untaken.nameField && !document.querySelector('dialog[open]')) untaken.term.focus();
}

const tabStrip = $('tabs');
const tabRail = $('tab-rail');
let revealedTab, revealedWidth, revealedTabLeft, revealedTabWidth;
let trailingTab;
function overflow() {
  const tabs = tabStrip;
  const over = tabs.scrollWidth > tabs.clientWidth;
  $('tab-picker').hidden = !over;
  if (!over) tabMenu.close();
  const active = tabs.querySelector('[aria-selected="true"]');
  if (active !== revealedTab || tabs.clientWidth !== revealedWidth
      || active?.offsetLeft !== revealedTabLeft || active?.offsetWidth !== revealedTabWidth) {
    revealedTab = active;
    revealedWidth = tabs.clientWidth;
    revealedTabLeft = active?.offsetLeft;
    revealedTabWidth = active?.offsetWidth;
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  updateTabScrollEdges();
}

function updateTabScrollEdges() {
  const { scrollLeft, scrollWidth, clientWidth } = tabStrip;
  const rightEdge = scrollLeft + clientWidth;
  tabRail.toggleAttribute('data-before', scrollLeft > 1);
  tabRail.toggleAttribute('data-after', scrollWidth - rightEdge > 1);
  let next = tabStrip.lastElementChild;
  while (next && next.offsetLeft >= rightEdge) next = next.previousElementSibling;
  if (next !== trailingTab) {
    trailingTab?.removeAttribute('data-trailing-tab');
    next?.setAttribute('data-trailing-tab', '');
    trailingTab = next;
  }
}

tabStrip.addEventListener('scroll', updateTabScrollEdges, { passive: true });
tabStrip.addEventListener('wheel', (event) => {
  const mode = event.deltaMode;
  if (event.ctrlKey || event.deltaX || !event.deltaY || tabStrip.scrollWidth <= tabStrip.clientWidth) return;
  const unit = mode === WheelEvent.DOM_DELTA_PAGE ? tabStrip.clientWidth
    : mode === WheelEvent.DOM_DELTA_LINE ? parseFloat(getComputedStyle(tabStrip).lineHeight) : 1;
  event.preventDefault();
  tabStrip.scrollLeft += event.deltaY * unit;
}, { passive: false });

function reconcile() {
  if (!rows) return;
  const retained = layout.tabs.flatMap(({ tree }) => leaves(tree)).filter((id) => panes.get(id)?.errorNotice);
  const unlisted = [...new Set([...created, ...retained])].filter((id) => !status(id));
  const live = [...rows, ...unlisted.map((id) => ({ id, here: true, attached: true }))]
    .filter(({ id }) => !closing.has(id) && !dismissed.has(id));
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
  sidebar.setStatus(list, definitions);
  $('add').disabled = !list;
  if (!list) {
    endPaneDrag();
    if (!settings.open) closeDropdown();
    for (const id of [shellRequest?.id, sidebar.pendingControlId]) {
      if (id !== undefined) window.terminalControlReply(id, null);
    }
    shellSnapshot = undefined;
    disconnectPanes();
    $('panes').replaceChildren();
    $('tabs').replaceChildren();
    $('tab-picker').hidden = true;
    tabMenu.close();
    updateTabScrollEdges();
    message(locked ? 'terminal.window_locked' : 'terminal.window_unavailable');
    sidebar.render();
    return;
  }
  if (!previous) {
    message();
    if (!shellRequest) queryShell({ t: Control.SHELLS });
  }
  if (epoch !== incarnation) {
    endPaneDrag();
    disconnectPanes();
    created.clear();
    dismissed.clear();
    epoch = incarnation;
    const saved = restored?.epoch === epoch ? restored : undefined;
    lastShown = outputTimes(saved?.lastShown);
    shownOutputDirty = false;
    layout = Array.isArray(saved?.layout?.tabs) && Array.isArray(saved.layout.waiting) ? saved.layout : emptyLayout();
    restored = undefined;
  }
  const live = new Set(list.map(({ id }) => id));
  if (paneDrag?.sidebar && !live.has(paneDrag.pane.id)) endPaneDrag();
  for (const id of Object.keys(lastShown)) if (!live.has(Number(id))) {
    delete lastShown[id];
    shownOutputDirty = true;
  }
  for (const id of closing) if (!live.has(id)) closing.delete(id);
  for (const id of created) if (live.has(id)) created.delete(id);
  for (const id of dismissed) if (!live.has(id)) dismissed.delete(id);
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
  shellWarning = undefined;
  queryShell({ t: Control.SET_SHELL, seq: (serial + 1) >>> 0, id });
});
const historyPicker = settingsPicker('history-label', (lines) => { prefs.scrollback = lines; applyPreferences(); });
const fontPicker = settingsPicker('font-label', (font) => { prefs.family = font; applyPreferences(); });
const titlePicker = settingsPicker('title-mode-label', setTitleMode);
function renderTitleMode() {
  titlePicker([['program', t('terminal.title_program')], ['cwd', t('terminal.title_directory')]], prefs.titleMode);
}
function setTitleMode(mode) {
  if (prefs.titleMode === mode) return;
  prefs.titleMode = mode;
  for (const pane of panes.values()) renderPaneTitle(pane);
  sidebar.render();
  renderTitleMode();
  save();
}
const sidebarModePicker = settingsPicker('sidebar-mode-label', sidebar.setMode);
const singleLineSetting = $('sidebar-single-line');
const collapseSetting = $('sidebar-collapse');
singleLineSetting.onclick = () => sidebar.setSingleLine(!prefs.groupSidebarSingleLine);
collapseSetting.onclick = sidebar.toggle;
function renderSidebarSettings() {
  sidebarModePicker([['groups', t('terminal.sidebar_by_group')], ['status', t('terminal.sidebar_by_status')]], prefs.groupSidebarMode);
  setAttr(singleLineSetting, 'aria-checked', prefs.groupSidebarSingleLine);
  setAttr(collapseSetting, 'aria-checked', !sidebar.expanded);
  collapseSetting.disabled = !sidebar.expandable;
}
let appearance = 'system';
let frameTheme;
function syncFrameTheme(dark) {
  if (!mac || dark === frameTheme) return;
  frameTheme = dark;
  send({ cmd: 'frame-theme', dark });
}
const applyAppearance = hostAppearance(syncFrameTheme);
const themePicker = settingsPicker('theme-label', (mode) => send({ cmd: 'appearance', mode }));
const renderTheme = () => themePicker(appearanceOptions(t), appearance);
window.setHostAppearance = (mode, saved = true) => {
  appearance = mode;
  applyAppearance(mode);
  renderTheme();
  $('appearance-warning').hidden = saved;
};
const sizeStepper = stepper(MIN_TEXT_SIZE, MAX_TEXT_SIZE, setSize);
$('text-size-label').parentElement.append(sizeStepper.el);
const confirmClose = $('confirm-terminal-close');
const renderConfirmClose = () => setAttr(confirmClose, 'aria-checked', prefs.confirmTerminalClose);
confirmClose.onclick = () => {
  prefs.confirmTerminalClose = !prefs.confirmTerminalClose;
  renderConfirmClose();
  save();
};

function renderSettings() {
  for (const [id, action] of [['add', 'new_tab'], ['gear', 'settings'], ['window-close', 'close_window']]) {
    $(id).title = actionTitle(action);
  }
  for (const { closeButton } of panes.values()) {
    if (closeButton) closeButton.title = actionTitle('close_pane');
  }
  updateCloseTab();
  renderShellSelection();
  fontPicker([[null, shippedName], ...fonts.map((font) => [font,
    font.toLowerCase() === shippedName.toLowerCase() ? t('terminal.installed_font', { font }) : font,
  ])], prefs.family);
  sizeStepper.update(prefs.size, t('terminal.smaller'), t('terminal.larger'));
  renderConfirmClose();
  renderSidebarSettings();
  const number = new Intl.NumberFormat(lang() === 'zh-Hant' ? 'zh-TW' : lang());
  historyPicker(SCROLLBACK_VALUES.map((lines) => [lines, number.format(lines)]), prefs.scrollback);
  renderTitleMode();
  renderTheme();
  $('sample').style.fontFamily = terminalFont(prefs.family, focused()?.shippedFont);
  $('sample').style.fontSize = prefs.size + 'px';
  const list = $('shortcuts');
  const offset = list.scrollTop;
  const active = list.contains(document.activeElement) ? document.activeElement.dataset.shortcutAction : undefined;
  const row = (action) => {
    const button = h('button', { type: 'button', class: 'btn compact', 'data-shortcut-action': action, 'aria-label': actionName(action) },
      action === recording ? t('terminal.record') : chordLabel(prefs.bindings[action], mac) || t('terminal.shortcut_unassigned'));
    button.onclick = () => {
      recording = action;
      $('shortcut-warning').hidden = true;
      renderSettings();
    };
    return h('div', { class: 'setting-row dense' }, h('span', {}, actionName(action)), button);
  };
  list.replaceChildren(...shortcutGroups.map(([group, entries]) =>
    h('section', {}, h('h3', {}, t(group)), ...entries.map(([action]) => row(action)))));
  list.scrollTop = offset;
  if (active) list.querySelector(`[data-shortcut-action="${active}"]`)?.focus({ preventScroll: true });
}

function applyPreferences() {
  sidebar.render();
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
  new_tab: () => open(),
  previous_tab: () => shiftTab(-1),
  next_tab: () => shiftTab(1),
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['tab_' + (i + 1), () => selectPosition(i)])),
  tab_last: () => selectPosition(-1),
  right: (pane) => open('right', pane),
  down: (pane) => open('down', pane),
  ...Object.fromEntries(['left', 'right', 'up', 'down'].flatMap((direction) => [
    ['focus_' + direction, () => focusDirection(direction)],
    ['resize_' + direction, () => resizeDirection(direction)],
  ])),
  zoom_pane: togglePaneZoom,
  close_pane: closePane,
  close_tab: () => closeTab(selected()),
  close_window: closeWindow,
  toggle_groups: () => sidebar.toggle(),
  larger: () => setSize(prefs.size + 1),
  smaller: () => setSize(prefs.size - 1),
  reset_size: () => setSize(DEFAULT_TEXT_SIZE),
  settings: openSettings,
  copy: (pane) => {
    const text = pane?.term?.getSelection();
    if (text) send({ cmd: 'copy', text });
  },
  paste: (pane) => {
    if (pane?.stream?.running) send({ cmd: 'paste', id: pane.serial });
  },
  search: (pane) => { if (pane?.term && !pane.screen.inert) search.open(pane.term, $('pane-area')); },
};

function selectPosition(index) {
  const tab = layout.tabs.at(index);
  if (tab && tab.id !== layout.selected) select(tab.id);
}

function shiftTab(offset) {
  const { tabs } = layout;
  if (tabs.length) selectPosition((tabs.findIndex((tab) => tab.id === layout.selected) + offset + tabs.length) % tabs.length);
}

function focusDirection(direction) {
  const tab = selected();
  if (!tab || typeof tab.tree === 'number') return;
  const pane = panes.get(paneInDirection(tab.tree, tab.focus, direction));
  if (pane) {
    selectPane(pane);
    if (!pane.screen.inert) pane.term?.focus();
    else pane.button.focus();
  }
}

function resizeDirection(direction) {
  const tab = selected();
  if (!tab || zoomedTab === tab.id) return;
  const divider = paneDivider(tab.tree, tab.focus, direction);
  if (!divider) return;
  const ratio = clampRatio(divider.ratio + (direction === 'left' || direction === 'up' ? -.05 : .05));
  if (ratio !== divider.ratio) {
    change({ type: 'resize', id: tab.id, path: divider.path, ratio });
    focused()?.term?.focus();
  }
}

function togglePaneZoom() {
  const tab = selected();
  if (!tab || typeof tab.tree === 'number') return;
  zoomedTab = zoomedTab === tab.id ? undefined : tab.id;
  render();
  focused()?.term?.focus();
}

function setSize(size) {
  const next = textSize(size);
  if (next !== prefs.size) {
    prefs.size = next;
    applyPreferences();
  }
}

function actionTitle(action) {
  const key = chordLabel(prefs.bindings[action], mac);
  return key ? `${actionName(action)} (${key})` : actionName(action);
}

function actionItem(item, action, run, disabled = false) {
  const label = chordLabel(prefs.bindings[action], mac);
  return item(actionName(action), run, { disabled, hint: label && h('small', { class: 'menu-hint' }, label) });
}

function paneSplitItems(item, submenu, pane) {
  const source = paneTab(layout, pane.id);
  const tabs = layout.tabs.filter((tab) => tab !== source);
  return [
    ...['right', 'down'].map((action) => actionItem(item, action, () => shortcutActions[action](pane))),
    actionItem(item, 'zoom_pane', () => { selectPane(pane); togglePaneZoom(); }, !source || typeof source.tree === 'number'),
    menuSeparator(),
    item(t('terminal.rename_pane'), () => renamePane(pane), { disabled: !pane.bound }),
    submenu(t('terminal.merge_pane'), (choice) => tabs.map((tab) => choice(tabLabel(leaves(tab.tree)), () => {
      movePane({ type: 'move-to-tab', id: pane.id, tab: tab.id });
    })), { disabled: !tabs.length, popover: false }),
    item(t('terminal.detach_pane'), () => movePane({ type: 'move-to-new-tab', id: pane.id }),
      { disabled: !source || typeof source.tree === 'number' }),
  ];
}

function movePane(event) {
  search.close();
  change(event);
  focused()?.term?.focus();
}

const contextMenu = dropdown('terminal-context', null, (item, submenu) => {
  const pane = menuPane;
  const entry = (action, disabled) => actionItem(item, action, () => shortcutActions[action](pane), disabled);
  return [
    entry('copy', !pane.term.hasSelection()), entry('paste'), entry('search'), menuSeparator(),
    ...paneSplitItems(item, submenu, pane), menuSeparator(), entry('close_pane'),
  ];
}, { className: 'host-menu' });
contextMenu.el.id = 'terminal-context-menu';
document.body.append(contextMenu.el);

window.terminalPaste = (id, text) => {
  const pane = links.get(id);
  if (pane?.stream?.running) pane.term.paste(text);
};

window.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (event.key === 'Escape' && paneDrag) {
    event.preventDefault();
    event.stopPropagation();
    endPaneDrag();
    return;
  }
  if (event.target.closest?.('.editing input, #group-directory')) return;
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
  if (confirm.open || settings.open || sidebar.dialogOpen || paneDrag?.active) return;
  if (search.escape(event) || search.el.contains(event.target)) return;
  const action = shortcutFor(event, prefs.bindings);
  if (action) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat || /^(focus_|resize_|larger$|smaller$)/.test(action)) shortcutActions[action](focused());
  }
}, true);

$('add').append(windowIcon('plus'));
$('add').onclick = () => open();
function openSettings() {
  closeDropdown();
  shellWarning = undefined;
  renderSettings();
  showDialog(settings);
  hitRegions();
  if (!shellRequest) queryShell({ t: Control.SHELLS });
}
$('gear').onclick = openSettings;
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
  recording = undefined;
  $('shortcut-warning').hidden = true;
};
$('restore').onclick = () => {
  recording = undefined;
  $('shortcut-warning').hidden = true;
  prefs = defaults(mac);
  send({ cmd: 'appearance', mode: 'system' });
  applyPreferences();
};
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
const captionBlocked = () => settings.open || confirm.open || sidebar.dialogOpen || paneDrag;
function hitRegions() {
  if (!prefs || mac) return;
  const rect = (id) => {
    const { x, y, width, height } = $(id).getBoundingClientRect();
    return [x, y, width, height];
  };
  const empty = [0, 0, 0, 0];
  const blocked = captionBlocked();
  if (blocked) window.setShellMaximizeHover(false);
  const regions = { cmd: 'regions', maximize: blocked ? empty : rect('maximize'),
    drag: blocked ? [empty, empty] : [rect('drag'), rect('brand')], viewport: innerWidth };
  const serialized = JSON.stringify(regions);
  if (sentRegions !== serialized) {
    sentRegions = serialized;
    send(regions);
  }
}
function alignTabs() {
  const sidebar = $('group-sidebar');
  const windowStyle = getComputedStyle(titleBar);
  const brand = $('brand');
  const brandEdge = mac ? titleBar.getBoundingClientRect().left + parseFloat(windowStyle.paddingLeft)
    : brand.getBoundingClientRect().right;
  const sidebarEdge = sidebar.getBoundingClientRect().right;
  const aligned = !sidebar.hidden && !sidebar.classList.contains('sidebar-compact') && sidebarEdge > brandEdge;
  if (aligned) {
    const gap = mac ? 0 : parseFloat(getComputedStyle(brand).marginRight) + parseFloat(windowStyle.columnGap);
    tabRail.style.setProperty('--sidebar-tab-offset', `${sidebarEdge - brandEdge - gap}px`);
  }
  tabRail.classList.toggle('sidebar-aligned', aligned);
}

const layoutObserver = new ResizeObserver(() => {
  alignTabs();
  overflow();
  hitRegions();
});
for (const id of ['drag', 'brand', 'maximize', 'group-sidebar']) layoutObserver.observe($(id));
new ResizeObserver(() => {
  for (const pane of panes.values()) fit(pane);
}).observe($('panes'));

const resizeDirections = ['north', 'east', 'south', 'west', 'north-east', 'north-west', 'south-east', 'south-west'];
const labelMaximize = () => maximize.setAttribute('aria-label',
  t(document.body.classList.contains('maximized') ? 'terminal.restore_down' : 'terminal.maximize'));
window.setShellMaximized = (on) => {
  if (document.body.classList.contains('maximized') !== on) closeDropdown();
  document.body.classList.toggle('maximized', on);
  maximizeIcon.toggleAttribute('hidden', on);
  restoreIcon.toggleAttribute('hidden', !on);
  labelMaximize();
  hitRegions();
};
window.setShellMaximizeHover = (on) => maximize.classList.toggle('is-hovered', on && !captionBlocked());

window.initShell = (isMac, installed, saved, inset, home, minWidth, mode = 'system') => {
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
  window.setHostAppearance(mode);
  syncFrameTheme(document.documentElement.dataset.hostTheme === 'dark');
  sidebar.setMinimumPaneWidth(minWidth);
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
