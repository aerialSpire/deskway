import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workspaceTransition, firstPlace, movePlace, placeAt, restorePlace, scopeOf } from '../../web/static/js/models/place.js';

const walk = (...moves) => moves.reduce(movePlace, firstPlace());

// docs/design.md, Places: a tool chosen by hand or the layout switched shows all computers; only an entry carrying a
// computer narrows to it.
test('a tool chosen by hand shows all computers, an entry carrying one narrows to it', () => {
  for (const [name, moves, tool, scope] of [
    ['a fresh start shows every terminal', [], 'terminal', null],
    ['a tool chosen shows all computers', [{ type: 'tool', tool: 'desktop' }], 'desktop', null],
    ['a computer chosen in a tool narrows it', [{ type: 'tool', tool: 'files' }, { type: 'computer', computer: 'a' }], 'files', 'a'],
    ['another tool chosen by hand is all computers again', [{ type: 'computer', computer: 'a' }, { type: 'tool', tool: 'files' }], 'files', null],
    ['the same tool chosen again is all computers again', [{ type: 'tool', tool: 'files' }, { type: 'computer', computer: 'a' }, { type: 'tool', tool: 'files' }], 'files', null],
    ['all computers chosen in a tool', [{ type: 'computer', computer: 'a' }, { type: 'all' }], 'terminal', null],
    ['an entry with a computer narrows to it', [{ type: 'open', tool: 'terminal', computer: 'b' }], 'terminal', 'b'],
    ['and with what to show there too', [{ type: 'open', tool: 'desktop', computer: 'b', at: 'left' }], 'desktop', 'b'],
  ]) {
    const place = walk(...moves);
    assert.deepEqual([place.tool, scopeOf(place)], [tool, scope], name);
  }
});

test('each tool remembers its place on each computer', () => {
  const place = walk({ type: 'open', tool: 'files', computer: 'a', at: 'x' }, { type: 'at', tool: 'files', computer: 'b', at: 'y' },
    { type: 'at', tool: 'desktop', computer: 'a', at: 'left' });
  assert.deepEqual([placeAt(place, 'files', 'a'), placeAt(place, 'files', 'b'), placeAt(place, 'desktop', 'a'), placeAt(place, 'desktop', 'b')], ['x', 'y', 'left', undefined]);
  const left = movePlace(place, { type: 'computers', ids: ['b'] });
  assert.deepEqual([left.computer, left.at], [null, { files: { b: 'y' }, desktop: {} }]);
  assert.equal(movePlace(left, { type: 'computers', ids: ['b', 'c'] }), left, 'nothing to forget changes nothing');
});

test('in Files a computer chosen shows its drives, the other tools keep what they showed there', () => {
  const opened = walk({ type: 'open', tool: 'files', computer: 'a', at: ['C:'] }, { type: 'at', tool: 'desktop', computer: 'a', at: 'left' });
  const chosen = movePlace(opened, { type: 'computer', computer: 'a' });
  assert.deepEqual([placeAt(chosen, 'files', 'a'), placeAt(chosen, 'desktop', 'a')], [undefined, 'left']);
  const desktop = movePlace({ ...opened, tool: 'desktop' }, { type: 'computer', computer: 'a' });
  assert.deepEqual(placeAt(desktop, 'files', 'a'), ['C:']);
});

test('a saved place is restored, anything else starts fresh', () => {
  const place = walk({ type: 'open', tool: 'files', computer: 'a', at: 'x' });
  assert.deepEqual(restorePlace(JSON.parse(JSON.stringify(place))), place);
  for (const saved of [undefined, null, 'x', {}, { ...place, tool: 'settings' }, { ...place, computer: 3 }]) assert.deepEqual(restorePlace(saved), firstPlace());
});

