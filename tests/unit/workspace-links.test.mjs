import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAPS, CHANNEL, Control, PROTOCOL_VERSION, REASONS, Signal } from '../../web/static/js/proto.js';
import { connections } from '../../web/static/js/session/connections.js';
import { WorkspaceLink } from '../../web/static/js/session/workspace-link.js';
import { endStates, workspaceState } from '../../web/static/js/session/workspace-state.js';
import { Computers } from '../../web/static/js/terminals/computers.js';
import { computerList, terminalId, terminalIdentity } from '../../web/static/js/terminals/terminal-ids.js';
import { FakePeer, fakeTimers, settle } from './connection-fakes.mjs';

const pc = (id, online = true) => ({ id, online, name: id.toUpperCase(), os: 'windows', caps: [CAPS.DESK, CAPS.WORKSPACE] });
const row = (id, fields) => ({ id, since: 1, attached: false, name: '', group: 'other', ...fields });
const groups = [{ id: 'other', name: 'Other', kind: 'other' }, { id: 'project', name: 'Project', kind: 'workspace' }];
let serial = 0;

function fakeEnvironment() {
  const timers = fakeTimers();
  const sent = [];
  const deps = { timers, Peer: FakePeer, randomId: () => `session-${++serial}`, pageHandle: () => `page-${++serial}`,
    socket: { send: (message) => sent.push(message), isOpen: () => true }, sign: async (offer) => ({ page: offer.page }),
  };
  const signal = (connection, message) => connections.onSignal({ session: connection.id, ...message });
  const open = async (connection, access = {}) => {
    signal(connection, { type: Signal.ICE, ice: [], epoch: 0 });
    signal(connection, { type: Signal.NONCE, nonce: 'nonce' });
    await settle();
    const input = connection.channels.input;
    input.open();
    input.message({ t: Control.HELLO, version: PROTOCOL_VERSION, caps: [CAPS.WORKSPACE, CAPS.SHELLS] });
    input.message({ t: Control.WORKSPACE_ACCESS, ...access });
    return input;
  };
  const list = (input, terminals, rev = 1, epoch = 'run') => input.message({ t: Control.TERMINAL_LIST, epoch, rev, terminals, groups, more: false });
  return { deps, timers, sent, signal, open, list };
}

test('workspace state maps every wire and page end reason', () => {
  const page = ['unreachable', 'old', 'nokey', 'forged'];
  assert.deepEqual(Object.keys(endStates).sort(), [...REASONS, ...page].sort());
  for (const end of [...REASONS, ...page]) {
    const state = ['failed', 'gone'].includes(end) ? 'reconnecting' : end === 'offline' ? 'offline' : 'unavailable';
    assert.deepEqual(workspaceState({ online: true, end }), { state, reason: end }, end);
  }
  for (const [input, want] of [
    [{ connection: 'connecting' }, { state: 'connecting' }],
    [{ connection: 'connecting', retrying: true }, { state: 'reconnecting' }],
    [{ connection: 'recovering' }, { state: 'reconnecting' }],
    [{ connection: 'active' }, { state: 'connecting' }],
    [{ connection: 'active', access: {} }, { state: 'ready' }],
    [{ connection: 'active', access: { reason: 'locked', account: 'Alice' } }, { state: 'locked', account: 'Alice' }],
    [{ connection: 'active', access: { reason: 'locked' } }, { state: 'unavailable', reason: 'locked' }],
    [{ connection: 'active', access: { reason: 'no_user_session' } }, { state: 'unavailable', reason: 'no_user_session' }],
    [{ connection: 'active', access: { reason: 'view_only' } }, { state: 'unavailable', reason: 'view_only' }],
    [{ online: false, connection: 'recovering' }, { state: 'offline' }],
  ]) assert.deepEqual(workspaceState({ online: true, ...input }), want);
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
  assert.equal(link.state.state, 'offline');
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
  assert.deepEqual(link.state, { state: 'unavailable', reason: 'remote_off' });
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
  assert.deepEqual(link.state, { state: 'locked', account: 'Alice' });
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

test('file relays open independent data links without readmission', async () => {
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.document = { getElementById: () => null, addEventListener() {} };
  const { openDestination } = await import('../../web/static/js/session/file-relay.js');
  const env = fakeEnvironment();
  const device = pc('destination');
  const ready = [];
  const ended = [];
  const open = () => openDestination({ device, deps: env.deps, transfersReady: (result) => ready.push(result),
    ended: (reason) => ended.push(reason) });
  const first = open(), second = open();
  assert.notEqual(first.page, second.page);
  const input = await env.open(first.connection);
  assert.equal(input.label, 'control');
  assert.equal(env.sent.find(({ type }) => type === Signal.OFFER).mode, undefined);
  const peer = first.connection.pc;
  peer.channels[CHANNEL.FILE_MANAGER].open();
  peer.channels[CHANNEL.FILE_TRANSFER].open();
  assert.equal(ready.length, 1);
  first.connection.end('failed');
  assert.equal(first.connection, undefined);
  assert.deepEqual(ended, ['failed']);
  await env.open(second.connection, { reason: 'locked', account: 'Alice' });
  assert.deepEqual(ended, ['failed', 'locked']);
  env.timers.advance(30000);
  assert.equal(first.connection, undefined);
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
    [terminalId('one', 'run', 1), 1, terminalId('one', 'run', 'other')],
    [terminalId('one', 'run', 2), 2, terminalId('one', 'run', 'project')],
    [terminalId('two', 'run', 1), 1, terminalId('two', 'run', 'other')],
  ]);
  assert.equal(new Set(source.groups.map(({ id }) => id)).size, 4);
  const op = { kind: 'assign', id: terminalId('one', 'run', 'project'), terminal: terminalId('one', 'run', 1) };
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
  assert.deepEqual(source.computers[0], { id: 'one', name: 'ONE', kind: 'windows', state: { state: 'offline' }, terminals: 2 });
  a.connection.end('gone');
  report([{ ...one, caps: undefined }, two]);
  const connection = a.connection;
  report([one, two]);
  assert.equal(a.connection, connection);
  const returned = await env.open(a.connection);
  assert.deepEqual(source.rows.map(({ away }) => away), [true, true, undefined]);
  env.list(returned, [row(2)]);
  assert.deepEqual(source.rows.map(({ computer, number, away }) => [computer, number, away]), [['one', 2, undefined], ['two', 1, undefined]]);
  report([one]);
  assert.equal(source.rows.length, 1);
  assert.equal(b.connection, undefined);
  source.stop();
  assert.equal(a.connection, undefined);
  assert.equal(report, undefined);
});

