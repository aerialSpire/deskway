import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { registerHooks } from 'node:module';
import { gzipSync } from 'node:zlib';
import { supportsReplayGzip, TerminalChannel } from '../../web/static/js/session/terminal-channel.js';
import { TERMINAL_FRAME, TERMINAL_INPUT_WINDOW, TERMINAL_OUTPUT_WINDOW, TERMINAL_REPLAY_MAX } from '../../web/static/js/core/proto.js';

function setup(target = null, { release = false, gzip = false, readyState = 'open' } = {}) {
  const sent = [], output = [], status = [];
  const changes = new EventEmitter();
  const record = (list, item) => { list.push(item); changes.emit('change'); };
  const channel = {
    readyState, bufferedAmount: 0,
    send: (data) => record(sent, typeof data === 'string' ? JSON.parse(data) : data),
    close() { this.readyState = 'closed'; this.onclose(); },
  };
  const terminal = new TerminalChannel(channel, (bytes, done) => record(output, { bytes, done }), (m) => record(status, m), () => release, () => gzip);
  const receive = (m) => channel.onmessage({ data: m instanceof ArrayBuffer ? m : JSON.stringify(m) });
  terminal.size(24, 80, target);
  const until = async (predicate) => { while (!predicate()) await once(changes, 'change'); };
  return { terminal, channel, sent, output, status, receive, until };
}

test('open and resize use the terminal channel', () => {
  for (const [target, id, selection] of [
    [null, 21, { new: true }], [7, 7, { id: 7 }],
  ]) {
    const { terminal, sent, receive } = setup(target);
    assert.deepEqual(sent.shift(), { t: 'open', rows: 24, cols: 80, ...selection });
    terminal.input(Uint8Array.of(3));
    assert.equal(sent.length, 0);
    receive({ t: 'opened', id, number: id });
    assert.equal(terminal.id, id);
    terminal.size(24, 80, target);
    terminal.size(31, 93, target);
    assert.deepEqual(sent.shift(), { t: 'resize', rows: 31, cols: 93 });
  }
});

test('detachment reports after queued output', () => {
  const { terminal, sent, output, status, receive } = setup(7);
  assert.deepEqual(sent.shift(), { t: 'open', rows: 24, cols: 80, id: 7 });
  receive({ t: 'opened', id: 7, number: 7 });
  terminal.size(31, 93, 7);
  assert.deepEqual(sent.shift(), { t: 'resize', rows: 31, cols: 93 });
  receive(new ArrayBuffer(3));
  receive({ t: 'detached', reason: 'taken' });
  assert.equal(terminal.attached, false);
  assert.deepEqual(status, [{ t: 'opened', id: 7, number: 7 }]);
  output[0].done();
  assert.deepEqual(status.at(-1), { t: 'detached', reason: 'taken' });
  assert.deepEqual(sent.shift(), { t: 'ack', bytes: 3 });
});

test('switching sends close and waits for the channel and outstanding emulator writes', () => {
  for (const channelClosesFirst of [false, true]) {
    const { terminal, channel, sent, output, status, receive } = setup(4);
    receive({ t: 'opened', id: 4, number: 4 });
    receive(new ArrayBuffer(5));
    channel.close = () => { channel.readyState = 'closing'; };
    const closed = () => { channel.readyState = 'closed'; channel.onclose(); };
    let left = 0;
    terminal.leave(() => left++);
    assert.equal(channel.readyState, 'closing');
    assert.deepEqual(sent.at(-1), { t: 'close' });
    const consumed = output[0].done;
    const [before, after] = channelClosesFirst ? [closed, consumed] : [consumed, closed];
    before();
    assert.equal(left, 0);
    after();
    assert.equal(left, 1);
    assert.deepEqual(status, [{ t: 'opened', id: 4, number: 4 }]);
  }
});

