import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Terminal } from '../../web/static/vendor/xterm.mjs';
import { enableUnicode11 } from '../../web/static/js/ui/terminal/terminal-unicode.js';
import { selectedBufferText, selectionColumn, selectionRow } from '../../web/static/js/ui/terminal/terminal-selection-buffer.js';
import { createElement, Element } from './dom.mjs';
import { DEFAULT_TEXT_SIZE } from '../../web/static/js/ui/terminal/terminal-text-size.js';

globalThis.window = new EventTarget();
globalThis.document = {
  getElementById: () => null,
  createElement,
  createTextNode: (textContent) => ({ textContent }),
  addEventListener() {},
};
globalThis.matchMedia = () => ({ matches: false });
globalThis.getComputedStyle = () => ({ fontSize: '14px', getPropertyValue: () => '' });
const { DataView } = await import('../../web/static/js/views/session/data-view.js');
const { TerminalView } = await import('../../web/static/js/views/session/terminal-view.js');
const { TerminalList } = await import('../../web/static/js/views/session/terminal-list.js');
const { imageSize } = await import('../../web/static/js/session/image-preparation.js');

test('keyboard image sizing caps the longer edge and preserves aspect ratio', () => {
  assert.deepEqual(imageSize(800, 600), [800, 600]);
  assert.deepEqual(imageSize(2000, 2000), [2000, 2000]);
  assert.deepEqual(imageSize(4032, 3024), [2000, 1500]);
  assert.deepEqual(imageSize(1199, 2400), [999, 2000]);
  assert.deepEqual(imageSize(1, 6000), [1, 2000]);
});

function setup(view = 'files', { queueWrites = false } = {}) {
  const s = {
    connected: true, hasCap: () => true, caps: new Set(), device: {}, waiting: null,
    control: { access: {}, allowed: true, snapshot: {}, rows: [], groups: [], openTerminal: () => s.connection.pc.createDataChannel() },
    stage: Object.assign(new Element('div'), { hidden: view === 'files', prepend() {} }), stack: new Element('div'), updateRemoteControls() {}, releaseAll() {},
    osk: {},
    get currentView() { return data.currentView; },
    toolbar: { refreshPanel() {} },
    ready(id = this.noticeId) { if (id === this.noticeId) this.waiting = null; },
    firstContent() {},
    setWaiting(notice) { this.waiting = notice; return this.noticeId = Symbol(); },
  };
  const data = Object.assign(Object.create(DataView.prototype), {
    s, currentView: view, openTransfers() {}, files: { update() {} }, transfers: { next() {} },
  });
  const encoder = new TextEncoder();
  const writes = [];
  class Emulator {
    constructor({ rows, cols }) {
      Object.assign(this, { rows, cols, output: '', textarea: {}, options: {}, unicode: {},
        buffer: { active: { type: 'normal' }, onBufferChange() {} },
        parser: { registerOscHandler() {} },
      });
    }
    loadAddon() {}
    open() {}
    onData() {}
    onBinary() {}
    onScroll() { return { dispose() {} }; }
    onRender(callback) { this.render = callback; return { dispose() {} }; }
    refresh() {}
    registerLinkProvider() { return { dispose() {} }; }
    dispose() { this.disposed = true; }
    reset() { this.output = ''; }
    write(bytes, done) {
      const consume = () => { this.output += new TextDecoder().decode(bytes); done(); };
      if (queueWrites) writes.push(consume);
      else consume();
    }
    input(text) { terminal.stream.input(encoder.encode(text)); }
  }
  class Fitter { fit() {} }
  const terminal = Object.assign(new TerminalView(s), {
    fitter: new Fitter(), loading: Promise.resolve(),
    font: DEFAULT_TEXT_SIZE,
    renderer: {
      mountTerminal: (_screen, { dimensions }) => ({ term: new Emulator(dimensions), fitter: new Fitter() }),
      fitTerminal: (screen, fitter) => !!(screen.clientWidth && screen.clientHeight && fitter),
    },
    emulator: new Emulator({ rows: 31, cols: 93 }),
  });
  Object.assign(terminal.screen, { clientWidth: 1, clientHeight: 1 });
  data.terminal = terminal;
  Object.defineProperty(s, 'blocked', { get: () => data.blocked });
  const makeChannel = () => {
    const sent = [];
    const channel = {
      readyState: 'open',
      send: (raw) => sent.push(typeof raw === 'string' ? JSON.parse(raw) : raw),
      close() { this.readyState = 'closing'; },
    };
    const receive = (message) => channel.onmessage({
      data: typeof message === 'string' ? encoder.encode(message).buffer : JSON.stringify(message),
    });
    const closed = () => { channel.readyState = 'closed'; channel.onclose(); };
    return { channel, sent, receive, closed };
  };
  const connect = () => {
    const stream = makeChannel();
    s.connection = { pc: { createDataChannel: () => stream.channel } };
    s.control = { ...s.control };
    data.active();
    return stream;
  };
  const flushWrites = () => { for (const consume of writes.splice(0)) consume(); };
  return { s, data, terminal, connect, makeChannel, encoder, flushWrites, output: () => terminal.emulator.output };
}

