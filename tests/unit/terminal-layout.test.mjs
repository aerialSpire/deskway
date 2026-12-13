import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dividerPath, emptyLayout, filteredLayout, leaves, paneDivider, paneInDirection, reduceLayout } from '../../web/static/js/ui/terminal/shell/layout.js';
import { chord, defaults, preferences, savedPreferences, shellSelection, shortcutFor } from '../../web/static/js/ui/terminal/shell/settings.js';
import { toggleFold } from '../../web/static/js/ui/terminal/terminal-groups.js';
import { firstLayout, sidebarScope, terminalTargets } from '../../web/static/js/tools/terminal/layout.js';
import { groupId } from '../../web/static/js/models/terminal-ids.js';

test('external shells append without focus and busy panes return after their tab closes', () => {
  const ordered = reduceLayout(emptyLayout(), { type: 'reconcile', rows: [{ id: 'zeta' }, { id: 'alpha' }, { id: 'beta' }] });
  assert.deepEqual(ordered.tabs.map(({ id }) => id), ['zeta', 'alpha', 'beta']);
  let layout = reduceLayout(emptyLayout(), { type: 'open', id: 'zeta' });
  layout = reduceLayout(layout, { type: 'open', tab: 'zeta', focus: 'zeta', id: 'alpha', direction: 'right' });
  const busy = { id: 'alpha', attached: true };
  const reconcile = (rows) => { layout = reduceLayout(layout, { type: 'reconcile', rows }); };
  reconcile([busy, { id: 'zeta' }, { id: 'beta' }]);
  assert.deepEqual(layout.tabs.map(({ tree }) => leaves(tree)), [['zeta', 'alpha'], ['beta']]);
  assert.deepEqual([layout.selected, layout.tabs[0].focus], ['zeta', 'alpha']);
  layout = reduceLayout(layout, { type: 'dismiss', id: 'zeta', busy: ['alpha'] });
  reconcile([{ id: 'beta' }, busy]);
  assert.deepEqual(layout.tabs.map(({ id }) => id), ['beta']);
  reconcile([{ id: 'beta' }, { id: 'alpha', attached: false }]);
  assert.deepEqual(layout.tabs.map(({ id }) => id), ['beta', 'alpha']);
  assert.equal(layout.selected, 'beta');
});

const split = (direction, first, second, ratio = .5) => ({ direction, ratio, first, second });
const tab = (id, tree = id, focus = id) => ({ id, tree, focus });

test('moving tabs only changes their order', () => {
  const entries = [tab('a', split('right', 'a', 'extra'), 'extra'), tab('b'), tab('c')];
  const layout = { tabs: entries, selected: 'a', waiting: ['busy'] };
  const [a, b, c] = entries;
  const last = reduceLayout(layout, { type: 'move-tab', id: 'a' });
  assert.deepEqual(last, { ...layout, tabs: [b, c, a] });
  assert.equal(last.tabs.at(-1), a);
  assert.equal(last.waiting, layout.waiting);
  assert.deepEqual(reduceLayout(last, { type: 'move-tab', id: 'a', before: 'c' }).tabs, [b, a, c]);
  assert.deepEqual(reduceLayout(last, { type: 'move-tab', id: 'a', before: 'b' }), layout);
  assert.deepEqual(layout.tabs, [a, b, c]);
  for (const [id, before] of [['a', 'a'], ['a', 'b'], ['a', 'missing'], ['missing', 'b'], ['c', undefined]]) {
    assert.equal(reduceLayout(layout, { type: 'move-tab', id, before }), layout);
  }
});

