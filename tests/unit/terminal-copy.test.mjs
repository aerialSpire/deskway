// Pictures sent from the keyboard, and what copy mode reads from the terminal's buffer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Terminal } from '../../web/static/vendor/xterm.mjs';
import { selectedBufferText, selectionColumn, selectionRow } from '../../web/static/js/ui/terminal/terminal-selection-buffer.js';
import { createElement } from './dom.mjs';

globalThis.window = new EventTarget();
globalThis.document = {
  getElementById: () => null,
  createElement,
  createTextNode: (textContent) => ({ textContent }),
  addEventListener() {},
};
globalThis.matchMedia = () => ({ matches: false });
const { imageSize } = await import('../../web/static/js/session/image-preparation.js');

test('keyboard image sizing caps the longer edge and preserves aspect ratio', () => {
  assert.deepEqual(imageSize(800, 600), [800, 600]);
  assert.deepEqual(imageSize(2000, 2000), [2000, 2000]);
  assert.deepEqual(imageSize(4032, 3024), [2000, 1500]);
  assert.deepEqual(imageSize(1199, 2400), [999, 2000]);
  assert.deepEqual(imageSize(1, 6000), [1, 2000]);
});

test('copy rows group equal styles and use the terminal palette', async () => {
  const term = new Terminal({ cols: 16, rows: 4 });
  try {
    await new Promise((done) => term.write(
      '\x1b[31mred\x1b[1mB\x1b[0;38;5;202mP\x1b[2;3;4;7;48;2;1;2;3mD', done));
    const theme = { red: '#123456', brightRed: '#abcdef' };
    const { runs } = selectionRow(term.buffer.active.getLine(0), theme, true);
    assert.deepEqual(runs.map(({ parts }) => parts.map(({ text }) => text).join('')),
      ['red', 'B', 'P', 'D', '          ']);
    assert.deepEqual(runs.map(({ style }) => [style?.color, style?.background]), [
      ['#123456', ''], ['#abcdef', ''], ['#ff5f00', ''],
      ['color-mix(in srgb, #010203 50%, transparent)', '#ff5f00'],
      [undefined, undefined],
    ]);
    assert.ok(runs[1].style.bold);
    assert.ok(runs[3].style.italic && runs[3].style.underline);
  } finally {
    term.dispose();
  }
});

test('copy offsets preserve wide and combined cells and skip unused wrap padding', async () => {
  const term = new Terminal({ cols: 6, rows: 4 });
  try {
    await new Promise((done) => term.write('abcde中e\u0301 \r\nend  ', done));
    const buffer = term.buffer.active;
    const rows = Array.from({ length: buffer.length }, (_, i) => selectionRow(buffer.getLine(i), {}));
    assert.equal(selectionColumn(rows[1], 1), 2);
    assert.equal(selectionColumn(rows[1], 2), 2);
    assert.equal(selectionColumn(rows[1], 2, true), 3);
    const read = (row) => rows[row];
    assert.equal(selectedBufferText(read, { row: 0, column: 4 }, { row: 2, column: 5 }), 'e中e\u0301\nend');
    assert.equal(selectedBufferText(read, { row: 1, column: 2 }, { row: 1, column: 3 }), 'e\u0301');
    term.reset();
    term.resize(24, 4);
    await new Promise((done) => term.write('a中ア한Ａ𠀀\x1b[31m日中\x1b[0m😀z', done));
    const row = selectionRow(term.buffer.active.getLine(0), {});
    assert.deepEqual(row.runs.map(({ parts }) => parts.filter((part) => part.doubleWidth).map(({ text }) => text)),
      [['中ア한Ａ𠀀'], ['日中'], []]);
    assert.ok(row.runs[2].parts.some((part) => part.text === '😀' && part.width));
    assert.deepEqual(Array.from({ length: 9 }, (_, offset) => selectionColumn(row, offset)),
      [0, 1, 3, 5, 7, 9, 9, 11, 13]);
    assert.equal(selectionColumn(row, 6, true), 11);
    assert.equal(selectedBufferText((i) => i === 0 ? row : undefined,
      { row: 0, column: 3 }, { row: 0, column: 13 }), 'ア한Ａ𠀀日');
  } finally {
    term.dispose();
  }
});
