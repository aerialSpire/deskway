import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { relative } from 'node:path/posix';
import { test } from 'node:test';

const root = new URL('../../web/static/js/', import.meta.url);
// docs/architecture.md, Web client layers: each folder is a layer, and a module imports only its own layer or one below.
// The wire's own words (proto.js) are data every layer may name.
const foundation = new Set(['appearance.js', 'dom.js', 'env.js', 'i18n.js', 'key-modifiers.js', 'language.js', 'proto.js'].map((name) => `core/${name}`));

function layer(path) {
  if (path.startsWith('../vendor/')) return 'foundation';
  if (path.startsWith('../../../proto/')) return 'technical';
  if (path.startsWith('../')) return 'external';
  if (foundation.has(path)) return 'foundation';
  if (path.startsWith('models/')) return 'models';
  if (path.startsWith('core/') || path.startsWith('session/')) return 'technical';
  if (path.startsWith('ui/terminal/')) return 'terminal';
  if (path.startsWith('ui/')) return 'ui';
  // The frames, the tools in them, the pages, and the entry modules: what puts the rest together.
  return 'app';
}

const imports = {
  foundation: ['foundation'],
  models: ['models', 'foundation'],
  technical: ['technical', 'models', 'foundation'],
  ui: ['ui', 'technical', 'models', 'foundation'],
  terminal: ['terminal', 'ui', 'technical', 'models', 'foundation'],
  app: ['app', 'terminal', 'ui', 'models', 'technical', 'foundation'],
};

test('web modules import only their own layer or a lower layer', async () => {
  const paths = (await readdir(root, { recursive: true })).filter((path) => path.endsWith('.js'))
    .map((path) => path.replaceAll('\\', '/')).sort();
  const violations = [];
  for (const path of paths) {
    const source = new URL(path, root);
    const code = await readFile(source, 'utf8');
    const from = layer(path);
    for (const [, staticImport, dynamicImport] of code.matchAll(/\b(?:import|export)\s+(?:[\w*{][^;'"`]*?\s+from\s*)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/g)) {
      const target = new URL(staticImport ?? dynamicImport, source);
      const dependency = relative(root.pathname, target.pathname);
      if (!imports[from].includes(layer(dependency))) {
        violations.push(`${path} (${from}) -> ${dependency} (${layer(dependency)})`);
      }
    }
  }
  assert.equal(violations.join('\n'), '');
});