test('list identities include the host epoch and keep terminal and group ids distinct', () => {
  const snapshot = (epoch) => computerList('pc:with/slash', { epoch, terminals: [row(4, { group: '4' })], groups });
  const first = snapshot('epoch1'), second = snapshot('epoch2');
  assert.deepEqual(terminalIdentity(first.terminals[0].id), { computer: 'pc:with/slash', epoch: 'epoch1', id: 4 });
  assert.deepEqual(terminalIdentity(first.terminals[0].group), { computer: 'pc:with/slash', epoch: 'epoch1', id: '4' });
  assert.notEqual(first.terminals[0].id, second.terminals[0].id);
  assert.notEqual(first.groups[0].id, second.groups[0].id);
});

test('a shown terminal binds while occupied, takes on request, and reattaches when free or reconnected', async () => {
  const env = fakeEnvironment();
  const device = pc('stream');
  const source = new Computers({ deps: env.deps, observeDevices: (report) => { report([device]); return () => {}; } });
  source.start();
  const link = source.entries.get(device.id).link;
  const input = await env.open(link.connection);
  env.list(input, [row(5, { attached: true, holder_rev: 7 })]);
  const messages = [];
  const id = source.rows[0].id;
  const size = () => ({ rows: 24, cols: 80 });
  const stream = source.open({ id, size });
  stream.on({ bound: (row) => messages.push(['bound', row.id]), attached: () => messages.push('attached'),
    taken: () => messages.push('taken'), ended: () => messages.push('ended'), failed: (why) => messages.push(why), output: (_, done) => done(),
  });
  const terminal = () => link.connection.pc.channels[CHANNEL.TERMINAL];
  await settle();
  assert.deepEqual(messages, [['bound', id], 'taken']);
  stream.take(6);
  assert.deepEqual(terminal().sent, []);
  stream.take(7);
  terminal().open();
  await settle();
  assert.deepEqual(terminal().sent, [{ t: 'open', id: 5, rows: 24, cols: 80, take: true, holder_rev: 7 }]);
  terminal().message({ t: 'opened', id: 5 });
  assert.equal(stream.running, true);
  terminal().message({ t: 'detached', reason: 'taken' });
  assert.equal(messages.at(-1), 'taken');
  env.list(input, [row(5, { attached: true, holder_rev: 9 })], 2);
  assert.equal(terminal().readyState, 'closed');
  env.list(input, [row(5)], 3);
  terminal().open();
  await settle();
  assert.deepEqual(terminal().sent, [{ t: 'open', id: 5, rows: 24, cols: 80 }]);
  terminal().message({ t: 'opened', id: 5 });
  link.connection.end('failed');
  assert.equal(stream.running, false);
  env.timers.advance(1000);
  const returned = await env.open(link.connection);
  env.list(returned, [row(5)]);
  terminal().open();
  await settle();
  assert.deepEqual(terminal().sent, [{ t: 'open', id: 5, rows: 24, cols: 80 }]);
  terminal().message({ t: 'opened', id: 5 });
  stream.close();
  assert.deepEqual(terminal().sent.at(-1), { t: 'close' });
  assert.deepEqual(messages, [['bound', id], 'taken', 'attached', 'taken', 'attached', 'attached']);
  source.stop();
});
