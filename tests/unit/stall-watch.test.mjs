import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StallWatch } from '../../web/static/js/session/stall-watch.js';

const input = (progress = 1) => ({ inputs: [{ id: 'typing', progress }] });
const rate = (received, estimate = received, unmet = true) => ({ received, estimate, unmet });
for (const [name, desktop, steps] of [
  ['a busy input must make progress', true, [
    [0, input()], [2, input()], [3, input(), 'reprobe'], [7, input()], [8, input(), 'restart'],
    [37, input()], [38, input(), 'reprobe'], [39, input(2)], [41, input(2)], [42, input(2), 'reprobe'],
  ]],
  ['data-only input waits through observation', false, [
    [0, input()], [3, input()], [7, input()], [8, input(), 'restart'], [9, {}], [10, input()],
    [13, input()], [18, input(), 'restart'],
  ]],
  ['video needs both low estimates and unmet demand', true, [
    [0, rate(4_000_000)], [1, rate(10_000, 2_000_000)], [12, rate(10_000, 20_000, false)],
    [13, rate(10_000, 20_000)], [22, rate(10_000, 20_000)], [23, rate(10_000, 20_000), 'reprobe'],
    [26, rate(900_000)], [27, rate(0)], [37, rate(0), 'reprobe'], [42, rate(0), 'restart'],
  ]],
  ['time without samples does not count', true, [
    [0, input()], [3, 'clear'], [30, input()], [32, 'clear'],
    [40, input()], [42, input()], [43, input(), 'reprobe'],
  ]],
]) {
  test(name, () => {
    const watch = new StallWatch();
    for (const [seconds, sample, action] of steps) {
      if (sample === 'clear') watch.clear();
      else assert.equal(watch.update({ now: seconds * 1000, desktop, ...sample }), action, `at ${seconds}s`);
    }
  });
}
