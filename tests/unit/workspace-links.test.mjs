import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAPS, CHANNEL, Control, MIN_VERSION, PROTOCOL_VERSION, REASONS, Signal } from '../../web/static/js/core/proto.js';
import { terminalProgress } from '../../web/static/js/ui/terminal/terminal-groups.js';
import { Connection } from '../../web/static/js/session/connection.js';
import { TerminalStream } from '../../web/static/js/session/terminal-stream.js';
import { WorkspaceChannel } from '../../web/static/js/session/workspace-channel.js';
import { connections } from '../../web/static/js/session/connections.js';
import { WorkspaceLink } from '../../web/static/js/session/workspace-link.js';
import { pathHealth, pathProgress, sameStatus, TIMING, workspaceStatus } from '../../web/static/js/session/workspace-state.js';
globalThis.matchMedia = () => ({ matches: false });
globalThis.document = { getElementById: () => null, addEventListener() {}, removeEventListener() {} };
const { Computers, keptComputers } = await import('../../web/static/js/session/computers.js');
import { computerList, groupId, terminalId, terminalIdentity } from '../../web/static/js/models/terminal-ids.js';
import { FakePeer, fakeTimers, settle } from './connection-fakes.mjs';

const pc = (id, online = true) => ({ id, online, name: id.toUpperCase(), os: 'windows', caps: [CAPS.DESK, CAPS.WORKSPACE] });
const row = (id, fields) => ({ id, number: id, since: 1, attached: false, name: '', group: 'home', workspace_group: 'home', ...fields });
const groups = [{ id: 'home', name: 'Home', kind: 'workspace' }, { id: 'project', name: 'Project', kind: 'workspace' }];
let serial = 0;

function fakeEnvironment() {
  const timers = fakeTimers();
  const sent = [];
  const deps = { timers, Peer: FakePeer, randomId: () => `session-${++serial}`, pageHandle: () => `page-${++serial}`,
    socket: { send: (message) => sent.push(message), isOpen: () => true }, sign: async (offer) => ({ page: offer.page }),
  };
  const signal = (connection, message) => connections.onSignal({ session: connection.id, ...message });
  const open = async (connection, access = {}, caps = [CAPS.WORKSPACE, CAPS.SHELLS]) => {
    signal(connection, { type: Signal.ICE, ice: [], epoch: 0 });
    signal(connection, { type: Signal.NONCE, nonce: 'nonce' });
    await settle();
    const input = connection.channels.input;
    input.open();
    input.message({ t: Control.HELLO, version: PROTOCOL_VERSION, caps });
    input.message({ t: Control.WORKSPACE_ACCESS, ...access });
    return input;
  };
  const list = (input, terminals, rev = 1, epoch = 'run') => input.message({ t: Control.TERMINAL_LIST, epoch, rev, terminals, groups, more: false });
  return { deps, timers, sent, signal, open, list };
}

test('workspace status classifies every end reason and each presentation state', () => {
  const blocked = ['auth', 'nokey', 'old', 'forged', 'forbidden', 'permissions', 'no_user_session', 'panel_unavailable',
    'user_changed', 'remote_off', 'browser_off', 'full', 'no_desktop', 'no_terminal', 'view_only', 'denied', 'ai_off'];
  const page = ['unreachable', 'old', 'nokey', 'forged'];
  for (const end of [...REASONS, ...page]) {
    const state = blocked.includes(end) ? 'blocked' : end === 'offline' ? 'offline' : end === 'locked' ? 'locked' : 'failed';
    assert.deepEqual(workspaceStatus({ device: pc('state'), running: true, end }),
      state === 'offline' ? { state } : { state, reason: end }, end);
  }
  for (const [input, want] of [
    [{ running: false }, { state: 'idle' }],
    [{ connection: 'connecting' }, { state: 'connecting' }],
    [{ connection: 'connecting', retrying: true }, { state: 'reconnecting' }],
    [{ connection: 'recovering' }, { state: 'reconnecting' }],
    [{ connection: 'active' }, { state: 'connecting' }],
    [{ connection: 'active', access: {} }, { state: 'ready' }],
    [{ connection: 'active', access: { reason: 'locked', account: 'Alice' } }, { state: 'locked', reason: 'locked', account: 'Alice' }],
    [{ connection: 'active', access: { reason: 'locked' } }, { state: 'locked', reason: 'locked' }],
    [{ connection: 'active', access: { reason: 'no_user_session' } }, { state: 'blocked', reason: 'no_user_session' }],
    [{ connection: 'active', access: { reason: 'view_only' } }, { state: 'blocked', reason: 'view_only' }],
    [{ device: { online: false }, connection: 'recovering' }, { state: 'offline' }],
    [{ device: { online: true, version: PROTOCOL_VERSION - 1 } }, { state: 'blocked', reason: 'old' }],
    [{ device: { online: true, key_status: 'sign_in_again' } }, { state: 'blocked', reason: 'auth' }],
    // Closed to browsers in the device list: said before any connection, and over one that is still up.
    [{ device: { online: true, remote_off: true }, running: false }, { state: 'blocked', reason: 'remote_off' }],
    [{ device: { online: true, ai: { browser: false } }, connection: 'active', access: {} }, { state: 'blocked', reason: 'browser_off' }],
    [{ device: { online: true, ai: { browser: true } }, running: false }, { state: 'idle' }],
    [{ device: { online: false, ai: { browser: false } } }, { state: 'offline' }],
    [{ connection: 'active', access: {}, health: { stale: true, rtt: 12, bars: 4 } }, { state: 'ready', stale: true }],
    // Kept connected is said with the link ready, and only then.
    [{ connection: 'active', access: {}, kept: true }, { state: 'ready', kept: true }],
    [{ connection: 'connecting', kept: true }, { state: 'connecting' }],
  ]) {
    const status = workspaceStatus({ device: pc('state'), running: true, ...input });
    assert.deepEqual(status, want);
    assert.equal(Object.isFrozen(status), true);
  }
});

test('a change of the kept choice is a change of status', () => {
  assert.equal(sameStatus({ state: 'ready', rtt: 12 }, { state: 'ready', rtt: 12, kept: true }), false);
  assert.equal(sameStatus({ state: 'ready', kept: true }, { state: 'ready', kept: true }), true);
});