test('moving a pane to each side collapses its old split and halves its target', () => {
  const layout = { ...emptyLayout(), selected: 'zeta', tabs: [tab('zeta', split('right', 'zeta', split('down', 'beta', 'alpha', .7), .4))] };
  for (const [side, tree] of [
    ['left', split('right', 'zeta', 'alpha')],
    ['right', split('right', 'alpha', 'zeta')],
    ['up', split('down', 'zeta', 'alpha')],
    ['down', split('down', 'alpha', 'zeta')],
  ]) {
    const moved = reduceLayout(layout, { type: 'move-pane', id: 'zeta', target: 'alpha', side });
    assert.deepEqual(moved.tabs, [tab('zeta', split('down', 'beta', tree, .7))], side);
    assert.equal(moved.selected, 'zeta');
  }
  assert.deepEqual(layout.tabs, [tab('zeta', split('right', 'zeta', split('down', 'beta', 'alpha', .7), .4))]);
});

test('swapping leaves keeps the splits and ratios, and is limited to a single tab', () => {
  const layout = { ...emptyLayout(), selected: 'zeta', tabs: [tab('zeta', split('right', 'zeta', split('down', 'beta', 'alpha', .7), .4)), tab('gamma')] };
  const moved = reduceLayout(layout, { type: 'swap-panes', id: 'alpha', target: 'zeta' });
  assert.deepEqual(moved.tabs[0], tab('zeta', split('right', 'alpha', split('down', 'beta', 'zeta', .7), .4), 'alpha'));
  assert.equal(moved.tabs[1], layout.tabs[1]);
  assert.equal(reduceLayout(layout, { type: 'swap-panes', id: 'alpha', target: 'gamma' }), layout);
});

test('merging uses the destination focus by default, and removes a vacated tab', () => {
  const layout = { ...emptyLayout(), selected: 'zeta', tabs: [tab('zeta', split('right', 'zeta', 'beta'), 'beta'), tab('alpha', split('down', 'alpha', 'gamma'), 'gamma')] };
  const menuMove = reduceLayout(layout, { type: 'move-to-tab', id: 'beta', tab: 'alpha' });
  assert.deepEqual(menuMove, { ...layout, selected: 'alpha', tabs: [tab('zeta'), tab('alpha', split('down', 'alpha', split('right', 'gamma', 'beta')), 'beta')] });
  const edgeMove = reduceLayout(menuMove, { type: 'move-to-tab', id: 'zeta', tab: 'alpha', target: 'alpha', side: 'up' });
  assert.deepEqual(edgeMove, { ...layout, selected: 'alpha', tabs: [tab('alpha', split('down', split('down', 'zeta', 'alpha'), split('right', 'gamma', 'beta')), 'zeta')] });
  assert.equal(reduceLayout(layout, { type: 'move-to-tab', id: 'zeta', tab: 'alpha', target: 'beta' }), layout);
  assert.equal(reduceLayout(layout, { type: 'move-to-tab', id: 'zeta', tab: 'absent' }), layout);
});

test('moving to a new tab keeps tab IDs unique even when the original tab keeps the pane ID', () => {
  const layout = { ...emptyLayout(), selected: 'zeta', tabs: [tab('zeta', split('right', 'zeta', 'beta')), tab('alpha')] };
  const moved = reduceLayout(layout, { type: 'move-to-new-tab', id: 'zeta' });
  assert.equal(new Set(moved.tabs.map(({ id }) => id)).size, 3);
  assert.deepEqual(moved.tabs.map(({ tree, focus }) => [tree, focus]), [['beta', 'beta'], ['alpha', 'alpha'], ['zeta', 'zeta']]);
  assert.equal(moved.selected, moved.tabs[2].id);
  const restored = reduceLayout(moved, { type: 'reconcile', rows: ['zeta', 'beta', 'alpha'].map((id) => ({ id })) });
  assert.deepEqual(restored, moved);
  const reordered = reduceLayout(restored, { type: 'move-to-new-tab', id: 'beta' });
  assert.deepEqual(reordered.tabs.map(({ tree }) => tree), ['alpha', 'zeta', 'beta']);
  assert.equal(reordered.selected, reordered.tabs.at(-1).id);
});