test('replay consumes ordinary output credit and enables input after the emulator catches up', () => {
  const { terminal, sent, output, status, receive } = setup();
  const opened = { t: 'opened', number: 1, replay: 5 };
  receive(opened);
  assert.equal(terminal.attached, true);
  receive(new ArrayBuffer(3));
  receive(new ArrayBuffer(2));
  output[0].done();
  terminal.input(Uint8Array.of(1));
  assert.equal(terminal.running, false);
  assert.deepEqual(status, []);
  assert.deepEqual(sent.slice(1), [{ t: 'ack', bytes: 3 }]);
  output[1].done();
  assert.deepEqual(status, [opened]);
  assert.equal(terminal.running, true);
  assert.deepEqual(sent.at(-1), { t: 'ack', bytes: 2 });
});

test('opening phase follows the channel from preparation through rendering', () => {
  const { terminal, channel, output, receive } = setup(null, { readyState: 'connecting' });
  assert.equal(terminal.openingPhase, 'connecting');
  channel.readyState = 'open';
  assert.equal(terminal.openingPhase, 'preparing');
  terminal.size(24, 80, 3);
  assert.equal(terminal.openingPhase, 'opening');
  receive({ t: 'opened', id: 3, number: 3, replay: 3 });
  assert.equal(terminal.openingPhase, 'receiving');
  receive(new ArrayBuffer(3));
  assert.equal(terminal.openingPhase, 'drawing');
  output[0].done();
  assert.equal(terminal.openingPhase, 'drawing');
  terminal.drawn = true;
  assert.equal(terminal.openingPhase, undefined);

  const failed = setup(3);
  failed.receive({ t: 'error', why: 'io' });
  assert.equal(failed.terminal.openingPhase, undefined);
});

test('the host bridge replays shown panes first and loads background panes one at a time', async (t) => {
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.window = {};
  t.after(() => { delete globalThis.matchMedia; delete globalThis.window; });
  const bridgeUrl = new URL('../../host/src/ui/shell-bridge.js', import.meta.url);
  // The host serves its own copy of the web parts it uses (host/src/ui/web), as its window loads them.
  const assets = new URL('../../host/src/ui/web/', import.meta.url);
  const hook = registerHooks({
    resolve(specifier, context, next) {
      return next(context.parentURL === bridgeUrl.href && specifier.startsWith('./js/')
        ? new URL(specifier, assets).href : specifier, context);
    },
  });
  const { shellBridge } = await import(bridgeUrl.href).finally(() => hook.deregister());
  const frames = [], writes = [];
  const bridge = shellBridge({ send(frame) { frames.push(frame); } });
  bridge.onChange(() => {});
  window.setTerminalStatus([{ id: 6, number: 1, attached: true, here: false }], false, 'epoch');
  const shown = new Set([1, 6]);
  const panes = new Map();
  const size = () => ({ rows: 24, cols: 80 });
  for (const id of [2, 3, 4, 5, 6, 1]) {
    const terminal = bridge.open({ id: String(id), size, shown: () => shown.has(id) });
    terminal.on({ bound() {}, attached() {}, taken() {}, ended() {}, failed() {},
      output(_bytes, done) { writes.push(done); } });
    panes.set(id, { terminal, link: frames.at(-1).id });
  }
  const message = (id, frame) => window.terminalMessage(panes.get(id).link, false, JSON.stringify(frame));
  const opened = (id, replay) => message(id, { t: 'opened', id, number: id, replay });
  const replays = () => frames.filter(({ cmd }) => cmd === 'send').map(({ data }) => JSON.parse(data))
    .filter(({ t }) => t === 'open').map(({ id }) => id);
  const connect = async (id) => {
    await window.terminalConnected(panes.get(id).link);
    message(id, { t: 'bound', id, number: id });
    if (id !== 6) message(id, { t: 'attach-ready', id });
  };
  for (const id of panes.keys()) await connect(id);
  assert.deepEqual(replays(), [1]);
  assert.equal(frames.filter(({ cmd, data }) => cmd === 'send' && JSON.parse(data).t === 'bind').length, panes.size);

  opened(1, 1);
  window.terminalMessage(panes.get(1).link, true, 'YQ==');
  shown.delete(1);
  shown.add(4);
  for (const { terminal } of panes.values()) terminal.changed();
  assert.deepEqual(replays(), [1, 4]);
  message(1, { t: 'error', why: 'io' });
  await Promise.resolve();
  assert.deepEqual(replays(), [1, 4]);

  panes.get(4).terminal.close();
  await Promise.resolve();
  assert.deepEqual(replays(), [1, 4, 2]);
  opened(2, 1);
  window.terminalMessage(panes.get(2).link, true, 'Yg==');
  await Promise.resolve();
  assert.deepEqual(replays(), [1, 4, 2]);
  writes[1]();
  await Promise.resolve();
  assert.deepEqual(replays(), [1, 4, 2, 3]);
  message(3, { t: 'closed' });
  await Promise.resolve();
  assert.deepEqual(replays(), [1, 4, 2, 3, 5]);
  writes[0]();
});

