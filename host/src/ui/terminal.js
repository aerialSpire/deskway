import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { SCROLLBACK_VALUES } from '../../../web/static/js/terminal-scrollback.js';
import { MAX_TEXT_SIZE, MIN_TEXT_SIZE, textSize } from '../../../web/static/js/terminal-text-size.js';
import { svg, ICONS } from './js/dom.js';
import { loadTerminalFont, terminalFont } from './js/terminal-font.js';
import { TerminalSearch } from './js/terminal-search.js';
import { TerminalChannel } from './js/session/terminal-channel.js';
import { Control, PaneMsg, TerminalMsg, validate } from './js/proto.js';
import { closeDropdown, dropdown, menuSeparator } from './js/views/menu.js';
import { confirmation } from './confirmation.js';
import { dialogKeys, showDialog } from './js/confirmation.js';
import { windowButton, windowIcon } from './window-buttons.js';
import { stepper } from './js/views/stepper.js';
import { clampRatio, emptyLayout, leaves, reduceLayout } from './terminal-layout.js';
import { actions, chord, chordLabel, defaults, preferences, shellSelection } from './terminal-settings.js';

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
let fonts = [], mac = false, prefs, recording, visibleTree;
const shippedName = 'Maple Mono';
let shellRequest, shellSnapshot, shellFailed = false;
let tabMenu, menuPane;
const selected = () => layout.tabs.find(({ id }) => id === layout.selected);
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

