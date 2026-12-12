import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstPlace, movePlace, placeAt, restorePlace, scopeOf } from '../../web/static/js/workspace/place.js';

const walk = (...moves) => moves.reduce(movePlace, firstPlace());

test('tool and computer are chosen apart', () => {
  for (const [name, moves, tool, scope] of [
    ['a fresh start shows every terminal', [], 'terminal', null],
    ['the desktop without a computer shows all of them', [{ type: 'tool', tool: 'desktop' }], 'desktop', null],
    ['the desktop starts with all computers, whatever terminal is focused', [{ type: 'focus', computer: 'a' }, { type: 'tool', tool: 'desktop' }], 'desktop', null],
    ['focus leaves the terminals of all computers in place', [{ type: 'focus', computer: 'a' }], 'terminal', null],
    ['a chosen computer stays across tools', [{ type: 'computer', computer: 'a' }, { type: 'tool', tool: 'files' }], 'files', 'a'],
    ['another computer keeps the tool', [{ type: 'tool', tool: 'files' }, { type: 'computer', computer: 'a' }, { type: 'computer', computer: 'b' }], 'files', 'b'],
    ['all computers is a choice of its tool', [{ type: 'tool', tool: 'desktop' }, { type: 'computer', computer: 'a' }, { type: 'all' }, { type: 'tool', tool: 'files' }], 'files', 'a'],
    ['and it is there again on return', [{ type: 'tool', tool: 'desktop' }, { type: 'computer', computer: 'a' }, { type: 'all' }, { type: 'tool', tool: 'files' }, { type: 'tool', tool: 'desktop' }], 'desktop', null],
    ['AI shows all until a computer is chosen in it', [{ type: 'computer', computer: 'a' }, { type: 'tool', tool: 'ai' }], 'ai', null],
    ['opening names tool and computer', [{ type: 'open', tool: 'desktop', computer: 'b', at: 'left' }], 'desktop', 'b'],
    ['opening a terminal does not narrow the list', [{ type: 'open', tool: 'terminal', computer: 'b', at: 7 }], 'terminal', null],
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

test('focusing something of another computer moves the current computer only where all computers are shown', () => {
  const scoped = movePlace(firstPlace(), { type: 'computer', computer: 'b' });
  assert.equal(movePlace(scoped, { type: 'focus', computer: 'a' }), scoped);
  const all = movePlace(scoped, { type: 'all' });
  assert.equal(movePlace(all, { type: 'focus', computer: 'a' }).computer, 'a');
});