test('path health uses both receive counters, quiet latency and per-bound hysteresis', () => {
  let health, progress;
  for (const [now, counters, rtt, pendingSince, want] of [
    // The bounds are 100, 180 and 260 ms (proto LATENCY_BARS_MS).
    [0, [4, 9, 1], 80, undefined, [80, 4, false]],
    [1000, [4, 9, 2], 120, undefined, [80, 4, false]],
    [2000, [4, 10, 2], 300, undefined, [300, 4, false]],
    [4000, [4, 11, 2], 130, undefined, [130, 3, false]],
    [6000, [4, 11, 2], 125, undefined, [125, 3, false]],
    [7000, [4, 11, 2], 200, 5000, [125, 3, true]],
    [8000, [4, 11, 2], 200, undefined, [125, 3, true]],
    [9000, [5, 11, 2], 200, undefined, [200, 3, false]],
    [11000, [5, 11, 3], 200, undefined, [200, 2, false]],
  ]) {
    progress = pathProgress(progress, { pair: 'pair', counters }, now);
    health = pathHealth(health, { route: 'direct', rtt, progress, pendingSince }, now);
    assert.deepEqual([health.rtt, health.bars, health.stale], want);
  }
});

test('registry routes signaling and socket changes while each connection lives', async () => {
  const env = fakeEnvironment();
  const one = new WorkspaceLink({ device: pc('one'), deps: env.deps });
  const two = new WorkspaceLink({ device: pc('two'), deps: env.deps });
  one.start();
  two.start();
  const a = one.connection, b = two.connection;
  env.signal(a, { type: Signal.NONCE, nonce: 'one' });
  connections.onSignal({ type: Signal.NONCE, session: 'missing', nonce: 'stale' });
  assert.equal(a.nonce, 'one');
  assert.equal(b.nonce, null);
  connections.onSocketDown();
  assert.equal(a.cause, 'server');
  assert.equal(b.cause, 'server');
  connections.onSocketUp();
  assert.deepEqual(env.sent.slice(-2).map(({ type, session }) => [type, session]), [[Signal.ATTACH, a.id], [Signal.CHALLENGE, b.id]]);
  one.stop();
  connections.onSocketDown();
  connections.onSocketUp();
  assert.equal(env.sent.at(-1).session, b.id);
  assert.equal(a.serverDown, false);
  assert.equal(b.serverDown, false);
  two.stop();
});

test('a device is asked on its one connection: a computer once its workspace is open, a phone at once, and anew after a reconnect', async () => {
  for (const [device, caps, locked] of [
    [pc('asked'), [CAPS.WORKSPACE, CAPS.INSPECT], true],
    [{ id: 'phone', online: true, form: 'phone', access: 'adb', caps: [CAPS.DESK, CAPS.INSPECT] }, [CAPS.DESK, CAPS.INSPECT], false],
    [{ id: 'old', online: true, form: 'phone', access: 'adb', caps: [CAPS.DESK] }, [CAPS.DESK], undefined],
  ]) {
    const env = fakeEnvironment();
    const link = new WorkspaceLink({ device, deps: env.deps });
    link.start();
    const input = await env.open(link.connection, locked ? { reason: 'locked' } : {}, caps);
    link.connection.pc.set('connected');
    if (locked === undefined || locked) await assert.rejects(link.inspector.ask({ op: 'windows' }), { code: 'unavailable' }, device.id);
    assert.equal(link.connection.pc.channels[CHANNEL.INSPECT], undefined);
    if (locked === undefined) { link.stop(); continue; }
    if (locked) input.message({ t: Control.WORKSPACE_ACCESS });
    assert.equal(link.inspectable, true, device.id);
    const asked = link.inspector.ask({ op: 'windows' });
    assert.ok(link.connection.pc.channels[CHANNEL.INSPECT]);
    link.connection.end('failed');
    await assert.rejects(asked, { code: 'unavailable' });
    assert.equal(link.inspectable, false);
    env.timers.advance(1000);
    await env.open(link.connection, {}, caps);
    link.connection.pc.set('connected');
    const again = link.inspector.ask({ op: 'windows' });
    const channel = link.connection.pc.channels[CHANNEL.INSPECT];
    channel.open();
    channel.message({ t: 'answer', r: channel.sent[0].r, part: '{"result":[]}', more: false });
    assert.deepEqual(await again, []);
    link.stop();
  }
});

test('a link in use connects again by itself once browsers are let in again', () => {
  for (const [reason, closed, opened] of [
    ['browser_off', { ai: { browser: false } }, { ai: { browser: true } }],
    ['remote_off', { remote_off: true }, {}],
  ]) {
    const env = fakeEnvironment();
    const device = pc(reason);
    const link = new WorkspaceLink({ device, deps: env.deps });
    link.start();
    link.updateDevice({ ...device, ...closed });
    link.connection.end(reason);
    link.retry();
    assert.equal(link.connection, undefined, reason);
    assert.deepEqual(link.status, { state: 'blocked', reason });
    link.updateDevice({ ...device, ...opened });
    assert.ok(link.connection, reason);
    env.timers.advance(TIMING.showBusy);
    assert.deepEqual(link.status, { state: 'connecting' });
    link.stop();
  }
});

test('workspace retries on schedule and cancels or accelerates a pending retry', async () => {
  const env = fakeEnvironment();
  const device = pc('retry');
  const link = new WorkspaceLink({ device, deps: env.deps });
  link.start();
  const page = link.page;
  for (const delay of [1000, 2000, 5000, 10000, 30000, 30000]) {
    const old = link.connection;
    old.end('failed');
    env.timers.advance(delay - 1);
    assert.equal(link.connection, undefined);
    env.timers.advance(1);
    assert.notEqual(link.connection.id, old.id);
    assert.equal(link.connection.page, page);
  }
  link.connection.end('gone');
  link.updateDevice({ ...device, online: false });
  env.timers.advance(120000);
  assert.equal(link.connection, undefined);
  assert.equal(link.status.state, 'offline');
  link.updateDevice(device);
  await env.open(link.connection);
  link.connection.end('gone');
  env.timers.advance(999);
  assert.equal(link.connection, undefined);
  link.retry();
  const retried = link.connection;
  env.timers.advance(1);
  assert.equal(link.connection, retried);
  link.connection.end('remote_off');
  link.updateDevice({ ...device, online: false });
  link.updateDevice(device);
  env.timers.advance(120000);
  assert.deepEqual(link.status, { state: 'blocked', reason: 'remote_off' });
  assert.equal(link.connection, undefined);
  link.retry();
  link.connection.end('failed');
  link.stop();
  env.timers.advance(120000);
  assert.equal(link.connection, undefined);
});

