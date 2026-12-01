import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maskPreview } from '../../web/static/js/session/clipboard-preview.js';

for (const [text, expected] of [
  ['会议改到周四下午三点，请大家提前十分钟到', '会议改••••分钟到'],
  ['Meeting moved to Thursday 3pm', 'Mee••••3pm'],
  ['Tr0ub4dor&3x', 'Tr••••3x'],
  ['482913', '4••••3'],
  ['OK', '••••'],
  ['https://example.com/report', 'htt••••ort'],
  ['  ab\n\tcd   ', 'a••••d'],
  ['a   \n  b', '••••'],
  ['👩🏽‍💻abc🇹🇼', '👩🏽‍💻••••🇹🇼'],
  ['e\u0301abc  ', '••••'],
]) {
  test(`maskPreview(${JSON.stringify(text)})`, () => assert.equal(maskPreview(text), expected));
}
