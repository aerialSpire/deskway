import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onProgramCopy } from '../../web/static/js/ui/terminal/terminal-clipboard.js';

test('a program copies once, with text it wrote while the terminal was live', () => {
  let request, live = true;
  const copied = [];
  onProgramCopy({ parser: { registerOscHandler: (code, handle) => { assert.equal(code, 52); request = handle; } } }, () => live, (text) => copied.push(text));
  const base64 = (text) => Buffer.from(text).toString('base64');
  for (const data of ['c;' + base64('build 完成'), ';' + base64('short form')]) assert.equal(request(data), true);
  // Reads, other selections, broken values and an empty one change nothing.
  for (const data of ['c;?', 'p;' + base64('primary'), 'c;%%%', 'c;/w==', 'c;']) assert.equal(request(data), true);
  live = false;
  request('c;' + base64('drawn again from earlier output'));
  assert.deepEqual(copied, ['build 完成', 'short form']);
});