test('gzip capability requires a working gzip decoder', (t) => {
  const decoder = globalThis.DecompressionStream;
  assert.ok(supportsReplayGzip());
  t.after(() => { globalThis.DecompressionStream = decoder; });
  for (const unsupported of [undefined, class { constructor() { throw new Error('gzip unavailable'); } }]) {
    globalThis.DecompressionStream = unsupported;
    assert.equal(supportsReplayGzip(), false);
  }
});

test('gzip replay writes decoded frames in order and credits wire bytes', { timeout: 3000 }, async () => {
  const replay = Buffer.from('\x1b[?2004hTerminal replay 你好\r\n'.repeat(3000));
  const compressed = gzipSync(replay);
  for (const cuts of [[1, 3, 9, compressed.length - 7], [11, 29, compressed.length - 1]]) {
    const { terminal, sent, output, status, receive, until } = setup(undefined, { gzip: true });
    const opened = { t: 'opened', number: 1, replay: compressed.length, encoding: 'gzip' };
    const frames = [...cuts, compressed.length].map((end, i) => compressed.subarray(cuts[i - 1] ?? 0, end));
    receive(opened);
    for (const frame of frames) receive(Uint8Array.from(frame).buffer);

    const written = [];
    for (let size = 0; size < replay.length;) {
      await until(() => output.length > 0);
      const { bytes, done } = output.shift();
      written.push(bytes);
      size += bytes.length;
      assert.equal(terminal.running, false);
      terminal.input(Uint8Array.of(1));
      assert.deepEqual(status, []);
      assert.ok(sent.slice(1).every((message) => message.t === 'ack'));
      assert.ok(sent.slice(1).length < frames.length, 'the final frame still awaits the renderer');
      done();
    }
    await until(() => status.length > 0);
    assert.deepEqual(Buffer.concat(written), replay);
    assert.deepEqual(sent.slice(1), frames.map((frame) => ({ t: 'ack', bytes: frame.length })));
    assert.deepEqual(status, [opened]);
    assert.equal(terminal.running, true);

    receive(Uint8Array.of(7, 8).buffer);
    assert.deepEqual(output[0].bytes, Uint8Array.of(7, 8));
    output[0].done();
    terminal.input(Uint8Array.of(9));
    assert.deepEqual(sent.slice(-2), [{ t: 'ack', bytes: 2 }, Uint8Array.of(9)]);
  }
});

