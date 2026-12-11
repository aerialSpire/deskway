import assert from 'node:assert/strict';
import { test } from 'node:test';

const app = {};
const dialogs = {};
const cover = { replaceChildren() {} };
const body = { append: (el) => { el.parentElement = body; } };
const attributes = new Set(['data-own-launch']);
const root = {
  dataset: { ownLaunch: '0' },
  hasAttribute: (name) => attributes.has(name),
  setAttribute: (name) => attributes.add(name),
  removeAttribute: (name) => attributes.delete(name),
};
globalThis.document = Object.assign(new EventTarget(), {
  body, documentElement: root,
  getElementById: (id) => ({ app, 'dialog-root': dialogs, 'own-launch': cover })[id],
});
globalThis.matchMedia = (query) => ({ matches: query.includes('prefers-reduced-motion') });
const { finishOwnLaunch, launchTiming, startOwnLaunch } = await import('../../web/static/js/own-launch.js');
const { Connection } = await import('../../web/static/js/session/connection.js');
const { Session } = await import('../../web/static/js/views/session/session.js');

test('launch timing respects the grace period, visible minimum and reduced motion', () => {
  for (const [now, shown, reduced, showIn, revealIn, fade] of [
    [100, undefined, false, 300, 0, 180],
    [399, undefined, false, 1, 0, 180],
    [400, undefined, false, 0, 0, 180],
    [100, undefined, true, 300, 0, 0],
    [400, 400, true, 0, 500, 0],
  ]) assert.deepEqual(launchTiming(now, 100, shown, reduced), { showIn, revealIn, fade });
});

test('the minimum is 500 ms from when the launch screen actually appeared', () => {
  assert.equal(launchTiming(650, 100, 600).revealIn, 450);
  assert.equal(launchTiming(1099, 100, 600).revealIn, 1);
  assert.equal(launchTiming(1100, 100, 600).revealIn, 0);
  assert.equal(launchTiming(1500, 100, 600).revealIn, 0);
});

test('an open control channel reveals the own window after 30 s without a first frame', (test) => {
  test.mock.timers.enable({ apis: ['setTimeout'] });
  startOwnLaunch(Promise.resolve());
  const session = Object.assign(Object.create(Session.prototype), {
    onFirstContent: finishOwnLaunch,
    inputChannel: { readyState: 'connecting' },
    waiting: 'session.connecting',
    content: { waiting: 'session.waitingPicture', active() {} },
    toolbar: { route() {} },
    connectionStats: { start() {} },
    details: { updateMethods() {} },
    setWaiting(text) { this.waiting = text; },
    updateRemoteControls() {},
    link: { channel: { hello() {} } },
  });
  const connection = session.link.connection = new Connection({
    id: 'own-window', device: { id: 'computer' }, deps: { timers: { clear() {} }, socket: {} },
  });
  connection.on('state', (status) => session.onState(status));

  test.mock.timers.tick(5_000);
  session.inputChannel.readyState = 'open';
  connection.onChannelOpen();
  test.mock.timers.tick(29_999);
  assert.equal(app.inert, true);
  test.mock.timers.tick(1);
  assert.equal(app.inert, false);
  assert.equal(root.hasAttribute('data-own-launch'), false);
  assert.equal(session.connected, true);
  assert.equal(session.waiting, 'session.waitingPicture');
});
