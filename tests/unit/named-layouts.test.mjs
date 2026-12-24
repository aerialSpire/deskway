// Named layouts (web/static/js/models/named-layouts.js): saved, replaced, renamed, removed and applied over the saved
// workspace, and only well-formed entries read back.
//
//   node --test tests/unit/named-layouts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appliedTo, namedLayouts, renamed, withLayout, without } from '../../web/static/js/models/named-layouts.js';

const tabs = (...ids) => ({ tabs: ids.map((tree, i) => ({ id: 'tab' + i, tree })) });
const workspace = { version: 1, prefs: { fontSize: 14 }, epoch: 'e', lastShown: { a: 1 }, layout: tabs('a', 'view:d'), views: { 'view:d': { tool: 'desktop', computer: 'pc' } } };

test('only well-formed layouts are read back, each name once', () => {
  const good = { name: 'Work', layout: tabs('a') };
  assert.deepEqual(namedLayouts([good, { ...good, layout: tabs('b') }, { name: ' ', layout: tabs() }, { name: 'No tabs', layout: {} },
    { name: 'Bad views', layout: tabs(), views: 3 }, null, 'text']), [{ ...good, views: {} }]);
  for (const value of [null, undefined, {}, 'x']) assert.deepEqual(namedLayouts(value), []);
});

test('saving, renaming and removing keep the order and the names unique', () => {
  let list = withLayout([], 'Work', workspace);
  assert.deepEqual(list, [{ name: 'Work', layout: workspace.layout, views: workspace.views }], 'only the tabs and their views');
  list = withLayout(list, 'Review', { layout: tabs('b') });
  list = withLayout(list, 'Work', { layout: tabs('c') });
  assert.deepEqual(list.map(({ name, layout }) => [name, layout.tabs[0].tree]), [['Work', 'c'], ['Review', 'b']], 'a used name is replaced in place');
  assert.deepEqual(withLayout([], 'Empty', undefined).at(-1), { name: 'Empty', layout: { tabs: [] }, views: {} });
  assert.equal(renamed(list, 'Work', 'Review'), null, 'a name taken by another layout');
  assert.deepEqual(renamed(list, 'Work', 'Work').map(({ name }) => name), ['Work', 'Review']);
  assert.deepEqual(renamed(list, 'Review', 'Calls').map(({ name }) => name), ['Work', 'Calls']);
  assert.deepEqual(without(list, 'Work').map(({ name }) => name), ['Review']);
});

test('applying a layout keeps the workspace\'s own preferences and reading', () => {
  const named = { name: 'Review', layout: tabs('b'), views: {} };
  assert.deepEqual(appliedTo(workspace, named), { ...workspace, layout: named.layout, views: {} });
});