test('workspace requests match their replies and settle on connection end', async () => {
  const env = fakeEnvironment();
  const link = new WorkspaceLink({ device: pc('requests'), deps: env.deps });
  link.start();
  const input = await env.open(link.connection, { reason: 'locked', account: 'Alice' });
  assert.deepEqual(link.status, { state: 'locked', reason: 'locked', account: 'Alice' });
  const unlock = link.unlock('password');
  assert.deepEqual(input.sent.at(-1), { t: Control.WORKSPACE_UNLOCK, password: 'password' });
  input.message({ t: Control.WORKSPACE_UNLOCK_RESULT, result: 'ok' });
  assert.equal((await unlock).result, 'ok');
  input.message({ t: Control.WORKSPACE_ACCESS });
  const channel = link.channel;
  const group = channel.request(Control.TERMINAL_GROUP, { op: { kind: 'delete', id: 'x' } });
  const seq = input.sent.at(-1).seq;
  input.message({ t: Control.TERMINAL_GROUP_RESULT, seq: seq + 1, ok: false });
  input.message({ t: Control.TERMINAL_GROUP_RESULT, seq, ok: true });
  assert.equal((await group).ok, true);
  const pending = [channel.request(Control.TERMINAL_GROUP, { op: { kind: 'delete', id: 'y' } }),
    channel.request(Control.SHELLS), channel.request(Control.SET_SHELL, { id: 'sh' }), channel.request(Control.END_TERMINAL, { id: 1 })];
  link.connection.end('left');
  assert.deepEqual(await Promise.all(pending), [null, null, null, null]);
  link.stop();
});

test('a stopped retry waits for a deliberate retry or a server online transition', (t) => {
  const env = fakeEnvironment();
  const device = pc('manual');
  const link = new WorkspaceLink({ device, deps: env.deps, reconnect: false });
  t.after(() => link.stop());
  link.start();
  const first = link.connection;
  first.end('failed');
  assert.deepEqual([link.status.state, link.status.reason], ['failed', 'failed']);
  link.networkChanged();
  env.timers.advance(TIMING.retry.at(-1));
  assert.equal(link.connection, undefined);
  link.retry();
  assert.notEqual(link.connection, first);
  link.connection.end('offline');
  link.networkChanged();
  assert.deepEqual(link.status, { state: 'offline' });
  assert.equal(link.connection, undefined);
  link.updateDevice({ ...device, online: false });
  link.updateDevice(device);
  assert.ok(link.connection);
});

test('a missing workspace reply releases the request at its deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const env = fakeEnvironment();
  const link = new WorkspaceLink({ device: pc('requests'), deps: env.deps });
  link.start();
  t.after(() => link.stop());
  const input = await env.open(link.connection);
  const channel = link.channel;
  const pending = channel.request(Control.SHELLS);
  assert.equal(channel.request(Control.SHELLS), pending);
  t.mock.timers.tick(29_999);
  assert.equal(channel.request(Control.SHELLS), pending);
  t.mock.timers.tick(1);
  assert.equal(await Promise.race([pending, Promise.resolve('pending')]), null);
  const retry = channel.request(Control.SHELLS);
  assert.notEqual(retry, pending);
  input.message({ t: Control.SHELL_SETTINGS, shells: [] });
  assert.deepEqual(await retry, { t: Control.SHELL_SETTINGS, shells: [] });
});

test('a destination file relay borrows its computer link', async () => {
  const { openDestination } = await import('../../web/static/js/tools/files/file-relay.js');
  const env = fakeEnvironment();
  const device = pc('destination');
  const source = new Computers({ deps: env.deps, observeDevices: (report) => { report([device]); return () => {}; } });
  source.start();
  const link = source.link(device.id);
  const ready = [], ended = [];
  const stop = openDestination({ device, computers: source, transfersReady: (result) => ready.push(result),
    ended: (reason) => ended.push(reason) });
  await env.open(link.connection);
  const peer = link.connection.pc;
  peer.channels[CHANNEL.FILE_MANAGER].open();
  peer.channels[CHANNEL.FILE_TRANSFER].open();
  assert.equal(ready.length, 1);
  stop();
  assert.equal(link.connection.pc, peer);
  assert.equal(env.sent.filter(({ type }) => type === Signal.OFFER).length, 1);
  assert.deepEqual(ended, []);
  source.stop();
});

test('keep-connected defaults follow recent use and explicit choices', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const prefs = Object.fromEntries(ids.map((id, used) => [id, { used }]));
  prefs.a.keep = true;
  prefs.f.keep = false;
  assert.deepEqual([...keptComputers(ids, prefs)], ['a', 'c', 'd', 'e', 'g']);
});

test('returning to the foreground retries kept links and links open on demand', (t) => {
  const env = fakeEnvironment();
  const document = new EventTarget();
  t.mock.method(globalThis.document, 'addEventListener', document.addEventListener.bind(document));
  t.mock.method(globalThis.document, 'removeEventListener', document.removeEventListener.bind(document));
  const source = new Computers({ deps: env.deps, observeDevices: (update) => {
    update(['kept', 'open', 'unused'].map((id) => pc(id)));
    return () => {};
  } });
  source.preferences.open = source.preferences.unused = { keep: false };
  source.start();
  const release = source.use('open');
  const kept = source.link('kept'), open = source.link('open'), unused = source.link('unused');
  kept.connection.end('failed');
  open.connection.end('failed');
  assert.equal(kept.connection, undefined);
  assert.equal(open.connection, undefined);
  document.dispatchEvent(new Event('visibilitychange'));
  assert.ok(kept.connection);
  assert.ok(open.connection);
  assert.equal(unused.connection, undefined);
  release();
  source.stop();
});

