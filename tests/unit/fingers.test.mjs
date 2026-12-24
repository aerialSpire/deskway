import test from 'node:test';
import assert from 'node:assert/strict';
import { Fingers } from '../../web/static/js/tools/desktop/fingers.js';

function hand() {
  const sent = [];
  const frames = [];
  globalThis.requestAnimationFrame = (run) => frames.push(run);
  globalThis.cancelAnimationFrame = (id) => { frames[id - 1] = null; };
  const fingers = new Fingers({ send: (m) => sent.push(m.points.map(({ i, x }) => `${i}@${x}`).join(' ')), place: ({ x }) => ({ x, y: 0.5 }) });
  return { fingers, sent, frame: () => frames.splice(0).forEach((run) => run?.()) };
}

test('every message names all fingers down; moves wait for the frame', () => {
  const { fingers, sent, frame } = hand();
  fingers.press({ pointerId: 7, x: 0.1 });
  fingers.press({ pointerId: 9, x: 0.9 });
  fingers.move({ pointerId: 7, x: 0.2 });
  fingers.move({ pointerId: 9, x: 0.8 });
  assert.deepEqual(sent, ['0@0.1', '0@0.1 1@0.9']);
  frame();
  assert.equal(sent.at(-1), '0@0.2 1@0.8');
  assert.equal(sent.length, 3);
});

test('a lifted finger goes from where it last was, and its number is free again', () => {
  const { fingers, sent, frame } = hand();
  fingers.press({ pointerId: 1, x: 0.1 });
  fingers.press({ pointerId: 2, x: 0.5 });
  fingers.move({ pointerId: 1, x: 0.3 });
  fingers.lift({ pointerId: 1 });
  assert.deepEqual(sent.slice(2), ['0@0.3 1@0.5', '1@0.5']);
  frame();
  assert.equal(sent.length, 4, 'nothing left for the frame');
  fingers.press({ pointerId: 3, x: 0.7 });
  assert.equal(sent.at(-1), '1@0.5 0@0.7');
  fingers.lift({ pointerId: 99 });
  fingers.reset();
  assert.equal(sent.at(-1), '');
  assert.equal(fingers.active, false);
});

test('at most ten fingers go down', () => {
  const { fingers, sent } = hand();
  for (let pointerId = 0; pointerId < 12; pointerId++) fingers.press({ pointerId, x: 0 });
  assert.equal(sent.length, 10);
});
