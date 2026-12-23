// Asking a device beside its screen (web/static/js/session/inspect.js): one channel, answers in parts matched by their
// request, and every way it can stop answering.
//
//   node --test tests/unit/inspect.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INSPECT_QUEUE, INSPECT_SILENCE, Inspector } from '../../web/static/js/session/inspect.js';
import { FakePeer, fakeTimers } from './connection-fakes.mjs';

function setup({ connected = true } = {}) {
  const timers = fakeTimers(), channels = [], peer = new FakePeer();
  const inspector = new Inspector({ timers, open() {
    if (!connected) return undefined;
    channels.push(peer.createDataChannel('inspect'));
    return channels.at(-1);
  } });
  const answer = (r, value, channel = channels.at(-1)) => channel.message({ t: 'answer', r, part: JSON.stringify(value), more: false });
  return { inspector, timers, channels, answer };
}
const code = (expected) => (error) => error.code === expected;

test('questions wait for the channel to open and are answered by their number, whatever the order', async () => {
  const { inspector, channels, answer } = setup();
  const apps = inspector.ask({ op: 'app_list' }), log = inspector.ask({ op: 'logs', lines: 5 });
  assert.equal(channels.length, 1);
  assert.deepEqual(channels[0].sent, []);
  channels[0].open();
  assert.deepEqual(channels[0].sent, [{ t: 'ask', r: 1, op: { op: 'app_list' } }, { t: 'ask', r: 2, op: { op: 'logs', lines: 5 } }]);
  answer(2, { result: { lines: [] } });
  answer(9, { result: 'nobody asked' });
  answer(1, { result: [] });
  assert.deepEqual([await apps, await log], [[], { lines: [] }]);
  const open = inspector.ask({ op: 'windows' });
  assert.equal(channels[0].sent.at(-1).r, 3, 'an open channel takes it at once');
  answer(3, { result: null });
  assert.equal(await open, null);
});

test('the parts of an answer are one text', async () => {
  const { inspector, channels } = setup();
  const asked = inspector.ask({ op: 'ui_tree', window: 1 });
  channels[0].open();
  const text = JSON.stringify({ result: { name: 'Größe “1”' } });
  for (const [part, more] of [[text.slice(0, 9), true], [text.slice(9, 20), true], [text.slice(20), false]]) channels[0].message({ t: 'answer', r: 1, part, more });
  assert.deepEqual(await asked, { name: 'Größe “1”' });
});

test('an answer that is an error rejects its own question only', async () => {
  const { inspector, channels, answer } = setup();
  const act = inspector.ask({ op: 'app_quit', name: 'a' }), list = inspector.ask({ op: 'app_list' });
  channels[0].open();
  answer(1, { error: { code: 'denied', message: 'no seat', next: '' } });
  await assert.rejects(act, (error) => error.code === 'denied' && error.message === 'no seat');
  answer(2, { result: [] });
  assert.deepEqual(await list, []);
});

test('what stops the channel rejects everything asked, and the next question opens another', async () => {
  for (const [name, stop] of Object.entries({
    closed: ({ channels }) => channels[0].close(),
    'connection ended': ({ inspector }) => inspector.reset(),
    'not an answer': ({ channels }) => channels[0].message({ t: 'answer', r: 'x' }),
    'not JSON': ({ channels }) => channels[0].message({ t: 'answer', r: 1, part: '{', more: false }),
    silence: ({ timers }) => timers.advance(INSPECT_SILENCE),
  })) {
    const env = setup();
    const asked = [env.inspector.ask({ op: 'app_list' }), env.inspector.ask({ op: 'windows' })];
    env.channels[0].open();
    stop(env);
    for (const one of asked) await assert.rejects(one, code('unavailable'), name);
    assert.equal(env.channels[0].readyState, 'closed', name);
    const next = env.inspector.ask({ op: 'app_list' });
    assert.equal(env.channels.length, 2, name);
    env.channels[1].open();
    // A late word of the old channel is nobody's.
    env.answer(3, { result: 'late' }, env.channels[0]);
    env.answer(3, { result: 'now' });
    assert.equal(await next, 'now', name);
  }
});

test('any part is a sign of life, and silence counts only while something is asked', async () => {
  const { inspector, channels, timers, answer } = setup();
  const asked = inspector.ask({ op: 'app_list' });
  channels[0].open();
  timers.advance(INSPECT_SILENCE - 1);
  channels[0].message({ t: 'answer', r: 1, part: '{"result":', more: true });
  timers.advance(INSPECT_SILENCE - 1);
  channels[0].message({ t: 'answer', r: 1, part: '1}', more: false });
  assert.equal(await asked, 1);
  timers.advance(10 * INSPECT_SILENCE);
  assert.equal(channels[0].readyState, 'open');
  const next = inspector.ask({ op: 'app_list' });
  answer(2, { result: 2 });
  assert.equal(await next, 2);
});

test('nothing is asked without a connection or past what the host keeps waiting', async () => {
  await assert.rejects(setup({ connected: false }).inspector.ask({ op: 'app_list' }), code('unavailable'));
  const { inspector, channels } = setup();
  const asked = Array.from({ length: INSPECT_QUEUE }, () => inspector.ask({ op: 'windows' }));
  await assert.rejects(inspector.ask({ op: 'windows' }), code('busy'));
  channels[0].close();
  for (const one of asked) await assert.rejects(one, code('unavailable'));
});