test('both sets of default shortcuts use distinct chords in keyboard order', () => {
  for (const mac of [false, true]) {
    const { bindings } = defaults(mac);
    const options = { mac };
    assert.equal(new Set(Object.values(bindings)).size, Object.keys(bindings).length);
    for (const [action, binding] of Object.entries(bindings)) {
      const keys = binding.split('+');
      const event = { code: keys.at(-1), ctrlKey: keys.includes('Ctrl'), altKey: keys.includes('Alt'),
        shiftKey: keys.includes('Shift'), metaKey: keys.includes('Meta') };
      assert.equal(chord(event), binding, action);
      assert.equal(shortcutFor(event, bindings, options), action);
    }
  }
});

test('settings save only changed shortcuts and fall back to the shipped font', () => {
  for (const mac of [false, true]) {
    const original = defaults(mac);
    assert.equal(original.family, null);
    assert.equal(original.size, 12);
    assert.equal(preferences({ family: 'A Mono' }, mac, ['A Mono']).family, 'A Mono');
    assert.equal(preferences({ size: 19 }, mac, ['A Mono']).size, 19);
    assert.equal(chord({ ctrlKey: true, code: 'KeyF', isComposing: true }), '');
    const old = { family: 'Removed', expandedGroups: ['ws:home'], bindings: { search: 'Ctrl+KeyX' } };
    const restored = preferences(old, mac, ['A Mono']);
    assert.equal(restored.family, null);
    assert.deepEqual(restored.foldedGroups, []);
    assert.equal(Object.hasOwn(restored, 'expandedGroups'), false);
    assert.deepEqual(restored.bindings, original.bindings);
    restored.bindings.search = 'Ctrl+KeyX';
    restored.bindings.right = null;
    const saved = savedPreferences(restored, mac);
    assert.equal(Object.hasOwn(saved, 'bindings'), false);
    assert.deepEqual(saved.shortcuts, { right: null, search: 'Ctrl+KeyX' });
    assert.deepEqual(preferences(saved, mac, []), restored);
    const conflict = preferences({ shortcuts: { search: original.bindings.new_tab } }, mac, []);
    assert.equal(conflict.bindings.search, original.bindings.new_tab);
    assert.equal(conflict.bindings.new_tab, null);
  }
  const ids = Array.from({ length: 257 }, (_, id) => `ws:${id}`);
  const { foldedGroups } = preferences({ foldedGroups: ids }, false, []);
  assert.deepEqual(foldedGroups, ids.slice(1));
  toggleFold(foldedGroups, 'ws:new', () => assert.deepEqual(foldedGroups, [...ids.slice(2), 'ws:new']));
  toggleFold(foldedGroups, 'ws:new', () => assert.deepEqual(foldedGroups, ids.slice(2)));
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
    const saved = { shortcuts: { copy: chord(plus), paste: chord(keypadPlus), search: chord(keypadMinus) } };
    const restored = preferences(saved, mac, []).bindings;
    assert.equal(shortcutFor(plus, restored), 'copy');
    assert.equal(shortcutFor(keypadPlus, restored), 'paste');
    assert.equal(shortcutFor(keypadMinus, restored), 'search');
    assert.equal(shortcutFor({ ...modifiers, code: 'Equal', key: '=' }, restored), 'larger');
  }
});

test('Mac tab alternatives yield to exact shortcuts and respect browser reservations', () => {
  const options = { mac: true };
  const { bindings } = defaults(true);
  for (const [shiftKey, action] of [[false, 'next_tab'], [true, 'previous_tab']]) {
    const event = { code: 'Tab', ctrlKey: true, shiftKey };
    assert.equal(shortcutFor(event, bindings, options), action);
    assert.equal(shortcutFor(event, { ...bindings, copy: chord(event) }, options), 'copy');
    assert.equal(shortcutFor(event, bindings, { ...options, works: (key) => key !== chord(event) }), undefined);
  }
});