test("a computer's card opens the computer tool gone to last, the desktop until then", () => {
  for (const [name, moves, last] of [
    ['a fresh start', [], 'desktop'],
    ['a tool chosen', [{ type: 'tool', tool: 'files' }], 'files'],
    ['a tool opened from outside', [{ type: 'open', tool: 'terminal', computer: 'a', at: 3 }], 'terminal'],
    ['AI is not a computer tool', [{ type: 'tool', tool: 'files' }, { type: 'tool', tool: 'ai' }], 'files'],
    ['staying in a tool is no choice', [{ type: 'at', tool: 'files', computer: 'a', at: ['C:'] }], 'desktop'],
  ]) assert.equal(walk(...moves).last, last, name);
  assert.equal(restorePlace({ ...walk(), last: 'ai' }).last, 'desktop', 'an unknown tool saved starts with the desktop');
});

test('a place already remembered changes nothing', () => {
  const place = movePlace(firstPlace(), { type: 'at', tool: 'files', computer: 'a', at: ['C:', 'Users'] });
  assert.equal(movePlace(place, { type: 'at', tool: 'files', computer: 'a', at: ['C:', 'Users'] }), place);
  assert.notEqual(movePlace(place, { type: 'at', tool: 'files', computer: 'a', at: ['C:'] }), place);
});

test('a desktop shortcut returns to the same desktop and preserves its page origin', () => {
  const place = walk({ type: 'open', tool: 'terminal', computer: 'a', at: 2 },
    { type: 'open', tool: 'desktop', computer: 'a', at: 'left' });
  const entry = { tool: 'desktop', computer: 'a', view: 'tool' };
  for (const portrait of [true, false]) for (const tool of ['terminal', 'files']) {
    const visit = workspaceTransition({ place, entry, portrait }, { type: 'open', tool, computer: 'a', fromDesktop: true });
    assert.equal(visit.place.computer, 'a');
    if (tool === 'terminal') {
      assert.equal(visit.entry.view, 'list');
      assert.equal(visit.filter, 'a');
      assert.equal(visit.move.at, undefined);
    }
    const back = workspaceTransition({ ...visit, portrait, atEntry: true }, { type: 'back' });
    assert.deepEqual(back.place, place);
    assert.deepEqual(back.entry, entry);
    assert.ok(workspaceTransition({ ...back, portrait, atEntry: true }, { type: 'back' }).leave);
  }
});

test('workspace entries, tool changes and Back share one subset policy', () => {
  const place = walk({ type: 'open', tool: 'desktop', computer: 'a' });
  const open = (tool, computer = 'a') => ({ type: 'open', tool, computer });
  for (const [name, event, options, expected] of [
    ['detail', open('desktop'), { fromPage: true }, ['desktop', 'a', 'tool', undefined]],
    ['direct', open('desktop'), {}, ['desktop', 'a', undefined, undefined]],
    ['outside subset', open('desktop', 'b'), {}, ['desktop', 'b', undefined, null]],
    ['switch', { type: 'tool', tool: 'ai' }, {}, ['ai', null, undefined, null]],
    ['terminal list', open('terminal'), { fromPage: true }, ['terminal', 'a', 'list', 'a']],
    ['terminal leaf', { ...open('terminal'), at: 2 }, { fromPage: true }, ['terminal', 'a', 'terminal', null]],
    ['layout', { type: 'layout' }, {}, ['desktop', null, undefined, null]],
    ['inventory', { type: 'computers', ids: ['a'] }, { entry: { view: 'tool' } }, ['desktop', 'a', 'tool', undefined]],
    ['Back to subset', { type: 'back' }, {}, ['desktop', null, undefined, undefined]],
    ['Back to origin', { type: 'back' }, { atEntry: true }, 'leave'],
  ]) {
    const result = workspaceTransition({ place, portrait: true, shows: id => id === 'a', ...options }, event);
    assert.deepEqual(result.leave ? 'leave' : [result.place.tool, result.place.computer, result.entry?.view, result.filter], expected, name);
  }
});
