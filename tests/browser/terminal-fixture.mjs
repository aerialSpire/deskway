import { installAppFeel } from '/js/app-feel.js';
import { setLanguage } from '/js/i18n.js';
import { CAPS } from '/js/proto.js';
import { DataView } from '/js/session/data-view.js';
import { Keyboard } from '/js/session/keyboard.js';
import { OnscreenKeyboard } from '/js/session/onscreen-keyboard.js';
import { Toolbar } from '/js/session/toolbar.js';
import { TerminalView } from '/js/session/terminal-view.js';
import { state } from '/js/state.js';
import { renderPreferences } from '/js/views/preferences.js';

await setLanguage('en');
installAppFeel();
const root = document.querySelector('.session');
const stage = root.querySelector('.stage');
const stack = root.querySelector('.stack');
const panels = root.querySelector('.panels');
const caps = new Set([CAPS.WORKSPACE]);
const device = { caps: [...caps], terminals: [{ id: 1, attached: true }] };
const sent = [];
const sizes = [];
const control = [];
const decoder = new TextDecoder();
// The session shell and the transport are test doubles. Terminal output and input run through
// the actual view, emulator and keyboard, with the same elements and styles as the session.
const s = {
  root, stage, stack, caps, device, connected: true,
  hasCap: (cap) => caps.has(cap),
  send: (message) => { control.push(message); return true; },
  toolbar: {
    panels,
    fit() {}, show() {}, hide() {},
    closePanel() { this.panelKind = null; panels.replaceChildren(); },
    refreshPanel() { if (panels.firstElementChild) openPanel(); },
    panelExpanded() {}, placePanels() {},
    togglePanel: Toolbar.prototype.togglePanel,
  },
  updateRemoteControls() {}, firstContent() {}, ready() {},
  layout() { this.osk.layout(); },
  releaseAll() { this.keyboard.release(); },
};
s.osk = new OnscreenKeyboard(s);
const terminal = new TerminalView(s);
terminal.stream = {
  id: 1, attached: true, running: true, channel: { readyState: 'open' },
  size: (rows, cols) => { sizes.push([rows, cols]); },
  input: (bytes) => sent.push(decoder.decode(bytes)),
};
const data = Object.assign(Object.create(DataView.prototype), {
  s, terminal, currentView: 'terminal', deviceStatus: () => device,
  viewButton: document.createElement('button'), viewText: document.createElement('span'),
  files: { show() {} },
});
s.content = data;
s.keyboard = new Keyboard(s, terminal.keyboardSink());
s.keyboard.bind();
terminal.bind();
terminal.loading = terminal.load();
await terminal.loading;
await document.fonts.ready;
terminal.fit();
stage.focus();

function openPanel() { panels.replaceChildren(data.terminalPanel()); }
Object.assign(s.toolbar, {
  s,
  buttons: { terminals: data.viewButton },
  builders: { terminals: () => data.terminalPanel() },
  openPanelHooks: { terminals: () => data.openShellPanel() },
});

window.fixture = {
  term: terminal.emulator,
  sent, sizes,
  openKeyboard: () => s.osk.toggle(true),
  openPanel,
  control,
  toggleShellPanel: () => s.toolbar.togglePanel('terminals'),
  shellsCap(on) { if (on) caps.add(CAPS.SHELLS); else caps.delete(CAPS.SHELLS); },
  shellMessage(message) {
    if (message.t === 'terminal-list') data.terminalList(message);
    else if (message.t === 'shell-settings') data.shellSettings(message);
    else data.shellSetResult(message);
  },
  show: (view) => data.show(view),
  exit: () => terminal.onStatus({ t: 'exit', code: 0 }),
  write: (text) => new Promise((done) => terminal.emulator.write(text, done)),
  showPreferences() {
    state.me = { display: 'Test account' };
    renderPreferences();
  },
  // Exercise the browser's overlay-keyboard geometry path without launching an OS keyboard.
  keyboardInset(top) {
    const keyboard = new EventTarget();
    keyboard.boundingRect = new DOMRect(0, top, innerWidth, innerHeight - top);
    Object.defineProperty(navigator, 'virtualKeyboard', { value: keyboard, configurable: true });
    s.layout();
  },
  cell(col, row) {
    const rect = stage.querySelector('.xterm-screen').getBoundingClientRect();
    return [rect.left + rect.width * (col + .5) / this.term.cols, rect.top + rect.height * (row + .5) / this.term.rows];
  },
};
