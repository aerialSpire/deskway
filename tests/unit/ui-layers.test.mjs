import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { relative } from 'node:path/posix';
import { test } from 'node:test';

const root = new URL('../../web/static/js/', import.meta.url);
const foundation = new Set(['appearance.js', 'dom.js', 'env.js', 'i18n.js', 'key-modifiers.js', 'language.js']);
const technical = new Set(['ai-grants.js', 'auth-messages.js', 'controller-login.js', 'here.js',
  'host-key.js', 'login-keys.js', 'mcp-approval.js', 'net.js', 'proto.js', 'relay-check.js']);

function layer(path) {
  if (path.startsWith('../vendor/')) return 'foundation';
  if (path.startsWith('../../../proto/')) return 'technical';
  if (path.startsWith('../')) return 'external';
  if (path.startsWith('ui/terminal/')) return 'terminal';
  if (path.startsWith('ui/')) return 'ui';
  if (foundation.has(path)) return 'foundation';
  if (path.startsWith('session/') || technical.has(path)) return 'technical';
  return 'page';
}

const imports = {
  foundation: ['foundation'],
  technical: ['technical', 'foundation'],
  ui: ['ui', 'foundation'],
  terminal: ['terminal', 'ui', 'foundation'],
  page: ['page', 'terminal', 'ui', 'technical', 'foundation'],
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