test('gzip replay returns credit before the whole stream arrives', { timeout: 3000 }, async () => {
  const noise = Buffer.alloc(TERMINAL_OUTPUT_WINDOW + TERMINAL_FRAME);
  let seed = 123456789;
  for (let i = 0; i < noise.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    noise[i] = seed;
  }
  const replay = Buffer.concat([noise, Buffer.alloc(TERMINAL_OUTPUT_WINDOW)]);
  const compressed = gzipSync(replay);
  assert.ok(compressed.length > TERMINAL_OUTPUT_WINDOW);
  const { sent, output, status, receive, until } = setup(undefined, { gzip: true });
  receive({ t: 'opened', number: 1, encoding: 'gzip', replay: compressed.length });
  const written = [];
  let offset = 0, acknowledged = 0, acks = 1;
  while (!status.length) {
    while (offset < compressed.length) {
      const end = Math.min(offset + TERMINAL_FRAME, compressed.length);
      if (end - acknowledged > TERMINAL_OUTPUT_WINDOW) break;
      receive(Uint8Array.from(compressed.subarray(offset, end)).buffer);
      offset = end;
    }
    await until(() => sent.length > acks || output.length || status.length);
    for (const ack of sent.slice(acks)) acknowledged += ack.bytes;
    acks = sent.length;
    if (output.length) {
      const { bytes, done } = output.shift();
      written.push(bytes);
      done();
    }
  }
  assert.equal(acknowledged, compressed.length);
  assert.deepEqual(Buffer.concat(written), replay);
});

test('the final gzip acknowledgement waits for all decoded writes', { timeout: 3000 }, async () => {
  const replay = Buffer.alloc(128 * 1024, 65);
  const bytes = gzipSync(replay);
  const split = bytes.length - 8;
  const { sent, output, status, receive, until } = setup(undefined, { gzip: true });
  receive({ t: 'opened', number: 1, encoding: 'gzip', replay: bytes.length });
  receive(Uint8Array.from(bytes.subarray(0, split)).buffer);
  receive(Uint8Array.from(bytes.subarray(split)).buffer);
  let written = 0;
  while (written < replay.length) {
    await until(() => output.length);
    const { bytes: chunk, done } = output.shift();
    await new Promise((turn) => setImmediate(turn));
    assert.ok(sent.length < 3);
    written += chunk.length;
    done();
  }
  assert.equal(written, replay.length);
  await until(() => status.length);
  assert.deepEqual(sent.slice(1), [{ t: 'ack', bytes: split }, { t: 'ack', bytes: 8 }]);
});

test('a replay is bounded on the wire and after gzip decoding', { timeout: 3000 }, async () => {
  const error = { t: 'error', why: 'protocol' };
  for (const encoding of [undefined, 'gzip']) {
    const { receive, status, output, channel } = setup(undefined, { gzip: true });
    receive({ t: 'opened', number: 1, encoding, replay: TERMINAL_REPLAY_MAX + 1 });
    assert.deepEqual(status, [error]);
    assert.equal(channel.readyState, 'closed');
    assert.deepEqual(output, []);
  }
  for (const size of [TERMINAL_REPLAY_MAX, TERMINAL_REPLAY_MAX + 1]) {
    const { receive, status, output, sent, until } = setup(undefined, { gzip: true });
    const bytes = gzipSync(Buffer.alloc(size, 65));
    const opened = { t: 'opened', number: 1, encoding: 'gzip', replay: bytes.length };
    receive(opened);
    receive(Uint8Array.from(bytes).buffer);
    let written = 0;
    while (!status.length) {
      await until(() => output.length || status.length);
      if (!output.length) break;
      const { bytes: chunk, done } = output.shift();
      written += chunk.length;
      assert.ok(written <= TERMINAL_REPLAY_MAX);
      done();
    }
    assert.deepEqual(status, [size === TERMINAL_REPLAY_MAX ? opened : error]);
    if (size === TERMINAL_REPLAY_MAX) assert.equal(written, size);
    else assert.deepEqual(sent.slice(1), []);
  }
});

test('bad gzip framing ends the attachment as a protocol error', { timeout: 3000 }, async () => {
  const valid = gzipSync('hello');
  for (const bytes of [Uint8Array.of(1, 2, 3), valid.subarray(0, -1)]) {
    const { terminal, channel, sent, output, status, receive, until } = setup(undefined, { gzip: true });
    receive({ t: 'opened', number: 1, encoding: 'gzip', replay: bytes.length });
    receive(Uint8Array.from(bytes).buffer);
    while (!status.length) {
      await until(() => output.length || status.length);
      output.shift()?.done();
    }
    assert.deepEqual(status, [{ t: 'error', why: 'protocol' }]);
    assert.equal(terminal.running, false);
    assert.equal(channel.readyState, 'closed');
    assert.equal(sent.length, 1, 'corrupt replay receives no final acknowledgement');
  }
});