const received = (packets, rtt = .012) => new Map([
  ['transport', { type: 'transport', selectedCandidatePairId: 'pair', packetsReceived: packets }],
  ['pair', { id: 'pair', type: 'candidate-pair', currentRoundTripTime: rtt, responsesReceived: packets }],
]);

test('only a busy state that lasts 300 ms is published', async (t) => {
  for (const [duration, connecting, reconnecting] of [
    [299, [], []], [300, ['connecting'], ['reconnecting']],
  ]) await t.test(String(duration), async () => {
    const env = fakeEnvironment();
    const link = new WorkspaceLink({ device: pc('flap'), deps: env.deps });
    t.after(() => link.stop());
    const states = [];
    link.on('status', ({ state }) => states.push(state));
    link.start();
    env.timers.advance(duration);
    await env.open(link.connection);
    assert.deepEqual(states.splice(0), [...connecting, 'ready']);
    link.connection.pc.set('disconnected');
    env.timers.advance(duration);
    link.connection.pc.set('connected');
    assert.deepEqual(states, reconnecting.length ? [...reconnecting, 'ready'] : []);
  });
});

test('network changes and waking check every kept and in-use peer in parallel', async (t) => {
  for (const event of ['online', 'change', 'visibilitychange', 'sleep']) await t.test(event, async (t) => {
    const env = fakeEnvironment();
    const document = new EventTarget(), window = new EventTarget(), network = new EventTarget();
    const source = new Computers({ deps: env.deps, document, window, network, observeDevices: (update) => {
      update(['live', 'dead', 'waiting', 'blocked'].map((id) => pc(id)));
      return () => {};
    } });
    t.after(() => source.stop());
    source.preferences.dead = { keep: false };
    source.start();
    source.use('dead');
    const live = source.link('live'), dead = source.link('dead');
    const waiting = source.link('waiting'), blocked = source.link('blocked');
    const peers = [live, dead].map((link) => link.connection);
    await Promise.all(peers.map((connection) => env.open(connection)));
    for (const connection of peers) connection.pc.report = received(1);
    env.timers.advance(TIMING.sample);
    await settle();
    blocked.connection.end('permissions');
    const attempts = event === 'sleep' ? TIMING.retry.slice(0, -1) : [];
    for (const delay of attempts) {
      waiting.connection.end('failed');
      env.timers.advance(delay);
    }
    waiting.connection.end('failed');
    assert.equal(waiting.connection, undefined);
    await settle();
    if (event === 'sleep') {
      env.timers.advance(TIMING.sleep + TIMING.sample + 1);
    } else {
      ({ online: window, change: network, visibilitychange: document })[event].dispatchEvent(new Event(event));
    }
    assert.ok(waiting.connection);
    peers[0].pc.report = received(2);
    env.timers.advance(TIMING.wakeProbe);
    await settle();
    assert.equal(live.connection.state, 'active');
    assert.equal(dead.connection.state, 'recovering');
    assert.equal(dead.connection, peers[1]);
    assert.equal(blocked.connection, undefined);
    assert.equal(blocked.status.state, 'blocked');
  });
});

test('hidden links stop local sampling and live samples expire after receive counters stop', async (t) => {
  const env = fakeEnvironment();
  const calls = [];
  env.deps.Peer = class extends FakePeer {
    async getStats() { calls.push(env.timers.now()); return received(1); }
  };
  const link = new WorkspaceLink({ device: pc('hidden'), deps: env.deps });
  t.after(() => link.stop());
  link.setHidden(true);
  link.start();
  await env.open(link.connection);
  env.timers.advance(TIMING.window);
  assert.deepEqual(calls, []);
  link.setHidden(false);
  await settle();
  assert.equal(link.status.rtt, 12);
  for (let delay = 0; delay < TIMING.stale; delay += TIMING.sample) {
    env.timers.advance(TIMING.sample);
    await settle();
  }
  assert.equal(calls.length, 5);
  assert.deepEqual(link.status, { state: 'ready', route: 'connected', stale: true });
  link.setHidden(true);
  env.timers.advance(TIMING.window);
  assert.equal(calls.length, 5);
});

test('input that stalls on a live path measures the speed again, then looks for another path', async (t) => {
  const { deps, timers, open } = fakeEnvironment();
  for (const desktop of [false, true]) {
    const link = new WorkspaceLink({ device: pc('stall'), deps });
    t.after(() => link.stop());
    link.setKept(true);
    const input = await open(link.connection);
    const peer = link.connection.pc;
    peer.set('connected');
    await settle();
    if (desktop) {
      link.openDesk({ view: {} });
      input.message({ t: Control.DESK_OPENED });
    }
    link.channel.watchTerminalInput({ running: true, inputQueued: 5, inputAcknowledged: 1 });
    const offers = peer.offers;
    for (let second = 1; second <= 10; second++) {
      // The path answers its checks all the while.
      peer.report = new Map([
        ['t', { type: 'transport', id: 't', selectedCandidatePairId: 'p', packetsReceived: second }],
        ['p', { type: 'candidate-pair', id: 'p', currentRoundTripTime: 0.02, responsesReceived: second }],
      ]);
      timers.advance(TIMING.sample);
      await settle();
    }
    assert.equal(link.status.state, 'ready', 'the working path carries on');
    assert.equal(input.sent.some((message) => message.t === Control.REPROBE), desktop, 'only a desktop has a speed to measure');
    assert.ok(peer.offers > offers, 'another path is looked for');
  }
});

