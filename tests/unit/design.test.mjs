// Design check: every stylesheet keeps to the tokens of web/static/design.css (docs/design.md).
// Colours, font sizes and families, line heights, radii, spacing and shadows are written as
// tokens; only design.css itself holds values. Run: node --test tests/unit/design.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';

const root = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (p) => readFileSync(join(root, p), 'utf8');


// The stylesheets held to the standard: the client's, and every <style> in the host's windows.
const VENDORED = new Map([
  ['vendor/xterm.css', 'The upstream terminal stylesheet is checked in byte for byte.'],
]);
const sheets = readdirSync(join(root, 'web/static'), { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && extname(f.name) === '.css')
  .map((f) => join(f.parentPath, f.name).slice(join(root, 'web/static').length + 1).replaceAll('\\', '/'))
  .filter((f) => f !== 'design.css' && !VENDORED.has(f))
  .map((f) => [`web/static/${f}`, read(`web/static/${f}`)]);
for (const f of readdirSync(join(root, 'host/src/ui')).filter((f) => f.endsWith('.html'))) {
  const html = read(`host/src/ui/${f}`);
  for (const m of html.matchAll(/<style>([\s\S]*?)<\/style>/g)) sheets.push([`host/src/ui/${f}`, m[1]]);
}

// Exceptions, each with its reason (docs/design.md, Exceptions).
const EXCEPTIONS = [
  // The on-screen keyboard keeps a keyboard's own proportions: key heights, label sizes, gaps.
  /^\.(keypad|kb-)|\.keypad\b|\.kb-/,
  // Drawn icons: the clipboard ball's clipboard, the remote pointer's outline.
  /^\.ball-icon/,
  /^\.rcursor/,
];
const excepted = (selector) => EXCEPTIONS.some((re) => re.test(selector.trim()));

// Every rule of a stylesheet: its selector and declarations (innermost blocks of @media too).
function rules(css) {
  const out = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim();
    if (selector.startsWith('@') || /^(from|to|\d+%)$/.test(selector)) continue;
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i < 0) continue;
      out.push({ selector, prop: d.slice(0, i).trim().toLowerCase(), value: d.slice(i + 1).trim() });
    }
  }
  return out;
}

const COLOUR = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;
// A length outside the scale: a number with a unit, other than 0 and 1px hairlines.
const LENGTH = /(?<![\w-])-?\d*\.?\d+(px|rem|em)\b/g;
const SPACING_OK = (v) => [...v.matchAll(LENGTH)].every((m) => m[0] === '1px' || m[0] === '0px');

test('host and web author styles use native cursor types', () => {
  const cursors = new Set(['grab', 'grabbing', 'col-resize', 'row-resize', 'n-resize', 's-resize', 'e-resize', 'w-resize',
    'ne-resize', 'nw-resize', 'se-resize', 'sw-resize']);
  const bad = [];
  for (const [file, css] of [['web/static/design.css', read('web/static/design.css')], ...sheets]) {
    for (const { selector, prop, value } of rules(css)) {
      if (prop !== 'cursor' && !(prop.startsWith('--') && prop.endsWith('-cursor'))) continue;
      const invalid = value.match(/[\w-]+/g)?.find((part) => cursors.has(part));
      if (invalid) bad.push(`${file}: ${selector} { ${prop}: ${value} }`);
    }
  }
  assert.deepEqual(bad, []);
});

const CHECKS = [
  ['colour', () => true, (v) => !COLOUR.test(v), 'colours are tokens (var(--…))'],
  ['font-size', (p) => p === 'font-size', (v) => /^(var\(--fs-[\w-]+\)|inherit)$/.test(v), 'font sizes are --fs-*'],
  ['font', (p) => p === 'font', (v) => !LENGTH.test(v) || /var\(--fs-/.test(v), 'a font shorthand takes --fs-*'],
  ['font-family', (p) => p === 'font-family', (v) => /^(var\(--font-[\w-]+\)|inherit)$/.test(v), 'font families are --font-*'],
  ['line-height', (p) => p === 'line-height', (v) => /^(var\(--lh-[\w-]+\)|1|normal|inherit)$/.test(v), 'line heights are --lh-*'],
  ['border-radius', (p) => p === 'border-radius', (v) => v.split(/\s+/).every((x) => /^(var\(--r-[\w-]+\)|0|50%)$/.test(x)), 'radii are --r-* (or 50% for circles)'],
  ['spacing', (p) => /^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left|inline|block))?$/.test(p), SPACING_OK, 'spacing is --s* (0 and 1px allowed)'],
  ['shadow', (p) => p === 'box-shadow', (v) => /^(none|var\(--shadow-[\w-]+\))$/.test(v), 'shadows are --shadow-*'],
];

