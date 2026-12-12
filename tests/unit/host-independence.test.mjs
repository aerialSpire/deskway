// The host keeps its own copy of the web parts it uses (host/src/ui/web) and never builds from the controller's
// (web/static): each side changes without the other. Two crossings stay on purpose: the release's one licence text,
// and the icon painter, which writes the controller's icons from the host's drawing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const host = join(root, 'host');
const allowed = [
  /^src\/main\.rs: .*include_str!\("\.\.\/\.\.\/web\/static\/legal\/THIRD-PARTY-NOTICES\.txt"\)/,
  /^src\/icon\.rs: .*"web\/static\/icons\/[\w-]+\.png"/,
];

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'target' ? [] : files(path);
    return /\.(rs|js|mjs|html|css|json|toml)$/.test(entry.name) ? [path] : [];
  });
}

test('the host never builds from the controller\'s web files', () => {
  const crossings = files(host).flatMap((path) => {
    const name = relative(host, path).split(sep).join('/');
    return readFileSync(path, 'utf8').split('\n').map((line) => `${name}: ${line.trim()}`)
      .filter((line) => /web\/static\//.test(line) && !/^\s*\/\/|\/\/\/ /.test(line.slice(line.indexOf(': ') + 2)));
  }).filter((line) => !allowed.some((rule) => rule.test(line)));
  assert.deepEqual(crossings, []);
});