test('interrupted gzip replay drains decoded output and keeps the host error', { timeout: 3000 }, async () => {
  const replay = Buffer.from('replay before interruption\r\n'.repeat(1600));
  const compressed = gzipSync(replay);
  const error = { t: 'error', why: 'io' };
  const { output, status, receive, until } = setup(undefined, { gzip: true });
  receive({ t: 'opened', number: 1, encoding: 'gzip', replay: compressed.length });
  receive(Uint8Array.from(compressed.subarray(0, -8)).buffer);
  receive(error);
  const written = [];
  while (!status.length) {
    await until(() => output.length || status.length);
    if (output.length) {
      const { bytes, done } = output.shift();
      written.push(bytes);
      assert.deepEqual(status, []);
      done();
    }
  }
  assert.deepEqual(Buffer.concat(written), replay);
  assert.deepEqual(status, [error]);
});

test('explicit close completes after confirmation or shell exit and pending output', () => {
  for (const result of [{ t: 'closed' }, { t: 'exit', code: 17 }]) {
    const { terminal, sent, receive, output, status } = setup();
    assert.equal(terminal.terminate(), false);
    receive({ t: 'opened', number: 1 });
    receive(new ArrayBuffer(1));
    assert.equal(terminal.terminate(), true);
    assert.equal(terminal.terminate(), false);
    assert.equal(terminal.running, false);
    assert.deepEqual(sent.slice(1), [{ t: 'terminate' }]);
    receive(result);
    assert.deepEqual(status, [{ t: 'opened', number: 1 }]);
    output[0].done();
    assert.deepEqual(status.at(-1), { t: 'closed' });
  }
});

test('a failed close shows an error and resumes input on the same attachment', () => {
  const { terminal, sent, receive, status } = setup();
  receive({ t: 'opened', number: 1 });
  assert.equal(terminal.terminate(), true);
  const error = { t: 'error', why: 'close' };
  receive(error);
  assert.deepEqual(status.at(-1), error);
  assert.equal(terminal.running, true);
  const input = Uint8Array.of(1);
  terminal.input(input);
  assert.deepEqual(sent.at(-1), input);
  assert.equal(terminal.terminate(), true);
});

test('input waits for PTY credit and preserves order across a paste and a key', () => {
  const { terminal, channel, sent, receive } = setup();
  receive({ t: 'opened', number: 1 });
  sent.length = 0;
  const paste = Uint8Array.from({ length: 5 * TERMINAL_INPUT_WINDOW + 11 }, (_, i) => i % 251);
  const key = Uint8Array.of(4);
  terminal.input(paste);
  assert.equal(sent.length, TERMINAL_INPUT_WINDOW / TERMINAL_FRAME);
  assert.equal(sent.reduce((n, frame) => n + frame.length, 0), TERMINAL_INPUT_WINDOW);
  assert.equal(channel.bufferedAmount, 0);
  terminal.input(key);
  assert.equal(sent.length, TERMINAL_INPUT_WINDOW / TERMINAL_FRAME);
  receive({ t: 'ack', bytes: 7 });
  assert.equal(sent.at(-1).length, 7);
  for (let remaining = paste.length + key.length - TERMINAL_INPUT_WINDOW - 7; remaining > 0; remaining -= TERMINAL_FRAME) {
    receive({ t: 'ack', bytes: TERMINAL_FRAME });
  }
  assert(sent.every((frame) => frame.length <= TERMINAL_FRAME));
  assert.deepEqual(Buffer.concat(sent), Buffer.concat([paste, key]));
});

