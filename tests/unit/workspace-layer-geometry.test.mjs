import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dragged, filled, kept, MIN, placed } from '../../web/static/js/workspace/layer-geometry.js';

const area = { width: 1200, height: 800 };
const start = { x: 200, y: 100, width: 600, height: 400 };

test('a layer opens in the middle, at its remembered size or two thirds of the area', () => {
  assert.deepEqual(placed(undefined, area), { x: 200, y: 134, width: 800, height: 533 });
  assert.deepEqual(placed({ width: 700, height: 500 }, area), { x: 250, y: 150, width: 700, height: 500 });
  // A size remembered on a larger window still fits this one.
  assert.deepEqual(placed({ width: 2000, height: 1500 }, area), { x: 0, y: 0, width: 1200, height: 800 });
});

test('a layer stays inside the area and at least its smallest size', () => {
  for (const [name, rect, want] of [
    ['inside already', start, start],
    ['past the right and bottom', { x: 900, y: 600, width: 600, height: 400 }, { x: 600, y: 400, width: 600, height: 400 }],
    ['past the left and top', { x: -50, y: -20, width: 600, height: 400 }, { x: 0, y: 0, width: 600, height: 400 }],
    ['too small', { x: 10, y: 10, width: 100, height: 50 }, { x: 10, y: 10, ...MIN }],
  ]) assert.deepEqual(kept(rect, area), want, name);
  // An area smaller than the smallest layer gives what it has.
  assert.deepEqual(kept(start, { width: 400, height: 300 }), { x: 0, y: 0, width: 400, height: 300 });
});

test('dragging the bar moves the layer, an edge or corner resizes it and the opposite side stays', () => {
  for (const [handle, dx, dy, want] of [
    ['move', 100, 50, { x: 300, y: 150, width: 600, height: 400 }],
    ['move', 2000, -2000, { x: 600, y: 0, width: 600, height: 400 }],
    ['e', 100, 0, { x: 200, y: 100, width: 700, height: 400 }],
    ['e', 900, 0, { x: 200, y: 100, width: 1000, height: 400 }],
    ['s', 0, -300, { x: 200, y: 100, width: 600, height: MIN.height }],
    ['w', -100, 0, { x: 100, y: 100, width: 700, height: 400 }],
    ['w', 500, 0, { x: 320, y: 100, width: MIN.width, height: 400 }],
    ['n', 0, -500, { x: 200, y: 0, width: 600, height: 500 }],
    ['se', 50, 60, { x: 200, y: 100, width: 650, height: 460 }],
    ['nw', -50, -60, { x: 150, y: 40, width: 650, height: 460 }],
    ['ne', 50, -60, { x: 200, y: 40, width: 650, height: 460 }],
    ['sw', -50, 60, { x: 150, y: 100, width: 650, height: 460 }],
  ]) assert.deepEqual(dragged(start, handle, dx, dy, area), want, `${handle} ${dx} ${dy}`);
});

test('filling takes the whole area', () => {
  assert.deepEqual(filled(area), { x: 0, y: 0, width: 1200, height: 800 });
});
