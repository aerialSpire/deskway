import assert from 'node:assert/strict';
import { test } from 'node:test';

const dialogs = { childElementCount: 0, replaceChildren() { this.childElementCount = 0; } };
globalThis.document = { getElementById: (id) => id === 'dialog-root' ? dialogs : null, querySelector: () => null, addEventListener() {} };
globalThis.matchMedia = () => ({ matches: false });
globalThis.window = { scrollTo() {} };
const { backTo, currentSession, endCurrentSession, navigate, registerPage, render, restorePage,
  setCurrentSession, setView, state } = await import('../../web/static/js/state.js');

const ours = { device: true, name: 'This browser', connecting: false };

test('page history replaces the initial entry, pushes navigation and restores pages on traversal', () => {
  state.me = { user: 'alice' };
  const entries = [null];
  let index = 0;
  const go = (offset) => {
    index += offset;
    restorePage({ state: entries[index] });
  };
  globalThis.history = {
    get state() { return entries[index]; },
    replaceState(entry) { entries[index] = entry; },
    pushState(entry) { entries.splice(++index, entries.length, entry); },
    back: () => go(-1),
  };
  const draws = [];
  for (const view of ['list', 'detail', 'devices', 'preferences']) {
    registerPage(view, () => draws.push([view, state.deviceId]));
  }
  let aiClientLeaves = 0;
  registerPage('aiclient', () => draws.push(['aiclient', state.deviceId]), () => aiClientLeaves++);
  const shown = () => draws.at(-1);
  const page = (view, id = null) => ({ deskway: 'page', view, id, user: 'alice' });

  for (const view of ['setup', 'waiting', 'unreachable', 'login']) setView(view);
  assert.deepEqual(entries, [null]);
  setView('list');
  assert.deepEqual(entries, [page('list')]);
  navigate('detail', 'one');
  assert.deepEqual(history.state, { ...page('detail', 'one'), back: true });
  navigate('detail', 'one');
  render();
  assert.equal(entries.length, 2);
  navigate('aiclient');
  navigate('detail', 'two');
  assert.equal(aiClientLeaves, 1);
  assert.deepEqual(shown(), ['detail', 'two']);
  backTo('list');
  assert.deepEqual(shown(), ['aiclient', null]);
  dialogs.childElementCount = 1;
  restorePage({ state: { ...page('devices'), user: 'bob' } });
  restorePage({ state: { ...page('devices'), user: undefined } });
  restorePage({ state: history.state });
  assert.deepEqual(shown(), ['aiclient', null]);
  assert.equal(dialogs.childElementCount, 1);
  go(-1);
  assert.deepEqual(shown(), ['detail', 'one']);
  assert.equal(dialogs.childElementCount, 0);
  assert.equal(aiClientLeaves, 2);
  go(1);
  assert.deepEqual(shown(), ['aiclient', null]);
  assert.equal(entries.length, 4);

  go(-2);
  navigate('preferences');
  assert.deepEqual(entries, [page('list'), { ...page('preferences'), back: true }]);
  setView('login');
  go(-1);
  assert.equal(state.view, 'login');
  assert.equal(entries.length, 2);
});

test('the title back fallback and session transitions add no page entries', () => {
  state.me = { user: 'alice' };
  const writes = [];
  globalThis.history = {
    state: null,
    replaceState(entry) { this.state = entry; writes.push(entry); },
    pushState() { assert.fail('a page was pushed'); },
    back() { assert.fail('went back to an entry outside the app'); },
  };
  registerPage('detail', () => {});
  registerPage('list', () => {});
  setView('launch', 'own');
  setView('session', 'own');
  assert.deepEqual(writes, [{ deskway: 'page', view: 'detail', id: 'own', user: 'alice' }]);
  const session = { id: 'remote' };
  setCurrentSession(session);
  const detail = history.state;
  restorePage({ state: detail });
  assert.equal(state.view, 'session');
  endCurrentSession(session);
  const ended = { deskway: 'session', id: 'remote', deviceId: 'own', user: 'alice', back: true };
  history.state = ended;
  setView('detail', 'own');
  assert.equal(writes.length, 1);
  history.state = detail;
  backTo('list');
  assert.equal(state.view, 'list');
  const list = { deskway: 'page', view: 'list', id: null, user: 'alice' };
  assert.deepEqual(writes.at(-1), list);

  history.state = ended;
  restorePage({ state: ended });
  assert.equal(state.view, 'detail');
  assert.equal(state.deviceId, 'own');
  assert.deepEqual(history.state, { ...detail, back: true });

  setView('login');
  history.state = { deskway: 'session', id: 'before-reload' };
  setView('list');
  assert.deepEqual(history.state, list);
});

test('ending a session preserves the computer status reported by the server', () => {
  const d = { id: 'computer', controller: ours };
  state.devices = [d];
  const s = { device: { id: d.id }, closed: true };
  setCurrentSession(s);
  assert.equal(endCurrentSession(s), true);
  assert.equal(currentSession(), null);
  assert.equal(d.controller, ours);
});

test('a late end leaves the new session and its controller report in place', () => {
  const d = { id: 'computer', controller: ours };
  state.devices = [d];
  const next = { device: d };
  setCurrentSession(next);
  assert.equal(endCurrentSession({ device: d }), false);
  assert.equal(currentSession(), next);
  assert.equal(d.controller, ours);
});