function mount(pane) {
  if (search.term === pane.term) search.close();
  pane.stream?.dispose();
  pane.term?.dispose();
  // New panes and background tabs can mount before their elements enter the document.
  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue(name).trim();
  const fontFamily = terminalFont(prefs.family, pane.shippedFont);
  $('sample').style.fontFamily = fontFamily;
  const term = new Terminal({
    scrollback: prefs.scrollback, fontFamily, fontSize: prefs.size, rightClickSelectsWord: false,
    theme: { background: color('--screen'), foreground: color('--dark-ink'), cursor: color('--dark-ink'),
      selectionBackground: color('--dark-key-down') },
  });
  const fitter = new FitAddon();
  term.loadAddon(fitter);
  term.open(pane.screen);
  Object.assign(pane, { term, fit: fitter });
  pane.stream = new TerminalChannel(pane.channel, (data, done) => term.write(data, done), (event) => {
    if (pane.term !== term) return;
    if (event.t === TerminalMsg.OPENED) {
      fit(pane);
      if (focused() === pane && !search.term && !document.querySelector('dialog[open]')) term.focus();
      if (event.dropped) message('terminal.window_dropped');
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
  const screen = h('div', { class: 'emulator' });
  const who = h('p');
  const button = h('button', { class: 'btn primary compact', type: 'button' });
  const overlay = h('div', { class: 'pane-taken' }, h('div', {}, who, button));
  overlay.hidden = true;
  const el = h('section', { class: 'pane' }, label, screen, overlay);
  const pane = { id, target, channel, el, label, screen, overlay, who, button, serial: link };
  button.onclick = () => take(pane);
  el.onpointerdown = (event) => {
    if (!event.defaultPrevented && !event.target.closest('button')) selectPane(pane);
  };
  screen.addEventListener('contextmenu', (event) => {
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
  if (menuPane === pane) {
    contextMenu.close();
    menuPane = undefined;
  }
  if (search.term === pane.term) search.close();
  pane.stream?.dispose();
  pane.channel.close();
  pane.term?.dispose();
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
  const bind = { t: PaneMsg.BIND, id: pane.id, rows: pane.term.rows, cols: pane.term.cols };
  if (pane.id === null) pane.stream.start(bind);
  else pane.channel.send(JSON.stringify(bind));
};

window.terminalMessage = (id, binary, data) => {
  if (id === shellRequest?.link) {
    if (!binary) shellReply(JSON.parse(data));
    return;
  }
  const pane = links.get(id);
  if (!pane) return;
  if (!binary) {
    const event = JSON.parse(data);
    if (event.t === PaneMsg.BOUND) {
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

function open(direction, pane = focused()) {
  if (!rows || pending) return;
  const tab = pane ? layout.tabs.find(({ tree }) => leaves(tree).includes(pane.id)) : selected();
  pending = connect(null, { tab: tab?.id, focus: pane?.id ?? tab?.focus, direction });
}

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
  if (!pane.id || focused() === pane) return;
  layout = reduceLayout(layout, { type: 'focus', id: pane.id });
  showFocus();
  save();
}

function showFocus() {
  if (search.term && search.term !== focused()?.term) search.close();
  for (const pane of panes.values()) pane.el.classList.toggle('focused', pane === focused());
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

function render() {
  $('tabs').replaceChildren(...layout.tabs.map((tab) => {
    const el = h('div', { class: 'btn text compact tab', role: 'tab', 'aria-selected': String(tab.id === layout.selected) }, tabLabel(tab));
    el.onclick = (event) => { if (!event.target.closest('button, .dropdown')) select(tab.id); };
    if (tab.id === layout.selected) {
      const close = h('button', { class: 'btn icon inline', type: 'button', 'aria-label': t('terminal.close_tab') }, $('close-icon').content.cloneNode(true));
      close.onclick = () => closeTab(tab);
      const split = h('button', { class: 'btn icon inline', id: 'split', type: 'button', 'aria-label': t('terminal.split') }, $('split-icon').content.cloneNode(true));
      const menu = dropdown('split:' + tab.id, split, (item) => ['right', 'down'].map((action) =>
        actionItem(item, action, () => shortcutActions[action](focused()))),
      { floating: 'top-layer', align: 'start', verticalAnchor: titleBar, className: 'host-menu' });
      menu.el.querySelector('.menu').id = 'split-menu';
      el.append(menu.el, close);
    }
    return el;
  }));
  const tabList = h('button', { class: 'btn icon compact', type: 'button', 'aria-label': t('terminal.all_tabs') }, svg(ICONS.chevron));
  tabMenu = dropdown('tab-list', tabList, (item) => layout.tabs.map((tab) => {
    const directory = status(tab.focus)?.cwd;
    return item([tabLabel(tab), directory ? h('small', { class: 'tip-text' }, directory) : null], () => select(tab.id));
  }), { floating: 'top-layer', verticalAnchor: titleBar, className: 'host-menu' });
  tabMenu.el.id = 'tab-picker';
  const previousPicker = $('tab-picker');
  tabMenu.el.hidden = previousPicker.hidden;
  previousPicker.replaceWith(tabMenu.el);

  const tab = selected();
  const ids = tab ? leaves(tab.tree) : [];
  const visible = new Set(ids);
  for (const { tree } of layout.tabs) for (const id of leaves(tree)) {
    if (!panes.has(id)) connect(id);
    const pane = panes.get(id);
    const row = status(id);
    pane.overlay.hidden = !busy(row);
    pane.who.textContent = row ? t('terminal.window_using', { device: row.name }) : '';
    pane.button.textContent = t('terminal.window_take');
    // Every pane has its heading, alone in its tab or not, and is closed from there.
    pane.label.hidden = !visible.has(id);
    const shell = pane.shell ?? row?.shell;
    const heading = t('terminal.window_tab', { id });
    if (!pane.label.hidden) {
      const close = h('button', { class: 'btn icon inline dark', type: 'button', 'aria-label': t('terminal.close_pane'), hidden: busy(row) }, $('close-icon').content.cloneNode(true));
      close.onclick = () => closePane(pane);
      pane.label.replaceChildren(h('b', {}, shell ? heading + ' · ' + shell : heading),
        h('span', {}, row?.title ? '· ' + row.title : ''), close);
    }
  }

  if (visibleTree !== tab?.tree || ids.some((id) => !$('panes').contains(panes.get(id)?.el))) {
    visibleTree = tab?.tree;
    $('panes').replaceChildren(...(tab ? [splitView(tab.tree, tab)] : []));
  }
  showFocus();
  overflow();
  for (const id of ids) fit(panes.get(id));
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
  const remaining = new Set(layout.tabs.flatMap(({ tree }) => leaves(tree)));
  for (const pane of panes.values()) {
    if (!remaining.has(pane.id) && !closing.has(pane.id)) disconnect(pane);
  }
  render();
  if (changed) save();
}

window.setTerminalStatus = (list, locked, incarnation) => {
  const previous = rows;
  rows = list;
  $('add').disabled = !list;
  if (!list) {
    if (!settings.open) closeDropdown();
    for (const pane of links.values()) disconnect(pane);
    pending = undefined;
    $('panes').replaceChildren();
    $('tabs').replaceChildren();
    $('tab-picker').hidden = true;
    message(locked ? 'terminal.window_locked' : 'terminal.window_unavailable');
    return;
  }
  if (!previous) message();
  if (epoch !== incarnation) {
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
  const button = h('button', { class: 'btn compact text-caption menu-trigger', type: 'button',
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
  $('sample').style.fontFamily = terminalFont(prefs.family, focused()?.shippedFont);
  $('sample').style.fontSize = prefs.size + 'px';
  $('shortcuts').replaceChildren(...actions.map((action) => {
    const button = h('button', { type: 'button', class: 'btn compact text-caption' },
      action === recording ? t('terminal.record') : chordLabel(prefs.bindings[action], mac));
    button.onclick = () => {
      recording = action;
      $('shortcut-warning').hidden = true;
      renderSettings();
    };
    return h('div', { class: 'setting-row settings-row compact' }, h('span', {}, actionName(action)), button);
  }));
}

function applyPreferences() {
  for (const pane of panes.values()) {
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
  search: (pane) => { if (pane?.term) search.open(pane.term, $('pane-area')); },
};

function actionItem(item, action, run, disabled = false) {
  const label = chordLabel(prefs.bindings[action], mac);
  return item(actionName(action), run, { disabled, hint: label && h('small', { class: 'menu-hint' }, label) });
}

const contextMenu = dropdown('terminal-context', null, (item) => {
  const pane = menuPane;
  const entry = (action, disabled) => actionItem(item, action, () => shortcutActions[action](pane), disabled);
  return [
    entry('copy', !pane.term.hasSelection()), entry('paste'), entry('search'), menuSeparator(),
    entry('right'), entry('down'), menuSeparator(), entry('close_pane'),
  ];
}, { className: 'host-menu' });
contextMenu.el.id = 'terminal-context-menu';
document.body.append(contextMenu.el);

window.terminalPaste = (id, text) => {
  const pane = focused();
  if (pane?.serial === id && pane.stream?.running) pane.term.paste(text);
};

window.addEventListener('keydown', (event) => {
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
    if (event.button !== 0) return;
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
  const modal = settings.open || confirm.open;
  if (modal) window.setShellMaximizeHover(false);
  const empty = [0, 0, 0, 0];
  const regions = { cmd: 'regions', maximize: modal ? empty : rect('maximize'),
    drag: modal ? [empty, empty] : [rect('drag'), rect('brand')] };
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

window.initShell = (isMac, installed, saved, inset) => {
  fonts = installed;
  mac = isMac;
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