test('directional pane commands use adjacent rectangles and the nearest matching split', () => {
  const tree = split('right', split('down', 'zeta', 'beta', .3), split('down', 'alpha', 'gamma', .5));
  assert.equal(paneInDirection(tree, 'zeta', 'right'), 'alpha');
  assert.equal(paneInDirection(tree, 'beta', 'right'), 'gamma');
  assert.equal(paneInDirection(tree, 'gamma', 'left'), 'beta');
  assert.equal(paneInDirection(tree, 'zeta', 'down'), 'beta');
  assert.equal(paneInDirection(tree, 'alpha', 'up'), undefined);
  assert.deepEqual(paneDivider(tree, 'beta', 'up'), { path: ['first'], ratio: .3 });
  assert.deepEqual(paneDivider(tree, 'beta', 'left'), { path: [], ratio: .5 });
  assert.equal(paneDivider('zeta', 'zeta', 'right'), undefined);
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

test('the controller starts with the most recently used free terminal and does not adopt unlisted panes', () => {
  const rows = [
    { id: 'old', since: 11 }, { id: 'recent', left: 40, last_output: 16 },
    { id: 'held', last_output: 95, attached: true }, { id: 'away', left: 99, away: true },
  ];
  const chosen = firstLayout(rows);
  assert.equal(chosen.selected, 'recent');
  assert.deepEqual(firstLayout(rows.slice(2)), emptyLayout());
  assert.deepEqual(reduceLayout(chosen, { type: 'reconcile', rows, adopt: false }), chosen);
  assert.deepEqual(reduceLayout(chosen, { type: 'reconcile', rows: rows.slice(2), adopt: false }), emptyLayout());
});

test('new terminals can target ready computers in scope or the computer named by an action', () => {
  const computers = ['a', 'b', 'off', 'locked', 'loading'].map((id, i) => ({
    id, status: { state: ['ready', 'ready', 'offline', 'locked', 'connecting'][i] },
  }));
  const pane = { computer: 'a' };
  const group = { computer: 'b', id: groupId('b', 'group') };
  for (const [request, expected] of [
    [{ scope: null }, ['a', 'b']],
    [{ scope: 'b', pane, direction: 'right' }, ['b']],
    [{ scope: null, pane, direction: 'down' }, ['a', 'b']],
    [{ scope: 'a', group: group.id }, ['b']],
    [{ scope: 'a', computer: 'b' }, ['b']],
    [{ scope: 'a', group: 'invalid' }, []],
    [{ scope: 'off' }, []],
    [{ scope: null, computer: 'locked' }, ['locked']],
    [{ scope: 'locked' }, []],
    [{ scope: null, computers: computers.slice(1) }, ['b']],
    [{ scope: null, computers: computers.slice(2) }, []],
  ]) {
    assert.deepEqual(terminalTargets({ computers, ...request }).map(({ id }) => id), expected);
  }
  // One computer chosen: the others keep their place, without what they run.
  assert.deepEqual(sidebarScope('b', computers, [pane], [group]), computers.map(({ id }) => ({ id, rows: [], groups: id === 'b' ? [group] : [] })));
  assert.deepEqual(sidebarScope(null, computers, [pane], [group])[0], { id: 'a', rows: [pane], groups: [] });
  assert.deepEqual(sidebarScope(null, computers, [pane], [group]).map(({ id }) => id), computers.map(({ id }) => id));
});

test('filtering terminals keeps hidden tabs and maps a lifted divider to its saved split', () => {
  const split = (first, second) => ({ direction: 'right', first, second, ratio: .5 });
  const tree = split('a', split('b', 'c'));
  const layout = { selected: 'd', waiting: [], tabs: [{ id: 'a', focus: 'a', tree }, { id: 'd', focus: 'd', tree: 'd' }] };
  const shown = filteredLayout(layout, id => id === 'b' || id === 'c');
  assert.equal(shown.selected, 'a');
  assert.deepEqual(shown.tabs, [{ id: 'a', focus: 'b', tree: split('b', 'c') }]);
  assert.deepEqual(dividerPath(tree, shown.tabs[0].tree, []), ['second']);
  assert.deepEqual(filteredLayout(layout, () => false), emptyLayout());
  assert.equal(filteredLayout(layout, () => true), layout);
  assert.equal(layout.selected, 'd');
  assert.deepEqual(leaves(layout.tabs[0].tree), ['a', 'b', 'c']);
});
