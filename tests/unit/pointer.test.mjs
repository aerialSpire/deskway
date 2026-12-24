// Module test: the pacing of pointer moves and wheel motion in
// web/static/js/tools/desktop/pointer.js, on a fake clock with fake animation frames.
// Run: node --test tests/unit/pointer.test.mjs (no dependencies).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Control } from '../../web/static/js/core/proto.js';

globalThis.document = { getElementById: () => null, addEventListener() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

const { Pointer, MOVE_GAP_MS } = await import('../../web/static/js/tools/desktop/pointer.js');

// A clock in milliseconds, timers on it, and animation frames every `frame` ms.
function fakeTime(frame = 1000 / 60) {
  let now = 0;
  let timers = [];
  let frames = [];
  const realNow = performance.now;
  const realTimeout = globalThis.setTimeout;
  performance.now = () => now;
  globalThis.setTimeout = (fn, ms = 0) => { timers.push({ at: now + ms, fn }); return timers.length; };
  globalThis.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  let nextFrame = frame;
  return {
    get now() { return now; },
    // Runs time forward to `to`, firing timers and frames in order.
    run(to) {
      for (;;) {
        const timer = timers.reduce((a, t) => (!a || t.at < a.at ? t : a), null);
        const at = Math.min(timer ? timer.at : Infinity, nextFrame);
        if (at > to) break;
        now = at;
        if (timer && timer.at === at) {
          timers = timers.filter((t) => t !== timer);
          timer.fn();
        } else {
          nextFrame += frame;
          const due = frames;
          frames = [];
          for (const fn of due) fn();
        }
      }
      now = to;
    },
    restore() {
      performance.now = realNow;
      globalThis.setTimeout = realTimeout;
      delete globalThis.requestAnimationFrame;
    },
  };
}

function pointer() {
  const moves = [];
  const sent = [];
  const p = Object.assign(Object.create(Pointer.prototype), {
    s: { blocked: false, sendMove: (json) => moves.push({ ...JSON.parse(json), at: performance.now() }), send: (m) => { sent.push(m); return true; } },
    cursor: { x: 0.5, y: 0.5 },
    remote: { visible: false },
    touchInput: false,
    locked: false,
    moveSeq: 0,
    movePending: false,
    lastMoveAt: -Infinity,
    lastMove: null,
    settling: false,
    wheelDelta: null,
    rel: { x: 0, y: 0 },
  });
  p.draw = () => {};
  return { p, moves, sent };
}

test('a locked pointer follows the latest report, whatever moves are under way', () => {
  const { p } = pointer();
  Object.assign(p, { locked: true, moveSeq: 9, lastReportSeq: 0 });
  for (const [s, x, v, shown, why] of [
    [7, 0.35, true, [0.35, true], 'a report behind the latest move counts'],
    [8, 0.65, true, [0.65, true], 'so does the next'],
    [7, 0.2, false, [0.65, true], 'one that comes late does not'],
    [9, 0.65, false, [0.65, false], 'the computer hides its pointer'],
    [9, 0.65, true, [0.65, true], 'and shows it again'],
  ]) {
    p.onPos({ x, y: 0.6, v, s });
    assert.deepEqual([p.cursor.x, p.remote.visible], shown, why);
  }
  Object.assign(p, { locked: false });
  p.onPos({ x: 0.1, y: 0.1, v: true, s: 8 });
  assert.equal(p.cursor.x, 0.65, 'not locked, a report behind the latest move is stale');
});

test('a move goes as it happens, and moves closer together than the gap go once it has passed', (t) => {
  const time = fakeTime();
  t.after(() => time.restore());
  const { p, moves } = pointer();

  p.cursor = { x: 0.1, y: 0.1 };
  p.queueMove();
  assert.equal(moves.length, 1, 'the first move is not held for a frame');
  assert.equal(moves[0].at, 0);

  // A 1000 Hz mouse: one event a millisecond for 100 ms.
  for (let ms = 1; ms <= 100; ms++) {
    time.run(ms);
    p.cursor = { x: 0.1 + ms / 1000, y: 0.1 };
    p.queueMove();
  }
  time.run(120);
  const gaps = moves.slice(1).map((m, i) => m.at - moves[i].at);
  assert.ok(gaps.every((g) => g >= MOVE_GAP_MS), `no two moves closer than ${MOVE_GAP_MS} ms: ${gaps}`);
  assert.ok(moves.length <= 100 / MOVE_GAP_MS + 2, `${moves.length} moves for 100 events`);
  assert.equal(moves.at(-1).x, 0.2, 'the last place is sent');
  assert.deepEqual(moves.map((m) => m.s), moves.map((_, i) => i + 1), 'numbered in order');
});

test('when the motion stops, its last move goes again on the reliable channel, once', (t) => {
  const time = fakeTime();
  t.after(() => time.restore());
  const { p, moves, sent } = pointer();
  for (let ms = 0; ms <= 50; ms += 4) {
    time.run(ms);
    p.cursor = { x: ms / 100, y: 0 };
    p.queueMove();
  }
  assert.equal(sent.length, 0, 'nothing reliable while the mouse keeps moving');
  time.run(200);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], (({ at, ...m }) => m)(moves.at(-1)));
});

test('relative motion under Pointer Lock is summed while it waits out the gap', (t) => {
  const time = fakeTime();
  t.after(() => time.restore());
  const { p, moves } = pointer();
  p.locked = true;
  p.skipMotion = false;
  p.s.video = { rect: () => ({ w: 100 }), el: { videoWidth: 100 } };
  for (let ms = 0; ms < 8; ms++) {
    time.run(ms);
    p.queueRelative({ movementX: 1, movementY: -1 });
  }
  time.run(20);
  assert.equal(moves.length, 2);
  assert.deepEqual([moves[0].dx, moves[0].dy], [1, -1]);
  assert.deepEqual([moves[1].dx, moves[1].dy], [7, -7], 'the rest arrives in one move');
});

test('wheel motion is summed over a frame and reaches the computer before a press', (t) => {
  const time = fakeTime();
  t.after(() => time.restore());
  const { p, sent } = pointer();
  for (let i = 0; i < 6; i++) p.wheel({ deltaMode: 0, deltaX: 0, deltaY: 2.5 });
  p.wheel({ deltaMode: 1, deltaX: 0, deltaY: 1 });
  assert.equal(sent.length, 0, 'held until the frame');
  time.run(17);
  assert.deepEqual(sent, [{ t: Control.WHEEL, dx: 0, dy: 55 }]);

  p.wheel({ deltaMode: 0, deltaX: 3, deltaY: 0 });
  p.button(0, true);
  assert.deepEqual(sent.slice(1).map((m) => m.t), [Control.WHEEL, Control.BUTTON]);
  time.run(40);
  assert.equal(sent.length, 3, 'nothing more once the frame comes');
});
