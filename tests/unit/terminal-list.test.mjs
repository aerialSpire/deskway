import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyTerminalList } from '../../web/static/js/session/terminal-list.js';

test('a terminal list applies additions, edits, removals and split replacement fields', () => {
  let seed = 37;
  const random = (max) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 16) % max;
  let previous;
  for (let rev = 1; rev <= 120; rev++) {
    const terminals = Array.from({ length: 64 }, (_, index) => ({ id: index + 1, name: `Terminal ${random(10)}` }))
      .filter(() => random(4));
    terminals.push(...terminals.splice(0, random(terminals.length)));
    const groups = Array.from({ length: random(8) }, (_, id) => ({ id, name: `Group ${random(10)}` }));
    const order = terminals.map(({ id }) => id);
    const old = new Map(previous?.terminals.map((row) => [row.id, row.name]));
    const removed = [...old.keys()].filter((id) => !order.includes(id));
    const changed = terminals.filter(({ id, name }) => old.get(id) !== name);
    const pendingGroups = [...groups];
    const frames = [];
    do {
      const frame = { epoch: 'run', rev, terminals: changed.splice(0, 1 + random(7)) };
      if (removed.length) frame.removed = removed.splice(0, 1 + random(7));
      if (order.length || !frames.length) frame.order = order.splice(0, 1 + random(7));
      if (pendingGroups.length || !frames.length) frame.groups = pendingGroups.splice(0, 1 + random(3));
      frames.push(frame);
    } while (changed.length || order.length || removed.length || pendingGroups.length);
    const next = applyTerminalList(previous, frames);
    assert.deepEqual(next, { epoch: 'run', rev, terminals, groups });
    previous = next;
  }
});