test('fresh admission reattaches an open terminal from Files at its last size', () => {
  const { s, data, terminal, connect, encoder, output } = setup();
  const first = connect();
  assert.deepEqual(first.sent, []);
  s.stage.hidden = false;
  data.currentView = 'terminal';
  data.active();
  first.receive({ t: 'opened', id: 7 });
  first.receive('earlier output');
  assert.equal(output(), 'earlier output');

  s.stage.hidden = true;
  data.currentView = 'files';
  first.channel.readyState = 'closed';
  first.channel.onclose();
  assert.equal(data.hasTerminal, true);
  const second = connect();
  assert.deepEqual(second.sent, [{ t: 'open', id: 7, rows: 31, cols: 93, replay_limit: 80 * 1024 }]);
  second.receive({ t: 'opened', replay: 14 });
  second.receive('earlier output');
  assert.equal(data.canClose, true);
  assert.deepEqual(second.sent.at(-1), { t: 'ack', bytes: 14 });

  s.stage.hidden = false;
  data.currentView = 'terminal';
  data.active();
  assert.equal(output(), 'earlier output');
  assert.equal(terminal.controlsReady, false);
  terminal.emulator.render();
  assert.equal(terminal.keyboardSink().send({ t: 'x', v: 'echo current\r' }), true);
  assert.deepEqual(second.sent.at(-1), encoder.encode('echo current\r'));
  second.receive(' current');
  assert.equal(output(), 'earlier output current');
  second.receive({ t: 'exit', code: 0 });
  assert.equal(data.hasTerminal, false);
});

test('fresh admission uses a pending selection before the previous channel finishes closing', (t) => {
  for (const [target, selection] of [[9, { id: 9 }], [null, { new: true }]]) {
    const { terminal, connect } = setup('terminal');
    t.after(() => terminal.attachment.close());
    const first = connect();
    first.receive({ t: 'opened', id: 7 });
    terminal.select(target);
    assert.equal(terminal.selection, target);
    assert.deepEqual(first.sent.at(-1), { t: 'close' });
    const lateClose = first.channel.onclose;
    const reconnected = connect();
    first.channel.readyState = 'closed';
    lateClose();
    assert.deepEqual(reconnected.sent, [{ t: 'open', rows: 31, cols: 93, replay_limit: 80 * 1024, ...selection }]);
  }
});

test('readmission during a switch keeps queued writes out of the new terminal', () => {
  const { terminal, connect, flushWrites, output } = setup('terminal', { queueWrites: true });
  const first = connect();
  first.receive({ t: 'opened', id: 7 });
  const replaced = terminal.emulator;
  first.receive('old output');
  terminal.select(9);

  const next = connect();
  next.receive({ t: 'opened', id: 9 });
  next.receive('new output');
  flushWrites();

  assert.equal(replaced.disposed, true);
  assert.equal(output(), 'new output');
  assert.deepEqual(first.sent.at(-1), { t: 'close' });
  assert.deepEqual(next.sent.at(-1), { t: 'ack', bytes: 10 });
});

test('terminal switch progress clears at reveal only for the visible terminal', () => {
  for (const [hiddenOnClose, hiddenOnOpen] of [[false, false], [true, true], [false, true]]) {
    const { s, terminal, connect, makeChannel } = setup('terminal');
    const first = connect();
    const next = makeChannel();
    s.connection = { pc: { createDataChannel: () => next.channel } };
    first.receive({ t: 'opened', id: 7 });
    terminal.select(9);

    s.stage.hidden = hiddenOnClose;
    first.closed();
    assert.equal(s.waiting?.firstElementChild?.textContent, hiddenOnClose ? 'terminal.openPrepare' : 'terminal.openNumbered');

    s.stage.hidden = hiddenOnOpen;
    if (hiddenOnOpen) s.setWaiting('files notice');
    next.receive({ t: 'opened', id: 9 });
    assert.equal(hiddenOnOpen ? s.waiting : s.waiting?.firstElementChild?.textContent,
      hiddenOnOpen ? 'files notice' : 'terminal.openDraw');
    terminal.emulator.render();
    assert.equal(s.waiting, hiddenOnOpen ? 'files notice' : null);
  }
});