test('terminal input resumes on the same peer and goes to the draft on readmission', async (t) => {
  const env = fakeEnvironment();
  const link = new WorkspaceLink({ device: pc('input'), deps: env.deps });
  link.start();
  t.after(() => link.stop());
  await env.open(link.connection);
  const draft = [];
  const terminal = new TerminalStream({ workspace: () => link.channel, connected: () => link.ready,
    wanted: () => true, target: 1, events: { prepare: () => ({ rows: 24, cols: 80 }),
      output: (_, done) => done(), inputLost: (text) => draft.push(text) } });
  link.on('transport', () => terminal.update());
  link.on('ended', () => terminal.update());
  link.on('workspace', ({ event }) => { if (event === 'access') terminal.update(); });
  terminal.update();
  const channel = link.connection.pc.channels[CHANNEL.TERMINAL];
  channel.open();
  channel.message({ t: 'opened', id: 1, number: 1 });
  const bytes = (text) => new TextEncoder().encode(text);
  const sent = (channel) => channel.sent.filter((data) => data instanceof Uint8Array).map((data) => new TextDecoder().decode(data));
  const connection = link.connection;
  connection.pc.set('disconnected');
  terminal.send(bytes('same peer'));
  assert.deepEqual(sent(channel), []);
  connection.pc.set('connected');
  assert.deepEqual(sent(channel), ['same peer']);
  channel.message({ t: 'ack', bytes: bytes('same peer').length });
  terminal.send(bytes('abc'));
  channel.message({ t: 'ack', bytes: 1 });
  connection.pc.set('disconnected');
  terminal.send(bytes('\u001b[Atyped'));
  connection.end('failed');
  assert.deepEqual(draft, ['bctyped']);
  env.timers.advance(TIMING.retry[0]);
  await env.open(link.connection);
  const replacement = link.connection.pc.channels[CHANNEL.TERMINAL];
  replacement.open();
  replacement.message({ t: 'opened', id: 1, number: 1 });
  assert.deepEqual(sent(replacement), []);
  terminal.close();
});

test('a link the restarted computer no longer names keeps how it ended in its status', async () => {
  const env = fakeEnvironment();
  const link = new WorkspaceLink({ device: pc('restarted'), deps: env.deps });
  link.start();
  await env.open(link.connection);
  env.signal(link.connection, { type: Signal.BYE, reason: 'ended' });
  const { state, reason, ended } = link.status;
  assert.deepEqual([state, reason, ended.established, ended.via], ['failed', 'ended', true, 'bye']);
});

test('a terminal revision that orders a missing row leaves the last list intact', async () => {
  const env = fakeEnvironment();
  const link = new WorkspaceLink({ device: pc('order'), deps: env.deps });
  link.start();
  const input = await env.open(link.connection);
  env.list(input, [row(1), row(2)]);
  const before = link.channel.snapshot;
  input.message({ t: Control.TERMINAL_LIST, epoch: 'run', rev: 2, more: true, terminals: [], removed: [1] });
  input.message({ t: Control.TERMINAL_LIST, epoch: 'run', rev: 2, more: false, terminals: [], order: [2, 3] });
  assert.equal(link.channel.snapshot, before);
  input.message({ t: Control.TERMINAL_LIST, epoch: 'run', rev: 3, more: false, terminals: [row(3)], order: [3, 1, 2] });
  assert.deepEqual(link.channel.rows.map(({ id }) => id), [3, 1, 2]);
  link.stop();
});

test('a missing desktop grant cannot strand a live peer or replay a forced takeover', async () => {
  const env = fakeEnvironment();
  const link = new WorkspaceLink({ device: pc('missing-grant'), deps: env.deps });
  link.start();
  const connection = link.connection;
  const input = await env.open(connection);
  const view = { w: 640, h: 400, maxW: 640, maxH: 400, fps: 30 };
  link.openDesk({ view, force: true });
  connection.pc.set('disconnected');
  connection.pc.set('connected');
  env.timers.advance(TIMING.deskReply);
  assert.deepEqual(input.sent.at(-1), { t: Control.DESK_OPEN, view });
  input.message({ t: Control.DESK_OPENED });
  assert.equal(link.deskState, 'open');
  const count = input.sent.length;
  env.timers.advance(TIMING.deadline);
  assert.equal(input.sent.length, count);
  assert.equal(link.connection, connection);
  link.stop();
});

test('reopening after a missing close reply requires a fresh grant', async () => {
  const env = fakeEnvironment();
  const link = new WorkspaceLink({ device: pc('missing-close'), deps: env.deps });
  link.start();
  const input = await env.open(link.connection);
  link.openDesk({});
  input.message({ t: Control.DESK_OPENED });
  link.closeDesk();
  link.openDesk({});
  assert.notEqual(link.deskState, 'open');
  env.timers.advance(TIMING.deskReply);
  assert.equal(input.sent.at(-1).t, Control.DESK_OPEN);
  input.message({ t: Control.DESK_CLOSED, reason: 'taken', by: 'Phone' });
  const count = input.sent.length;
  env.timers.advance(TIMING.deadline);
  assert.equal(input.sent.length, count);
  link.stop();
});

test('an unanswered retry releases the desktop and ignores a late grant without closing the workspace', async () => {
  const env = fakeEnvironment();
  const link = new WorkspaceLink({ device: pc('late-grant'), deps: env.deps });
  link.start();
  const input = await env.open(link.connection);
  const notices = [];
  link.on('desk', message => notices.push(message));
  link.openDesk({});
  env.timers.advance(TIMING.deskReply);
  env.timers.advance(TIMING.deskReply);
  assert.equal(input.sent.at(-1).t, Control.DESK_CLOSE);
  input.message({ t: Control.DESK_OPENED });
  assert.deepEqual(notices, [{ t: Control.DESK_REFUSED, why: 'failed' }]);
  assert.equal(link.deskState, 'closing');
  assert.ok(link.ready);
  link.stop();
});

test('one browser peer carries desktop, terminals and files and remains after a desk handoff', async () => {
  const env = fakeEnvironment();
  const device = pc('combined');
  const link = new WorkspaceLink({ device, deps: env.deps });
  const release = link.use();
  const connection = link.connection;
  const input = await env.open(connection);
  const terminal = link.channel.openTerminal();
  const fileManager = link.channel.openFileManager();
  const view = { w: 640, h: 400, maxW: 640, maxH: 400, fps: 30 };
  link.openDesk({ view, display: 'secondary' });
  assert.deepEqual(input.sent.at(-1), { t: Control.DESK_OPEN, view, display: 'secondary' });
  input.message({ t: Control.DESK_OPENED });
  assert.equal(link.deskState, 'open');
  link.closeDesk();
  assert.equal(input.sent.at(-1).t, Control.DESK_CLOSE);
  input.message({ t: Control.DESK_CLOSED, reason: 'held' });
  assert.equal(link.deskState, 'held');
  link.openDesk({ view });
  input.message({ t: Control.DESK_OPENED });
  input.message({ t: Control.DESK_CLOSED, reason: 'taken', by: 'Phone' });
  assert.equal(link.deskState, 'closed');
  assert.equal(link.connection, connection);
  assert.equal(connection.pc.channels[CHANNEL.TERMINAL], terminal);
  assert.equal(connection.pc.channels[CHANNEL.FILE_MANAGER], fileManager);
  assert.equal(env.sent.filter(({ type }) => type === Signal.OFFER).length, 1);
  release();
  env.timers.advance(119999);
  assert.equal(link.connection, connection);
  env.timers.advance(1);
  assert.equal(link.connection, undefined);
});

