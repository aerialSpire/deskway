import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyLayout, leaves, paneDivider, paneInDirection, reduceLayout } from '../../host/src/ui/terminal-layout.js';
import { chord, defaults, preferences, shellSelection, shortcutFor } from '../../host/src/ui/terminal-settings.js';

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

const split = (direction, first, second, ratio = .5) => ({ direction, ratio, first, second });
const tab = (id, tree = id, focus = id) => ({ id, tree, focus });

test('moving a pane to each side collapses its old split and halves its target', () => {
  const layout = { ...emptyLayout(), selected: 1, tabs: [tab(1, split('right', 1, split('down', 2, 3, .7), .4))] };
  for (const [side, tree] of [
    ['left', split('right', 1, 3)],
    ['right', split('right', 3, 1)],
    ['up', split('down', 1, 3)],
    ['down', split('down', 3, 1)],
  ]) {
    const moved = reduceLayout(layout, { type: 'move-pane', id: 1, target: 3, side });
    assert.deepEqual(moved.tabs, [tab(1, split('down', 2, tree, .7))], side);
    assert.equal(moved.selected, 1);
  }
  assert.deepEqual(layout.tabs, [tab(1, split('right', 1, split('down', 2, 3, .7), .4))]);
});

test('swapping leaves keeps the splits and ratios, and is limited to a single tab', () => {
  const layout = { ...emptyLayout(), selected: 1, tabs: [tab(1, split('right', 1, split('down', 2, 3, .7), .4)), tab(4)] };
  const moved = reduceLayout(layout, { type: 'swap-panes', id: 3, target: 1 });
  assert.deepEqual(moved.tabs[0], tab(1, split('right', 3, split('down', 2, 1, .7), .4), 3));
  assert.equal(moved.tabs[1], layout.tabs[1]);
  assert.equal(reduceLayout(layout, { type: 'swap-panes', id: 3, target: 4 }), layout);
});

test('merging uses the destination focus by default, and removes a vacated tab', () => {
  const layout = { ...emptyLayout(), selected: 1, tabs: [tab(1, split('right', 1, 2), 2), tab(3, split('down', 3, 4), 4)] };
  const menuMove = reduceLayout(layout, { type: 'move-to-tab', id: 2, tab: 3 });
  assert.deepEqual(menuMove, { ...layout, selected: 3, tabs: [tab(1), tab(3, split('down', 3, split('right', 4, 2)), 2)] });
  const edgeMove = reduceLayout(menuMove, { type: 'move-to-tab', id: 1, tab: 3, target: 3, side: 'up' });
  assert.deepEqual(edgeMove, { ...layout, selected: 3, tabs: [tab(3, split('down', split('down', 1, 3), split('right', 4, 2)), 1)] });
  assert.equal(reduceLayout(layout, { type: 'move-to-tab', id: 1, tab: 3, target: 2 }), layout);
  assert.equal(reduceLayout(layout, { type: 'move-to-tab', id: 1, tab: 999 }), layout);
});

test('moving to a new tab keeps tab IDs unique even when the original tab keeps the pane ID', () => {
  const layout = { ...emptyLayout(), selected: 1, tabs: [tab(1, split('right', 1, 2)), tab(3)] };
  const moved = reduceLayout(layout, { type: 'move-to-new-tab', id: 1 });
  assert.equal(new Set(moved.tabs.map(({ id }) => id)).size, 3);
  assert.deepEqual(moved.tabs.map(({ tree, focus }) => [tree, focus]), [[2, 2], [3, 3], [1, 1]]);
  assert.equal(moved.selected, moved.tabs[2].id);
  const restored = reduceLayout(moved, { type: 'reconcile', rows: [1, 2, 3].map((id) => ({ id })) });
  assert.deepEqual(restored, moved);
  const reordered = reduceLayout(restored, { type: 'move-to-new-tab', id: 2 });
  assert.deepEqual(reordered.tabs.map(({ tree }) => tree), [3, 1, 2]);
  assert.equal(reordered.selected, reordered.tabs.at(-1).id);
});