test('a paste receipt follows its queued bytes until acknowledged or closed', async () => {
  const { terminal, channel, sent, receive } = setup();
  receive({ t: 'opened', number: 1 });
  terminal.input(new Uint8Array(TERMINAL_INPUT_WINDOW));
  const paste = Uint8Array.of(11, 12, 13);
  const key = Uint8Array.of(14);
  let result;
  const receipt = terminal.inputReceipt(() => terminal.input(paste)).then((ok) => { result = ok; return ok; });
  terminal.input(key);
  assert.equal(sent.at(-1).length, TERMINAL_FRAME);

  receive({ t: 'ack', bytes: TERMINAL_INPUT_WINDOW });
  assert.deepEqual(sent.slice(-2), [paste, key]);
  receive({ t: 'ack', bytes: paste.length - 1 });
  await Promise.resolve();
  assert.equal(result, undefined);
  receive({ t: 'ack', bytes: 1 });
  assert.equal(await receipt, true);

  terminal.input(new Uint8Array(TERMINAL_INPUT_WINDOW));
  const abandoned = terminal.inputReceipt(() => terminal.input(paste));
  channel.close();
  assert.equal(await abandoned, false);
});

test('credit returns after processing and exit follows the last output', () => {
  const { terminal, sent, output, status, receive } = setup();
  receive({ t: 'opened', number: 1 });
  receive(Uint8Array.of(27, 255, 10).buffer);
  receive(Uint8Array.of(5).buffer);
  receive({ t: 'exit', code: -15 });
  assert.equal(terminal.running, false);
  assert.deepEqual(status, [{ t: 'opened', number: 1 }]);
  assert.deepEqual(sent.slice(1), []);
  assert.deepEqual(output[0].bytes, Uint8Array.of(27, 255, 10));
  output[0].done();
  assert.deepEqual(sent.slice(1), [{ t: 'ack', bytes: 3 }]);
  assert.equal(status.length, 1);
  output[1].done();
  assert.deepEqual(sent.slice(1), [{ t: 'ack', bytes: 3 }, { t: 'ack', bytes: 1 }]);
  assert.deepEqual(status.at(-1), { t: 'exit', code: -15 });
});

test('terminal messages cannot overrun the output window or reverse message direction', () => {
  for (const invalid of [new ArrayBuffer(TERMINAL_FRAME + 1), { t: 'resize', rows: 24, cols: 80 }, { t: 'exit', code: '0' }]) {
    const { receive, status } = setup();
    receive({ t: 'opened', number: 1 });
    receive(invalid);
    assert.deepEqual(status.at(-1), { t: 'error', why: 'protocol' });
  }
  for (const bytes of [0, -1, 2, 1.5]) {
    const { terminal, receive, status } = setup();
    receive({ t: 'opened', number: 1 });
    terminal.input(Uint8Array.of(1));
    receive({ t: 'ack', bytes });
    assert.deepEqual(status.at(-1), { t: 'error', why: 'protocol' });
  }
  const { receive, status, output, channel } = setup();
  receive({ t: 'opened', number: 1 });
  for (let n = 0; n < TERMINAL_OUTPUT_WINDOW; n += TERMINAL_FRAME) receive(new ArrayBuffer(TERMINAL_FRAME));
  receive(new ArrayBuffer(1));
  assert.equal(channel.readyState, 'closed');
  assert.equal(output.length, TERMINAL_OUTPUT_WINDOW / TERMINAL_FRAME);
  assert.deepEqual(status, [{ t: 'opened', number: 1 }]);
  for (const chunk of output) chunk.done();
  assert.deepEqual(status.at(-1), { t: 'error', why: 'protocol' });
});

test('a negotiated release drains the receipt and the old renderer before switching', () => {
  const { terminal, channel, sent, output, receive } = setup(7, { release: true });
  receive({ t: 'opened', id: 7, number: 7 });
  receive(new ArrayBuffer(4));
  let left = false;
  terminal.leave(() => { left = true; });
  assert.equal(channel.readyState, 'open');
  assert.deepEqual(sent.at(-1), { t: 'close' });
  receive({ t: 'released' });
  assert.equal(channel.readyState, 'closed');
  assert.equal(left, false);
  output[0].done();
  assert.equal(left, true);
});