test('aggregate maps computer rows, retains saved panes, and replaces each list on return', async () => {
  const env = fakeEnvironment();
  const one = pc('one'), two = pc('two');
  let report;
  const source = new Computers({ deps: env.deps, observeDevices: (fn) => { report = fn; return () => { report = undefined; }; } });
  const kept = terminalId(one.id, 'run', 99);
  source.retain([kept, 'invalid']);
  assert.deepEqual(source.rows.map(({ id, away }) => [id, away]), [[kept, true]]);
  source.start();
  report([one, two]);
  const [a, b] = [one, two].map(({ id }) => source.entries.get(id).link);
  const input = await env.open(a.connection);
  const otherInput = await env.open(b.connection);
  input.message({ t: Control.TERMINAL_LIST, epoch: 'run', rev: 1, terminals: [row(1)], groups: groups.slice(0, 1), more: true });
  assert.equal(source.rows[0].id, kept);
  input.message({ t: Control.TERMINAL_LIST, epoch: 'run', rev: 1, terminals: [row(2, { group: 'project' })], groups: groups.slice(1), more: false });
  env.list(otherInput, [row(1)]);
  assert.deepEqual(source.rows.map(({ id, number, group }) => [id, number, group]), [
    [terminalId('one', 'run', 1), 1, groupId('one', 'home')],
    [terminalId('one', 'run', 2), 2, groupId('one', 'project')],
    [terminalId('two', 'run', 1), 1, groupId('two', 'home')],
  ]);
  assert.equal(new Set(source.groups.map(({ id }) => id)).size, 4);
  const op = { kind: 'assign', id: groupId('one', 'project'), terminal: terminalId('one', 'run', 1) };
  assert.equal(await source.control({ kind: 'group', operation: { ...op, terminal: terminalId('two', 'run', 1) } }), false);
  const control = source.control({ kind: 'group', operation: op });
  assert.deepEqual(input.sent.at(-1).op, { kind: 'assign', id: 'project', terminal: 1 });
  input.message({ t: Control.TERMINAL_GROUP_RESULT, seq: input.sent.at(-1).seq, ok: true });
  assert.equal(await control, true);
  assert.equal(source.rename(terminalId('one', 'run', 2), 'Build'), true);
  assert.deepEqual(input.sent.at(-1), { t: Control.TERMINAL_RENAME, id: 2, name: 'Build' });
  const end = source.end(terminalId('two', 'run', 1));
  assert.deepEqual(otherInput.sent.at(-1), { t: Control.END_TERMINAL, id: 1 });
  otherInput.message({ t: Control.END_TERMINAL_RESULT, id: 1, ok: true });
  assert.equal(await end, true);
  report([{ ...one, online: false, caps: undefined }, two]);
  assert.deepEqual(source.rows.map(({ away }) => away), [true, true, undefined]);
  assert.deepEqual(source.computers[0], { id: 'one', name: 'ONE', os: 'windows', status: { state: 'offline' }, terminals: 2 });
  a.connection.end('gone');
  report([{ ...one, caps: undefined }, two]);
  assert.equal(a.connection, undefined);
  report([one, two]);
  assert.ok(a.connection);
  const returned = await env.open(a.connection);
  assert.deepEqual(source.rows.map(({ away }) => away), [true, true, undefined]);
  const oldId = terminalId('one', 'run', 2);
  const sentBeforeList = returned.sent.length;
  assert.equal(source.rename(oldId, 'Stale'), false);
  assert.equal(await source.end(oldId), false);
  assert.equal(await source.control({ kind: 'group', operation: { ...op, terminal: oldId } }), false);
  assert.equal(returned.sent.length, sentBeforeList);
  returned.message({ t: Control.TERMINAL_LIST, epoch: 'restarted', rev: 1, terminals: [row(2)], groups, more: false });
  assert.equal(source.rename(oldId, 'Stale'), false);
  assert.deepEqual(source.rows.map(({ computer, number, away }) => [computer, number, away]), [['one', 2, undefined], ['two', 1, undefined]]);
  report([one]);
  assert.equal(source.rows.length, 1);
  assert.equal(b.connection, undefined);
  source.stop();
  assert.equal(a.connection, undefined);
  assert.equal(report, undefined);
});

test('terminal identities include the host epoch, group identities outlive it', () => {
  const snapshot = (epoch) => computerList('pc:with/slash', { epoch, terminals: [row(4, { group: '4' })], groups });
  const first = snapshot('epoch1'), second = snapshot('epoch2');
  assert.deepEqual(terminalIdentity(first.terminals[0].id), { computer: 'pc:with/slash', epoch: 'epoch1', wire: 4 });
  assert.deepEqual(terminalIdentity(first.terminals[0].group), { computer: 'pc:with/slash', group: '4' });
  assert.notEqual(first.terminals[0].id, second.terminals[0].id);
  assert.equal(first.groups[0].id, second.groups[0].id);
});

test('computer terminal rows keep program IDs independently of progress', () => {
  const { terminals } = computerList('pc', { epoch: 'run', groups, terminals: [
    row(1, { program: 'claude-code' }),
    row(2, { program: 'codex', status: { plugin: 'Codex', state: 'working' } }),
    row(3, { status: { plugin: 'Claude Code', state: 'waiting' } }),
  ] });
  assert.deepEqual(terminals.map(({ program }) => program), ['claude-code', 'codex', undefined]);
});