for (const [file, css] of sheets) {
  test(`${file} keeps to the design tokens`, () => {
    const bad = [];
    for (const r of rules(css)) {
      if (excepted(r.selector)) continue;
      for (const [name, applies, ok, why] of CHECKS) {
        LENGTH.lastIndex = 0;
        if (applies(r.prop) && !ok(r.value)) bad.push(`  ${r.selector} { ${r.prop}: ${r.value} }  (${name}: ${why})`);
      }
    }
    assert.equal(bad.length, 0, `${bad.length} values outside the standard:\n${bad.join('\n')}`);
  });
}

// One implementation per component (docs/design.md, Components). A shared component draws itself in
// its home stylesheet only; elsewhere a rule may place it, size it through its variables
// (--btn-h, --btn-fs, --btn-pad, --btn-text) and set its text, but not draw it again.
const HOMES = new Map([
  ...['btn', 'switch', 'menu-item', 'list', 'list-row', 'option', 'input', 'callout', 'status-row', 'empty',
    'menu', 'dialog', 'tag', 'stepper', 'tip-surface', 'note-card'].map((name) => [name, 'web/static/design.css']),
  ['terminal-search', 'web/static/shell.css'],
  ...['card', 'panel', 'toolbar'].map((name) => [name, 'web/static/style.css']),
]);
const LOOK = new Set(['background', 'background-color', 'border', 'border-color', 'border-radius', 'box-shadow', 'color']);
// Places that draw a shared component differently on purpose, each with its reason.
const REDRAWN = new Map([
  ['.window-buttons .btn.icon.is-hovered', 'Windows Snap Layouts take the pointer from the page: the native hover is mirrored.'],
]);
// Every other box the stylesheets draw (a filled shape with rounded corners) is one of these:
// page and session pieces that exist once, named so that a new one has to be added here.
const BOXES = new Map(Object.entries({
  'ai-prompt': 'the AI prompt and its bar', 'ai-prompt-bar': 'the AI prompt and its bar', 'ai-steps': 'the steps of adding an AI client',
  'ai-step': 'a step number', 'audit': 'a computer page section', 'vitals-card': 'a computer page section',
  'view-frame': 'where every tool shows (workspace/view-frame.js)', 'view-card': 'a tool\'s one thing shown, as a terminal pane',
  'thumb': 'a computer card picture', 'desktop-strip-set': 'the portrait desktop\'s ways of touching, as one set', 'thumb-line': 'what a computer needs, over its picture', 'tool-switch': 'the four tools in one capsule', 'workspace-layer': 'a tool\'s view over the tool in use', 'thumb-alert': 'a program to handle, over its picture',
  'thumb-inner': 'a computer picture', 'thumb-sq': 'a file thumbnail',
  'preview': 'a computer page picture', 'display-tile': 'a display in the picture', 'display-label': 'a display number',
  'copyable-code': 'code to copy', 'qr': 'a QR code', 'desktop-surface': 'the drop target over the picture',
  'g-track': 'a gauge', 'g-fill': 'a gauge', 'files-surface': 'the files view', 'preview-pane': 'a file preview',
  'toolbar-tab': 'the session toolbar', 'tool-ai': 'the session toolbar', 'tool-badge': 'the session toolbar',
  'page': 'the scrolling view beneath the installed app caption',
  'view-segments': 'the session view switch', 'mousepad': 'the mouse panel', 'pad-scroll': 'the mouse panel',
  'pad-grip': 'a grip', 'compose-box': 'the compose box',
  'terminal-emulator': 'the xterm viewport and its history slider',
  'text-box': 'the composing text over the picture', 'pane': 'a Deskway Shell pane',
  '#pane-drop-preview': 'where a dragged Deskway Shell pane will land',
  '#pane-area': 'the recessed Deskway Shell tab view',
  'tab': 'a Deskway Shell tab', 'tab-rail': 'the capsule tab track shared by browser terminal views',
  '#group-sidebar-list': 'the separators between collapsed terminal groups',
  'group-sidebar-heading': 'a Deskway Shell section heading that draws a card when folded',
  'group-sidebar-header': 'the shared card outline for a folded Shell group',
  'group-sidebar-chip': 'a terminal in the collapsed sidebar',
  'group-sidebar-row': 'a terminal card in the sidebar or tab preview',
  'terminal-preview': 'the Shell terminal hover card', 'terminal-summary-card': 'a terminal inside a Shell hover card',
  'terminal-summary': 'the terminal summary’s detail label in the sidebar and previews',
  'sidebar-badge': 'the state glyph on a Shell sidebar application icon',
  'terminal-portrait-pill': 'the portrait terminal tool’s floating controls',
  'terminal-portrait-switch': 'the capsule of program icons in the portrait terminal title',
  'terminal-portrait-picture': 'a terminal’s last screen in the portrait overview',
  'terminal-portrait-page-dot': 'the group pages in the portrait overview',
  'found-box': 'the Host panel’s list of servers found', '#sample': 'the terminal text size sample in Settings',
  'tab-icon-tile': 'the application icon in the Shell tab strip and overflow menu',
}));
const parts = (selector) => selector.split(/,(?![^()]*\))/).map((part) => part.trim());
// The classes of the element a selector styles: its last compound, without pseudo-classes.
const subjectClasses = (part) => [...part.split(/\s*[\s>+~]\s*(?![^()]*\))/).pop().replace(/::?[\w-]+(\([^)]*\))?/g, '').matchAll(/\.([\w-]+)/g)].map((m) => m[1]);