test('settings normalize recorded shortcuts and fall back to the shipped font', () => {
  for (const [mac, edit, key] of [[false, 'Ctrl+Shift', { ctrlKey: true, shiftKey: true }], [true, 'Meta', { metaKey: true }]]) {
    const original = defaults(mac);
    assert.equal(original.family, null);
    assert.equal(original.size, 12);
    assert.equal(preferences({ family: 'A Mono' }, mac, ['A Mono']).family, 'A Mono');
    assert.equal(preferences({ size: 19 }, mac, ['A Mono']).size, 19);
    assert.equal(chord({ ...key, code: 'KeyF' }), edit + '+KeyF');
    assert.equal(original.bindings.search, edit + '+KeyF');
    assert.equal(chord({ ...key, code: 'KeyF', isComposing: true }), '');
    const old = { family: 'Removed', bindings: { right: 'Alt+Shift+KeyD', search: original.bindings.new_tab } };
    const restored = preferences(old, mac, ['A Mono']);
    assert.equal(restored.family, null);
    assert.equal(restored.bindings.right, old.bindings.right);
    assert.equal(restored.bindings.search, old.bindings.search);
    assert.equal(restored.bindings.new_tab, null);
    assert.equal(restored.bindings.next_tab, original.bindings.next_tab);
    assert.equal(preferences({ bindings: restored.bindings }, mac, []).bindings.new_tab, null);
  }
});

test('saved physical shortcuts take priority over the alternative font size keys', () => {
  for (const mac of [false, true]) {
    const modifiers = mac ? { metaKey: true } : { ctrlKey: true };
    const plus = { ...modifiers, code: 'Equal', key: '+', shiftKey: true };
    const keypadPlus = { ...modifiers, code: 'NumpadAdd', key: '+' };
    const keypadMinus = { ...modifiers, code: 'NumpadSubtract', key: '-' };
    const { bindings } = defaults(mac);
    assert.equal(shortcutFor(plus, bindings), 'larger');
    assert.equal(shortcutFor(keypadPlus, bindings), 'larger');
    assert.equal(shortcutFor(keypadMinus, bindings), 'smaller');
    const saved = { bindings: { copy: chord(plus), paste: chord(keypadPlus), search: chord(keypadMinus) } };
    const restored = preferences(saved, mac, []).bindings;
    assert.equal(shortcutFor(plus, restored), 'copy');
    assert.equal(shortcutFor(keypadPlus, restored), 'paste');
    assert.equal(shortcutFor(keypadMinus, restored), 'search');
    assert.equal(shortcutFor({ ...modifiers, code: 'Equal', key: '=' }, restored), 'larger');
  }
});

test('directional pane commands use adjacent rectangles and the nearest matching split', () => {
  const tree = split('right', split('down', 1, 2, .3), split('down', 3, 4, .5));
  assert.equal(paneInDirection(tree, 1, 'right'), 3);
  assert.equal(paneInDirection(tree, 2, 'right'), 4);
  assert.equal(paneInDirection(tree, 4, 'left'), 2);
  assert.equal(paneInDirection(tree, 1, 'down'), 2);
  assert.equal(paneInDirection(tree, 3, 'up'), undefined);
  assert.deepEqual(paneDivider(tree, 2, 'up'), { path: ['first'], ratio: .3 });
  assert.deepEqual(paneDivider(tree, 2, 'left'), { path: [], ratio: .5 });
  assert.equal(paneDivider(1, 1, 'right'), undefined);
});

test('the shell select shows the last read choice until a new snapshot arrives', () => {
  const choices = [{ id: 'cmd', name: 'Command Prompt' }, { id: 'pwsh', name: 'PowerShell 7' }];
  for (const [snapshot, pending, current, disabled] of [
    [undefined, true, undefined, true],
    [{ shells: [] }, false, undefined, true],
    [{ shells: choices, current: choices[0] }, false, 'cmd', false],
    [{ shells: choices, current: choices[0] }, true, 'cmd', true],
    [{ shells: choices, current: choices[1] }, false, 'pwsh', false],
  ]) {
    assert.deepEqual(shellSelection(snapshot, pending), { choices: snapshot?.shells ?? [], current, disabled });
  }
  assert.equal(defaults(false).shell, undefined);
});