test('a shown terminal binds while occupied, takes on request, and reattaches when free or reconnected', async () => {
  const env = fakeEnvironment();
  const device = pc('stream');
  const source = new Computers({ deps: env.deps, observeDevices: (report) => { report([device]); return () => {}; } });
  source.start();
  const link = source.entries.get(device.id).link;
  const input = await env.open(link.connection);
  env.list(input, [row(5, { attached: true, name: 'Phone' })]);
  const messages = [];
  const id = source.rows[0].id;
  const size = () => ({ rows: 24, cols: 80 });
  const stream = source.open({ id, size });
  stream.on({ bound: (row) => messages.push(['bound', row.id]), attached: () => messages.push('attached'),
    taken: () => messages.push('taken'), ended: () => messages.push('ended'), failed: (why) => messages.push(why), output: (_, done) => done(),
  });
  const terminal = () => link.connection.pc.channels[CHANNEL.TERMINAL];
  await settle();
  assert.deepEqual(messages, [['bound', id]]);
  assert.equal(stream.holder, 'Phone');
  assert.equal(terminal(), undefined);
  stream.choose();
  terminal().open();
  await settle();
  assert.deepEqual(terminal().sent, [{ t: 'open', id: 5, rows: 24, cols: 80, replay_limit: 80 * 1024, take: true }]);
  terminal().message({ t: 'opened', id: 5, number: 5 });
  assert.equal(stream.running, true);
  assert.equal(stream.holder, undefined);
  terminal().message({ t: 'detached', reason: 'taken' });
  assert.equal(messages.at(-1), 'taken');
  env.list(input, [row(5, { attached: true })], 2);
  assert.equal(terminal().readyState, 'closed');
  env.list(input, [row(5)], 3);
  terminal().open();
  await settle();
  assert.deepEqual(terminal().sent, [{ t: 'open', id: 5, rows: 24, cols: 80, replay_limit: 80 * 1024 }]);
  terminal().message({ t: 'opened', id: 5, number: 5 });
  terminal().close();
  link.connection.end('failed');
  assert.equal(stream.running, false);
  env.timers.advance(1000);
  const returned = await env.open(link.connection);
  env.list(returned, [row(5, { attached: true })]);
  terminal().open();
  await settle();
  assert.deepEqual(terminal().sent, [{ t: 'open', id: 5, rows: 24, cols: 80, replay_limit: 80 * 1024 }]);
  terminal().message({ t: 'opened', id: 5, number: 5 });
  link.connection.end('failed');
  env.timers.advance(1000);
  const occupied = await env.open(link.connection);
  env.list(occupied, [row(5, { attached: true })]);
  const attempt = terminal();
  attempt.open();
  assert.deepEqual(attempt.sent, [{ t: 'open', id: 5, rows: 24, cols: 80, replay_limit: 80 * 1024 }]);
  attempt.message({ t: 'error', why: 'open' });
  assert.equal(stream.refused, 5);
  stream.update();
  env.list(occupied, [row(5, { attached: true })], 2);
  assert.equal(terminal(), attempt);
  assert.equal(stream.held, true);
  env.list(occupied, [row(5)], 3);
  assert.notEqual(terminal(), attempt);
  stream.close();
  assert.deepEqual(messages, [['bound', id], 'attached', 'taken', 'attached', 'io', 'attached']);
  source.stop();
});


test('retry after a lost create reply or interrupted replay never creates another shell', async () => {
  for (const known of [false, true]) {
    const env = fakeEnvironment();
    const source = new Computers({ deps: env.deps, observeDevices: (report) => { report([pc('one')]); return () => {}; } });
    source.start();
    const connection = source.link('one').connection;
    const input = await env.open(connection);
    env.list(input, [row(5)]);
    const stream = source.open({ computer: 'one', size: () => ({ rows: 24, cols: 80 }) });
    let choices = 0;
    stream.on({ choose: () => choices++, output: (_, done) => done() });
    await settle();
    const first = connection.pc.channels[CHANNEL.TERMINAL];
    first.open();
    await settle();
    assert.equal(first.sent[0].new, true);
    env.list(input, [row(5), row(6)], 2);
    if (known) first.message({ t: 'opened', id: 6, number: 6, replay: 10 });
    first.close();
    await settle();
    assert.equal(stream.failure, 'io');
    stream.retry();
    await settle();
    const next = connection.pc.channels[CHANNEL.TERMINAL];
    if (known) {
      assert.equal(choices, 0);
      next.open();
      await settle();
      assert.equal(next.sent[0].id, 6);
      assert.equal(next.sent[0].new, undefined);
    } else {
      assert.equal(choices, 1);
      assert.equal(next, first);
    }
    stream.close();
    source.stop();
  }
});

test('terminal lists publish progress without creating any terminal channel', async () => {
  const env = fakeEnvironment();
  const devices = [pc('one'), pc('two')];
  const source = new Computers({ deps: env.deps, observeDevices: (report) => { report(devices); return () => {}; } });
  source.start();
  const [first, second] = devices.map(({ id }) => source.link(id).connection);
  const [one, two] = await Promise.all([env.open(first), env.open(second)]);
  env.list(one, ['waiting', 'working', 'done'].map((state, i) => row(i + 1, { status: { plugin: 'codex', state } })));
  env.list(two, [row(1, { bell: true }), row(2, { last_output: 22 }),
    row(3, { status: { plugin: 'codex', state: 'done', reason: 'error', unread: true } })]);
  assert.deepEqual(source.rows.map((row) => terminalProgress(row, (key) => key).tone), ['warn', 'working', 'ok', 'accent', 'accent', 'danger']);
  for (const connection of [first, second]) assert.equal(connection.pc.channels.terminal, undefined);
  source.stop();
});

test('a hello older than this page ends the connection, and nothing before a hello says anything', () => {
  const ends = [];
  const channel = new WorkspaceChannel({ on() {}, channels: {}, end: (reason) => ends.push(reason) });
  assert.equal(channel.receive(JSON.stringify({ t: 'cp', x: 0.5, y: 0.5, v: true, s: 0 })), undefined);
  assert.deepEqual(ends, []);
  channel.receive(JSON.stringify({ t: Control.HELLO, version: MIN_VERSION - 1, caps: [] }));
  assert.deepEqual([ends, channel.caps], [['old'], undefined]);
});