for (const [file, css] of [['web/static/design.css', read('web/static/design.css')], ...sheets]) {
  test(`${file} draws only its own components`, () => {
    const bad = [];
    for (const { selector, prop, value } of rules(css)) {
      for (const part of parts(selector)) {
        if (excepted(part) || REDRAWN.has(part)) continue;
        const classes = subjectClasses(part);
        const component = classes.find((name) => HOMES.has(name));
        if (component && HOMES.get(component) !== file && LOOK.has(prop)) bad.push(`  ${part} { ${prop} } redraws .${component} (${HOMES.get(component)})`);
      }
    }
    // A box: a fill and rounded corners in one rule.
    const fill = new Map();
    for (const { selector, prop, value } of rules(css)) {
      const entry = fill.get(selector) ?? {};
      if ((prop === 'background' || prop === 'background-color') && !/^(transparent|none)$/.test(value)) entry.fill = true;
      if (prop === 'border-radius' && value !== '0') entry.round = true;
      fill.set(selector, entry);
    }
    if (file !== 'web/static/design.css') {
      for (const [selector, { fill: filled, round }] of fill) {
        if (!filled || !round) continue;
        for (const part of parts(selector)) {
          if (excepted(part) || REDRAWN.has(part)) continue;
          const names = [...part.matchAll(/([.#])([\w-]+)/g)].map(([, mark, name]) => (mark === '#' ? `#${name}` : name));
          if (!names.some((name) => HOMES.get(name) === file || BOXES.has(name))) bad.push(`  ${part} draws a box that is no registered component`);
        }
      }
    }
    assert.equal(bad.length, 0, `${bad.length} drawn outside their component:\n${bad.join('\n')}`);
  });
}

test('host design selectors stay out of the browser and window chrome stays out of shared design', () => {
  const staticDir = join(root, 'web/static');
  const html = readdirSync(staticDir).filter((name) => name.endsWith('.html')).map((name) => read(`web/static/${name}`));
  const scripts = readdirSync(join(staticDir, 'js'), { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && file.name.endsWith('.js'))
    .map((file) => readFileSync(join(file.parentPath, file.name), 'utf8'));
  const browser = [...html, ...scripts].join('\n');
  const names = new Set();
  const addNames = (marker, value) => {
    for (const name of value.matchAll(/[\w-]+/g)) names.add(marker + name[0]);
  };
  for (const [, attr, , value] of browser.matchAll(/\b(class(?:Name)?|id)\s*[:=]\s*(['"`])([^'"`\r\n]*)\2/g)) {
    addNames(attr === 'id' ? '#' : '.', value);
  }
  for (const [, , value] of browser.matchAll(/\bclassList\.\w+\(\s*(['"`])([^'"`\r\n]*)\1/g)) addNames('.', value);
  for (const [, , value] of browser.matchAll(/(['"`])([.#][^'"`\r\n]*)\1/g)) {
    for (const name of value.matchAll(/[.#][\w-]+/g)) names.add(name[0]);
  }

  const selectors = (file) => new Set(rules(read(`web/static/${file}`)).flatMap(({ selector }) => selector.split(/,(?![^()]*\))/).map((part) => part.trim())));
  for (const selector of selectors('design-host.css')) {
    const required = selector.replace(/:not\([^)]*\)/g, '').match(/[.#][\w-]+/g) ?? [];
    assert.ok(required.some((name) => !names.has(name)), `host selector may apply in the browser: ${selector}`);
  }
  for (const selector of selectors('design.css')) {
    assert.doesNotMatch(selector, /\.host-[\w-]+|\[data-host-window\b|\.(?:window-[\w-]+|shell-brand|tab-title|pane(?:-label|-taken)?)\b/);
  }
  assert.doesNotMatch(browser, /design-host\.css/);
});

test('terminal CJK local sources belong to families in the body stacks', () => {
  const css = read('web/static/design.css');
  const faces = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(([, face]) => face);
  const familyByLocalName = new Map([
    ['PingFang SC', 'PingFang SC Regular', 'PingFangSC-Regular'],
    ['Microsoft YaHei', 'Microsoft YaHei', 'MicrosoftYaHei'],
    ['Noto Sans CJK SC', 'Noto Sans CJK SC Regular', 'NotoSansCJKsc-Regular'],
    ['Noto Sans SC', 'Noto Sans SC Regular', 'NotoSansSC-Regular', 'Noto Sans SC'],
    ['PingFang TC', 'PingFang TC Regular', 'PingFangTC-Regular'],
    ['Microsoft JhengHei', 'Microsoft JhengHei', 'MicrosoftJhengHeiRegular'],
    ['Noto Sans CJK TC', 'Noto Sans CJK TC Regular', 'NotoSansCJKtc-Regular'],
    ['Noto Sans TC', 'Noto Sans TC Regular', 'NotoSansTC-Regular', 'Noto Sans TC'],
  ].flatMap(([family, ...names]) => names.map((name) => [name, family])));
  const bodyFamilies = (lang) => {
    const [, stack] = css.match(new RegExp(`--font-cjk-${lang}:\\s*([^;]+);`));
    // Light faces and Deskway's own weight-mapped families (design.css) are not terminal sources.
    return [...stack.matchAll(/"([^"]+)"/g)].map(([, name]) => name).filter((name) => !name.endsWith(' Light') && !name.startsWith('Deskway '));
  };
  const hans = bodyFamilies('zh-hans');
  const hant = bodyFamilies('zh-hant');
  for (const [family, expected] of [
    ['Deskway Terminal CJK', [...hans, ...hant]],
    ['Deskway Terminal CJK zh-Hans', hans],
    ['Deskway Terminal CJK zh-Hant', hant],
  ]) {
    const face = faces.find((rule) => rule.includes(`font-family: "${family}";`));
    assert.ok(face, family);
    const [, sources] = face.match(/\bsrc:\s*([^;]+);/);
    const sourceFamilies = sources.split(',').map((source) => {
      const [, name] = source.trim().match(/^local\("([^"]+)"\)$/);
      const sourceFamily = familyByLocalName.get(name);
      assert.ok(sourceFamily, name);
      return sourceFamily;
    });
    assert.deepEqual([...new Set(sourceFamilies)], expected, family);
  }
});

test('file names preserve spaces in breadcrumbs, rows, link targets and confirmations', () => {
  const selectors = rules(read('web/static/style.css'))
    .filter(({ prop, value }) => prop === 'white-space-collapse' && value === 'preserve')
    .flatMap(({ selector }) => selector.split(',').map((part) => part.trim()));
  for (const selector of ['.files-path .btn', '.files-name', '.files-beside', '.files-delete-items li']) {
    assert.ok(selectors.includes(selector), selector);
  }
});

test('hover is drawn by the input in use, never by a media query', () => {
  // app-feel.js marks the page (html[data-touch]) while a finger is in use; a machine with a touch
  // screen reports no hover to media queries even while its trackpad hovers.
  const GATE = ':where(:root:not([data-touch])) ';
  for (const [file, css] of [['web/static/design.css', read('web/static/design.css')], ...sheets]) {
    assert.doesNotMatch(css, /\(\s*(any-)?hover\s*:/, `${file}: a hover media query`);
    for (const { selector } of rules(css)) {
      for (const part of selector.split(/,(?![^(]*\))/)) {
        if (part.includes(':hover')) assert.ok(part.trim().startsWith(GATE), `${file}: ${part.trim()} hovers without the gate`);
      }
    }
  }
});
