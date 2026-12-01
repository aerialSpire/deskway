import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyLayout, leaves, reduceLayout } from '../../host/src/ui/terminal-layout.js';
import { chord, defaults, preferences } from '../../host/src/ui/terminal-settings.js';

test('external shells append without focus and busy panes return after their tab closes', () => {
  let layout = reduceLayout(emptyLayout(), { type: 'open', id: 1 });
  layout = reduceLayout(layout, { type: 'open', tab: 1, focus: 1, id: 3, direction: 'right' });
  const busy = { id: 3, attached: true };
  const reconcile = (rows) => { layout = reduceLayout(layout, { type: 'reconcile', rows }); };
  reconcile([busy, { id: 1 }, { id: 2 }]);
  assert.deepEqual(layout.tabs.map(({ tree }) => leaves(tree)), [[1, 3], [2]]);
  assert.deepEqual([layout.selected, layout.tabs[0].focus], [1, 3]);
  layout = reduceLayout(layout, { type: 'dismiss', id: 1, busy: [3] });
  reconcile([{ id: 2 }, busy]);
  assert.deepEqual(layout.tabs.map(({ id }) => id), [2]);
  reconcile([{ id: 2 }, { id: 3, attached: false }]);
  assert.deepEqual(layout.tabs.map(({ id }) => id), [2, 3]);
  assert.equal(layout.selected, 2);
});

test('settings normalize recorded shortcuts and use the installed font fallback', () => {
  for (const [mac, edit, key] of [[false, 'Ctrl+Shift', { ctrlKey: true, shiftKey: true }], [true, 'Meta', { metaKey: true }]]) {
    const original = defaults(mac, ['A Mono']);
    assert.equal(chord({ ...key, code: 'KeyF' }), edit + '+KeyF');
    assert.equal(original.bindings.search, edit + '+KeyF');
    assert.equal(chord({ ...key, code: 'KeyF', isComposing: true }), '');
    assert.deepEqual(preferences({ family: 'Removed', bindings: { ...original.bindings, copy: original.bindings.search } }, mac, ['A Mono']), original);
  }
});