test('gzip replay requires both workspace hellos', (t) => {
  const decoder = globalThis.DecompressionStream;
  for (const [browser, host] of [[true, false], [false, true], [true, true]]) {
    const peer = new FakePeer();
    const input = peer.createDataChannel(CHANNEL.INPUT);
    input.open();
    const connection = { on() {}, channels: { input }, pc: peer };
    const workspace = new WorkspaceChannel(connection);
    t.mock.method(globalThis, 'DecompressionStream', browser ? decoder : function () { throw new Error('no gzip decoder'); });
    workspace.hello();
    t.mock.restoreAll();
    const caps = [CAPS.WORKSPACE, ...(host ? [CAPS.REPLAY_GZIP] : [])];
    workspace.dispatch({ t: Control.HELLO, version: PROTOCOL_VERSION, caps });
    workspace.dispatch({ t: Control.WORKSPACE_ACCESS });
    assert.deepEqual(input.sent[0].caps, browser ? [CAPS.SHELLS, CAPS.REPLAY_GZIP] : [CAPS.SHELLS]);
    assert.equal(workspace.replayGzip, browser && host);
    if (browser && host) continue;

    const stream = new TerminalStream({ workspace: () => workspace, connected: () => true,
      wanted: () => true, target: 5, timers: fakeTimers(), events: {
        prepare: () => ({ rows: 24, cols: 80 }), output: () => assert.fail('unexpected replay output'),
      },
    });
    t.after(() => stream.close());
    stream.update();
    const terminal = peer.channels[CHANNEL.TERMINAL];
    terminal.open();
    assert.equal(terminal.sent[0].t, 'open');
    terminal.message({ t: 'opened', id: 5, number: 5, replay: 40, encoding: 'gzip' });
    assert.equal(stream.failure, 'protocol');
  }
});

test('listed and unlisted terminal views share replay, opening phases, retry, and readmission', async (t) => {
  for (const listed of [false, true]) await t.test(listed ? 'listed' : 'unlisted', async () => {
    const env = fakeEnvironment();
    const device = pc(listed ? 'listed' : 'unlisted');
    let workspace, connection;
    const terminals = [];
    async function admit() {
      connection = new Connection({ id: env.deps.randomId(), device, deps: env.deps });
      workspace = new WorkspaceChannel(connection);
      connection.on('channels', ({ input }) => input.addEventListener('message', ({ data }) => workspace.receive(data)));
      void connection.start();
      const input = await env.open(connection);
      env.list(input, [row(5)]);
      const create = connection.pc.createDataChannel.bind(connection.pc);
      connection.pc.createDataChannel = (label) => {
        const channel = create(label);
        if (label === CHANNEL.TERMINAL && terminals.push(channel) === 1) channel.close();
        return channel;
      };
    }
    await admit();
    const phases = [];
    let anchor;
    const stream = new TerminalStream({ workspace: () => workspace, connected: () => connection.state === 'active',
      wanted: () => true, listed, target: 5, timers: env.timers,
      events: {
        prepare: () => ({ rows: 24, cols: 80 }), output: (_, done) => done(),
        changed: () => phases.push(stream.openingPhase),
        attached: (value) => { anchor = value; },
      },
    });
    t.after(() => { stream.close(); connection.end('left'); });
    stream.update();
    assert.equal(stream.openingPhase, 'failed');
    assert.equal(terminals[0].readyState, 'closed');
    stream.retry();
    stream.update();
    const first = terminals.at(-1);
    assert.equal(stream.openingPhase, 'connecting');
    first.open();
    assert.equal(stream.openingPhase, 'opening');
    assert.deepEqual(first.sent[0], { t: 'open', id: 5, rows: 24, cols: 80, replay_limit: 80 * 1024 });
    env.timers.advance(15_000);
    assert.equal(first.readyState, 'closed');
    assert.equal(stream.openingPhase, 'retrying');
    const second = terminals.at(-1);
    second.open();
    env.timers.advance(15_000);
    assert.equal(stream.openingPhase, 'failed');
    assert.equal(terminals.length, 3);
    stream.retry();
    const third = terminals.at(-1);
    third.open();
    third.message({ t: 'opened', id: 5, number: 5, replay: 4, truncated: true, holder_rev: 4 });
    // A slow link: each piece comes in time, all of them together do not.
    for (let piece = 0; piece < 3; piece++) {
      env.timers.advance(14_999);
      assert.equal(stream.openingPhase, 'receiving');
      third.message(new Uint8Array([65]).buffer);
    }
    env.timers.advance(14_999);
    assert.equal(stream.openingPhase, 'receiving');
    third.message(new Uint8Array([65]).buffer);
    assert.equal(stream.openingPhase, 'drawing');
    stream.drawnFrame(stream.attachment);
    assert.equal(stream.openingPhase, undefined);
    assert.ok(phases.includes('preparing'));

    const input = connection.channels.input;
    input.readyState = 'closing';
    assert.equal(stream.seen(), false);
    input.readyState = 'open';
    assert.equal(stream.seen(), true);
    assert.deepEqual(input.sent.at(-1), { t: Control.TERMINAL_SEEN, id: 5 });

    stream.loadEarlier({ length: 89, viewportY: 4 });
    assert.deepEqual(third.sent.at(-1), { t: 'close' });
    third.message({ t: 'released' });
    const earlier = terminals.at(-1);
    earlier.open();
    assert.deepEqual(earlier.sent[0], { t: 'open', id: 5, rows: 24, cols: 80, take: true, holder_rev: 5 });
    earlier.message({ t: 'opened', id: 5, number: 5 });
    assert.equal(anchor, 85);
    stream.drawnFrame(stream.attachment);
    connection.end('failed');
    await admit();
    stream.update();
    const returned = terminals.at(-1);
    returned.open();
    assert.deepEqual(returned.sent[0], first.sent[0]);
    returned.message({ t: 'opened', id: 5, number: 5 });
    env.timers.advance(15_000);
    const redraw = terminals.at(-1);
    assert.notEqual(redraw, returned);
    redraw.open();
    redraw.message({ t: 'opened', id: 5, number: 5 });
    env.timers.advance(15_000);
    assert.equal(stream.openingPhase, 'failed');
    assert.equal(terminals.at(-1), redraw);
  });
});
