// Contract test: the message builders in web/static/js/auth-messages.js against the golden strings in
// proto/vectors.json. Run: node --test tests/contract/vectors.test.mjs (no dependencies).
//
// Every vector the protocol marks "current" must be produced exactly. Vectors marked
// "new" are formats the web client does not build yet; they are skipped, and once the client builds
// one it gets a line in BUILDERS below (and its old version is deleted with its vector).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as auth from '../../web/static/js/auth-messages.js';

const all = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../proto/vectors.json', import.meta.url)), 'utf8'));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// How auth-messages.js builds each format from a vector's inputs (descriptions are hashed first, as the
// client does before signing).
const BUILDERS = {
  'deskway-code-v1': (i) => auth.keyCodeMessage(i.key),
  'deskway-code-v2': (i) => auth.keyCodeMessage(i.key, i.role),
};

// Current formats only the host, deskway and the server use: the web client neither builds nor
// checks them (a computer's code reaches the page already made, with its approval).
const NOT_WEB = new Set(['deskway-ai-login-v1', 'deskway-answer-v1']);

for (const v of all.vectors) {
  const build = BUILDERS[v.format];
  if (!build) {
    // A new format is skipped until the client builds it; a current one must have a builder.
    const skip = (v.status === 'new' && 'not built by the web client yet') || (NOT_WEB.has(v.format) && 'not a web format');
    test(v.format, { skip }, () => assert.fail('a current format with no builder in auth-messages.js'));
    continue;
  }
  test(v.format, async () => {
    const s = await build(structuredClone(v.inputs));
    assert.equal(s, v.string);
    assert.equal(sha(s), v.sha256);
    if (v.code) assert.equal(await auth.keyCode(v.inputs.key, v.inputs.role), v.code);
  });
}
