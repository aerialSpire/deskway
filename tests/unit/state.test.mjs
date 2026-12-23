import assert from 'node:assert/strict';
import { test } from 'node:test';

const dialogs = { childElementCount: 0, replaceChildren() { this.childElementCount = 0; } };
globalThis.document = { scrollingElement: { scrollTop: 0 }, getElementById: (id) => id === 'dialog-root' ? dialogs : null, querySelector: () => null, addEventListener() {} };
globalThis.matchMedia = () => ({ matches: false });
globalThis.window = { scrollTo() {} };
const { backTo, navigate, registerPage, render, restorePage, setView, state } = await import('../../web/static/js/frames/app/state.js');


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
  for (const view of ['list', 'detail', 'devices', 'account']) {
    registerPage(view, () => draws.push([view, state.deviceId]));
  }
  let aiClientLeaves = 0;
  registerPage('aiclient', () => draws.push(['aiclient', state.deviceId]), () => aiClientLeaves++);
  const shown = () => draws.at(-1);
  const page = (view, id = null) => ({ deskway: 'page', view, id, user: 'alice' });
  // Each page's place in the history has a name of its own.
  const unnamed = ({ key, ...entry }) => entry;

  for (const view of ['setup', 'waiting', 'unreachable', 'login']) setView(view);
  assert.deepEqual(entries, [null]);
  setView('list');
  assert.deepEqual(entries.map(unnamed), [page('list')]);
  navigate('detail', 'one');
  assert.deepEqual(unnamed(history.state), { ...page('detail', 'one'), back: true });
  assert.equal(new Set(entries.map(({ key }) => key)).size, 2);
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
  navigate('account');
  assert.deepEqual(entries.map(unnamed), [page('list'), { ...page('account'), back: true }]);
  setView('login');
  go(-1);
  assert.equal(state.view, 'login');
  assert.equal(entries.length, 2);
});