test('opened refreshes the toolbar and a picker drawn before attachment', () => {
  const { s, data, connect } = setup('terminal');
  let panel;
  Object.assign(data, {
    terminalList: new TerminalList(data),
    viewText: { textContent: 'terminal.label' }, viewButton: new Element('button'),
  });
  s.toolbar = {
    panelKind: 'views', fit() {},
    refreshPanel(kind) { if (this.panelKind === kind) panel = data.viewPanel(); },
  };
  s.updateRemoteControls = () => data.updateControls();

  const first = connect();
  s.control.groups = [{ id: 'home', name: 'Home', kind: 'workspace' }];
  s.control.rows = [{ id: 7, attached: true, group: 'home' }, { id: 9, attached: false, group: 'home' }];
  data.terminalList.expandedGroups.add('home');
  data.refreshTerminalList();
  const firstAction = () => panel.childNodes.find((node) => node.className === 'session-section')
    .childNodes.find((node) => node.className === 'terminal-group-list').childNodes[0].childNodes[1]
    .childNodes.find((row) => row.className === 'list-row dense view-row').childNodes[1];
  assert.equal(firstAction().getAttribute('disabled'), null);
  assert.equal(data.viewText.textContent, 'terminal.label');

  first.receive({ t: 'opened', id: 7 });
  assert.equal(firstAction().getAttribute('disabled'), '');
  assert.equal(firstAction().childNodes[0], 'terminal.current');
  assert.equal(data.viewText.textContent, 'terminal.numbered');
});

test('copy rows group equal styles and use the terminal palette', async () => {
  const term = new Terminal({ cols: 16, rows: 4 });
  try {
    await new Promise((done) => term.write(
      '\x1b[31mred\x1b[1mB\x1b[0;38;5;202mP\x1b[2;3;4;7;48;2;1;2;3mD', done));
    const theme = { red: '#123456', brightRed: '#abcdef' };
    const { runs } = selectionRow(term.buffer.active.getLine(0), theme, true);
    assert.deepEqual(runs.map(({ parts }) => parts.map(({ text }) => text).join('')),
      ['red', 'B', 'P', 'D', '          ']);
    assert.deepEqual(runs.map(({ style }) => [style?.color, style?.background]), [
      ['#123456', ''], ['#abcdef', ''], ['#ff5f00', ''],
      ['color-mix(in srgb, #010203 50%, transparent)', '#ff5f00'],
      [undefined, undefined],
    ]);
    assert.ok(runs[1].style.bold);
    assert.ok(runs[3].style.italic && runs[3].style.underline);
  } finally {
    term.dispose();
  }
});

test('copy offsets preserve wide and combined cells and skip unused wrap padding', async () => {
  const term = new Terminal({ cols: 6, rows: 4 });
  try {
    await new Promise((done) => term.write('abcde中e\u0301 \r\nend  ', done));
    const buffer = term.buffer.active;
    const rows = Array.from({ length: buffer.length }, (_, i) => selectionRow(buffer.getLine(i), {}));
    assert.equal(selectionColumn(rows[1], 1), 2);
    assert.equal(selectionColumn(rows[1], 2), 2);
    assert.equal(selectionColumn(rows[1], 2, true), 3);
    const read = (row) => rows[row];
    assert.equal(selectedBufferText(read, { row: 0, column: 4 }, { row: 2, column: 5 }), 'e中e\u0301\nend');
    assert.equal(selectedBufferText(read, { row: 1, column: 2 }, { row: 1, column: 3 }), 'e\u0301');
  } finally {
    term.dispose();
  }
});

test('grouped CJK runs preserve cell boundaries in text selections', async () => {
  const term = new Terminal({ cols: 24, rows: 2 });
  try {
    await new Promise((done) => term.write('a中ア한Ａ𠀀\x1b[31m日中\x1b[0m😀z', done));
    const row = selectionRow(term.buffer.active.getLine(0), {});
    assert.deepEqual(row.runs.map(({ parts }) => parts.filter((part) => part.doubleWidth).map(({ text }) => text)),
      [['中ア한Ａ𠀀'], ['日中'], []]);
    assert.ok(row.runs[2].parts.some((part) => part.text === '😀' && part.width));
    assert.deepEqual(Array.from({ length: 9 }, (_, offset) => selectionColumn(row, offset)),
      [0, 1, 3, 5, 7, 9, 9, 11, 13]);
    assert.equal(selectionColumn(row, 6, true), 11);
    assert.equal(selectedBufferText((i) => i === 0 ? row : undefined,
      { row: 0, column: 3 }, { row: 0, column: 13 }), 'ア한Ａ𠀀日');
  } finally {
    term.dispose();
  }
});
