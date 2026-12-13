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

test('all controller modules are reachable from the page or boot guard', () => {
  const sources = new Map(modules.map(([path, text]) => [new URL(path, root).href, text]));
  const reachable = new Set(['client.js', 'boot-guard.js'].map(path => new URL(path, root).href));
  for (const url of reachable) {
    const text = code(sources.get(url) ?? '');
    for (const [, path] of text.matchAll(/['"](\.\.?\/[^'"\s]+\.js)['"]/g)) reachable.add(new URL(path, url).href);
  }
  assert.deepEqual(modules.map(([path]) => path).filter(path => !reachable.has(new URL(path, root).href)), []);
});

test('named imports are referenced outside their import declarations', () => {
  const unused = [];
  for (const [path, source] of modules) {
    const text = code(source);
    const declarations = /^import\s*\{([^}]+)\}\s*from\s*['"][^'"]+['"];?/gm;
    const words = new Set(text.replace(declarations, '').match(/[\w$]+/g));
    for (const [, names] of text.matchAll(declarations)) {
      for (const name of names.split(',')) {
        const local = name.trim().split(/\s+as\s+/).at(-1);
        if (local && !words.has(local)) unused.push(path + ' ' + local);
      }
    }
  }
  assert.deepEqual(unused, []);
});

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

// The five ways of waiting (docs/design.md, Waiting) each have one look, made in ui/waiting.js. The computer's state
// mark (its spinner while it connects) and the terminal's opening card, shared with the Host, are the two spinners of
// their own; a transfer's line names its own step.
test('every wait is drawn by ui/waiting.js, so the same kind of wait looks the same everywhere', () => {
  assert.deepEqual(offenders(/\bspinner\(\)/, ['ui/controls.js', 'ui/waiting.js', 'ui/computer-status.js', 'ui/terminal/terminal-opening.js']), []);
  assert.deepEqual(offenders(/aria-busy|['"]picture-wait|['"]display-wait|class:\s*['"`]loading\b/, ['ui/waiting.js']), []);
  const loadingText = modules.filter(([path, text]) => path !== 'ui/waiting.js'
    && code(text).split('\n').some((line) => /t\('(common|thumb)\.loading'\)/.test(line) && !/task\.update\(|pendingPicture\(/.test(line)))
    .map(([path]) => path);
  assert.deepEqual(loadingText, []);
  assert.deepEqual(offenders(/toast\([^)]*\{\s*id:/, ['ui/waiting.js']), [], 'a lasting line is recovering() only');
});

test('a switch of view comes in by frames/transition.js, called by the frames only', () => {
  assert.deepEqual(modules.filter(([path, text]) => !path.startsWith('frames/') && /\barrived\(/.test(code(text))).map(([path]) => path), []);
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

// The app bar's middle holds the workspace's parts in one container (.app-bar-parts): a rule for one of them names that
// container, never the slot as its parent, which matches nothing.
test('styles reach the app bar\'s parts through their container', async () => {
  const { readdirSync: list, readFileSync: read } = await import('node:fs');
  const styles = new URL('../../web/static/styles/', import.meta.url);
  const sheets = list(styles, { recursive: true }).filter((path) => String(path).endsWith('.css'));
  assert.deepEqual(sheets.filter((path) => /\.app-bar-slot(:has\([^)]*\))?\s*>/.test(read(new URL(String(path).replaceAll('\\', '/'), styles), 'utf8'))), []);
});
