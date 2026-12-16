import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pasteLines, pasteRuns } from '../../web/static/js/ui/terminal/terminal-paste.js';

const term = (bracketedPasteMode) => ({ modes: { bracketedPasteMode } });

// A paste is asked about only when several of its lines would each run.
test('only several lines into a program without bracketed paste need a question', () => {
  for (const [text, lines] of [
    ['ls', ['ls']], ['ls\n', ['ls']], ['ls\r\n\r\n', ['ls']],
    ['a\nb', ['a', 'b']], ['a\r\nb\rc\n', ['a', 'b', 'c']], ['a\n\nb', ['a', '', 'b']],
  ]) {
    assert.deepEqual(pasteLines(text), lines, JSON.stringify(text));
    assert.equal(pasteRuns(term(false), text), lines.length > 1, JSON.stringify(text));
    assert.equal(pasteRuns(term(true), text), false, `${JSON.stringify(text)} bracketed`);
  }
});
