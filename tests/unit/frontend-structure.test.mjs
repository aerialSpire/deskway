// The controller's structure (docs/architecture.md, Web client; docs/design.md, Components): each shared thing is
// made in one place. Run: node --test tests/unit/frontend-structure.test.mjs.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../web/static/js/', import.meta.url);
const modules = readdirSync(root, { recursive: true }).map((path) => path.replaceAll('\\', '/')).filter((path) => path.endsWith('.js'))
  .map((path) => [path, readFileSync(new URL(path, root), 'utf8')]);
// What a module says, its comments out: a comment may name what it does not do.
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const offenders = (pattern, allowed) => modules.filter(([path, text]) => !allowed.includes(path) && pattern.test(code(text)))
  .map(([path]) => path);

test('menu items are made by ui/menu.js only, so every menu has one layout', () => {
  assert.deepEqual(offenders(/class:\s*['"`][^'"`]*\bmenu-item\b/, ['ui/menu.js']), []);
});

test('icons are drawn in ui/controls.js only, each once', () => {
  // The remote pointer's default image is a picture of the pointer, not an icon.
  assert.deepEqual(offenders(/<svg\b/, ['ui/controls.js', 'tools/desktop/pointer.js']), []);
  const controls = modules.find(([path]) => path === 'ui/controls.js')[1];
  const icons = [...controls.matchAll(/^ {2}(\w+): '(<svg[^']*)'/gm)];
  const seen = new Map();
  for (const [, name, drawing] of icons) {
    assert.ok(!seen.has(drawing), `${name} draws the same as ${seen.get(drawing)}`);
    seen.set(drawing, name);
  }
  assert.ok(icons.length > 40, 'the icons are read');
});

test('the app bar and its logo are made by the app frame only', () => {
  assert.deepEqual(offenders(/class:\s*['"`]app-bar['"` ]/, ['frames/app/app-bar.js']), []);
  assert.deepEqual(offenders(/\bappMark\(/, ['frames/app/app-bar.js', 'ui/controls.js']), []);
});

test('pages and tools never ask which kind of window they are in: the frames place them', () => {
  const pagesAndTools = modules.filter(([path]) => path.startsWith('pages/') || path.startsWith('tools/'));
  const asking = pagesAndTools.filter(([, text]) => /data-window|dataset\.window|display-mode|windowControlsOverlay/.test(code(text)))
    .map(([path]) => path);
  assert.deepEqual(asking, []);
});
