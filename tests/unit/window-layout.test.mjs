import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.matchMedia = () => ({ matches: false });
const { firstLayout } = await import('../../web/static/js/ui/window-title.js');

test('only a height strictly above three halves of the width starts in portrait', () => {
  for (const [width, height, expected] of [
    [390, 844, 'portrait'], [600, 800, 'landscape'], [1000, 1000, 'landscape'],
    [1920, 1080, 'landscape'], [600, 900, 'landscape'], [600, 901, 'portrait'],
  ]) assert.equal(firstLayout(width, height), expected, width + 'x' + height);
});
