// Static checks of every user-visible text (docs/i18n.md), for the browser client and the host:
//   - each side's three catalogs have the same keys, and each key the same {placeholders};
//   - keys are dotted, values are text, plurals come as `.one` and `.other` together, English
//     has no Chinese;
//   - the code has no Chinese outside comments: the web client's JS modules, index.html and
//     style.css, and the host's Rust sources and pages (every platform, tests excluded).
//
//   node --test tests/unit/i18n.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const web = join(repo, 'web', 'static');
const host = join(repo, 'host');
const LANGS = ['en', 'zh-Hans', 'zh-Hant'];
// Han, CJK punctuation, full-width forms, kana and Hangul: none of it belongs in the code.
const CJK = /[⺀-⿿　-ヿ㐀-䶿一-鿿가-힯豈-﫿︰-﹏＀-￯]/;

// One check: passes when it found nothing wrong.
const check = (name, list) => test(name, () => assert.deepEqual(list.slice(0, 20), []));

const placeholders = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join(',');

function checkCatalogs(side, dir) {
  const catalogs = Object.fromEntries(LANGS.map((l) => [l, JSON.parse(readFileSync(join(dir, `${l}.json`), 'utf8'))]));
  const keys = (l) => Object.keys(catalogs[l]);
  const all = [...new Set(LANGS.flatMap(keys))].sort();
  const missing = [];
  for (const k of all) for (const l of LANGS) if (!(k in catalogs[l])) missing.push(`${l} lacks ${k}`);
  check(`${side}: the catalogs have the same keys (${keys('en').length})`, missing);
  const differ = [];
  for (const k of keys('en')) {
    const want = placeholders(catalogs.en[k]);
    for (const l of LANGS) if (k in catalogs[l] && placeholders(catalogs[l][k]) !== want) differ.push(`${k}: en {${want}} but ${l} {${placeholders(catalogs[l][k])}}`);
  }
  check(`${side}: each key has the same {placeholders} in every language`, differ);
  const bad = [];
  for (const l of LANGS) for (const [k, v] of Object.entries(catalogs[l])) {
    if (typeof v !== 'string' || !v.trim()) bad.push(`${l} ${k}: empty or not text`);
    if (!/^[a-z][A-Za-z]*(\.[A-Za-z][\w-]*)+$/.test(k)) bad.push(`${l} ${k}: not a dotted key`);
  }
  // One plural convention on both sides: `key.one` and `key.other`, always together.
  for (const k of keys('en')) {
    if (k.endsWith('.one') && !(`${k.slice(0, -4)}.other` in catalogs.en)) bad.push(`${k} without .other`);
    if (k.endsWith('.other') && !(`${k.slice(0, -6)}.one` in catalogs.en)) bad.push(`${k} without .one`);
    if (/_(one|other)$/.test(k)) bad.push(`${k}: plurals are .one and .other`);
  }
  // English shows no Chinese, except where a language is named in its own name.
  for (const [k, v] of Object.entries(catalogs.en)) if (CJK.test(v) && !k.startsWith('lang.')) bad.push(`en ${k}: ${v}`);
  check(`${side}: every value is text, keys are dotted, plurals are complete, English has no Chinese`, bad);
  return catalogs;
}

const webTexts = checkCatalogs('web', join(web, 'i18n'));
const hostTexts = checkCatalogs('host', join(host, 'i18n'));
const sharedDir = join(web, 'i18n', 'shared');
const sharedTexts = checkCatalogs('shared', sharedDir);
test('shared keys occur only in the shared catalog', () => {
  for (const lang of LANGS) for (const key of Object.keys(sharedTexts[lang])) {
    assert.ok(!Object.hasOwn(webTexts[lang], key) && !Object.hasOwn(hostTexts[lang], key), `${lang}: ${key}`);
  }
});

test('each web catalog translates every file manager wire error', () => {
  const wire = JSON.parse(readFileSync(join(repo, 'proto', 'messages.json'), 'utf8'));
  const error = wire.channels['file-manager'].messages.find(({ type }) => type === 'error');
  for (const lang of LANGS) {
    const catalog = JSON.parse(readFileSync(join(web, 'i18n', `${lang}.json`), 'utf8'));
    for (const why of error.fields.why.enum) {
      const key = `files.error.${why}`;
      assert.ok(catalog[key]?.trim(), `${lang} lacks ${key}`);
    }
  }
});

test('the latest language wins when an earlier catalog fetch finishes last', async (test) => {
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.document = { documentElement: {} };
  const saved = new Map();
  globalThis.localStorage = { setItem: (key, value) => saved.set(key, value) };
  const response = (text) => ({ ok: true, json: async () => ({ 'test.label': text }) });
  let finishFetch;
  const pending = new Promise((resolve) => { finishFetch = resolve; });
  test.mock.method(globalThis, 'fetch', async (url) =>
    url.pathname.endsWith('/en.json') ? response('English') : pending);
  const { currentLang, setLanguage, t } = await import('../../web/static/js/i18n.js');
  await setLanguage('en');

  const earlier = setLanguage('zh-Hans', { save: true });
  assert.equal(await setLanguage('en', { save: true }), true);
  finishFetch(response('Earlier choice'));
  assert.equal(await earlier, false);
  assert.equal(currentLang(), 'en');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(saved.get('deskway.lang'), 'en');
  assert.equal(t('test.label'), 'English');
});

test('sizes scale from bytes to terabytes in the chosen language', async (test) => {
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.document = { documentElement: {} };
  test.mock.method(globalThis, 'fetch', async (url) => ({
    ok: true, json: async () => JSON.parse(readFileSync(url, 'utf8')),
  }));
  const { fmtSize, setLanguage } = await import('../../web/static/js/i18n.js');
  assert.equal(await setLanguage('zh-Hant'), true);
  // Whole kilobytes, then three significant digits, as file managers show them.
  for (const [n, text] of [[0, '0 位元組'], [1023, '1,023 位元組'], [1024, '1 KB'], [999 * 1024, '999 KB'], [1000 * 1024, '0.98 MB'],
    [5 * 1024 ** 2, '5.00 MB'], [20 * 1024 ** 3, '20.0 GB'], [476 * 1024 ** 3, '476 GB'], [536870912000, '500 GB'], [3 * 1024 ** 4, '3.00 TB']]) {
    assert.equal(fmtSize(n), text, String(n));
  }
});

// JS with its comments taken out. Strings, template literals and regular expressions are
// kept, so a comment marker inside one is not taken for a comment.
function stripJs(src) {
  let out = '';
  let i = 0;
  let prev = ''; // the last significant character, to tell a regex from a division
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      prev = c;
      continue;
    }
    if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev) || /\b(return|typeof|case)$/.test(out.trimEnd()))) {
      let j = i + 1;
      let cls = false;
      while (j < src.length && src[j] !== '\n' && (cls || src[j] !== '/')) {
        if (src[j] === '\\') j++;
        else if (src[j] === '[') cls = true;
        else if (src[j] === ']') cls = false;
        j++;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      prev = '/';
      continue;
    }
    out += c;
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

// Rust with its comments (nested block comments too) and its `#[cfg(test)] mod tests` part
// taken out. Strings, raw strings and char literals are kept; a lifetime is not a char.
function stripRust(src) {
  src = src.replace(/\r\n/g, '\n');
  const t = src.search(/#\[cfg\(test\)\]\s*\n\s*mod tests\b/);
  if (t >= 0) src = src.slice(0, t);
  let out = '';
  let i = 0;
  const word = (ch) => /[A-Za-z0-9_]/.test(ch || '');
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') {
      let depth = 0;
      while (i < src.length) {
        if (src[i] === '/' && src[i + 1] === '*') { depth++; i += 2; } else if (src[i] === '*' && src[i + 1] === '/') { depth--; i += 2; if (!depth) break; } else i++;
      }
      continue;
    }
    // r"…", r#"…"#, br"…": no escapes inside, ended by a quote and as many hashes.
    if (c === 'r' && (n === '"' || n === '#') && (!word(src[i - 1]) || src[i - 1] === 'b')) {
      let j = i + 1;
      while (src[j] === '#') j++;
      if (src[j] === '"') {
        const end = src.indexOf(`"${'#'.repeat(j - i - 1)}`, j + 1);
        const stop = end < 0 ? src.length : end + 1 + (j - i - 1);
        out += src.slice(i, stop);
        i = stop;
        continue;
      }
    }
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "'") {
      // 'x', '\n', '\u{4e2d}', or a lifetime ('a), which has no closing quote.
      let end = -1;
      if (n === '\\') end = src.indexOf("'", i + 2) + 1;
      else if (src[i + 2] === "'") end = i + 3;
      else if (n && src.codePointAt(i + 1) > 0xffff && src[i + 3] === "'") end = i + 4;
      if (end > 0) { out += src.slice(i, end); i = end; continue; }
    }
    out += c;
    i++;
  }
  return out;
}

const stripCss = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '');
// A page: no <!-- --> comments, and its script and style without their comments.
const stripHtml = (src) => src.replace(/<!--[\s\S]*?-->/g, '')
  .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/g, (m, a, body, z) => a + stripJs(body) + z)
  .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/g, (m, a, body, z) => a + stripCss(body) + z);

const files = (dir, test) => readdirSync(dir, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).filter(test).sort();
const noChinese = (base, label, list) => {
  if (!list.length) check(`${label}: there is code to scan`, ['none found']);
  for (const [file, strip] of list) {
    const code = strip(readFileSync(join(base, file), 'utf8'));
    const found = code.split('\n').map((line) => line.trim()).filter((line) => CJK.test(line)).map((line) => line.slice(0, 120));
    check(`${label}/${file} has no Chinese outside comments`, found);
  }
};

// Every module of the client, wherever it sits under js/.
noChinese(web, 'web', [
  ...files(join(web, 'js'), (f) => f.endsWith('.js')).map((f) => [`js/${f}`, stripJs]),
  ['index.html', stripHtml],
  ['style.css', stripCss],
]);
// Every host source on every platform. `tests.rs` files are test modules of their own.
noChinese(join(host, 'src'), 'host', [
  ...files(join(host, 'src'), (f) => f.endsWith('.rs') && !/(^|\/)tests\.rs$/.test(f)).map((f) => [f, stripRust]),
  ...files(join(host, 'src'), (f) => f.endsWith('.html')).map((f) => [f, stripHtml]),
]);

// Every key some source names: quoted whole, or built from a quoted prefix (`files.kind.${kind}`,
// 'files.' + key, "terminal.{action}" in a Rust format string). Otherwise unused keys pile up.
const namedIn = (text, { prefixes: usePrefixes = true } = {}) => {
  const named = new Set([...text.matchAll(/['"`=,]([a-z][A-Za-z]*(?:\.[A-Za-z][\w-]*)+)['"`,]/g)].map((m) => m[1]));
  const prefixes = [...text.matchAll(/['"`]([a-z][A-Za-z]*(?:\.[A-Za-z][\w-]*)*\.)(?:['"`]\s*\+|\$\{|\{)/g)].map((m) => m[1]);
  return (key) => {
    const base = key.replace(/\.(one|other)$/, '');
    return named.has(key) || named.has(base) || usePrefixes && prefixes.some((prefix) => key.startsWith(prefix));
  };
};
const sourceText = (sources) => sources.map((file) => readFileSync(file, 'utf8')).join('\n');
const unnamed = (catalog, sources) => {
  const named = namedIn(sourceText(sources));
  return Object.keys(catalog).filter((key) => !named(key));
};
const ui = join(host, 'src', 'ui');
const sharedModules = [...new Set([...sourceText(['mod.rs', 'terminal.rs'].map((f) => join(ui, f)))
  .matchAll(/"(\/js\/[^"]+\.js)" =>/g)].map(([, path]) => join(web, path)))];
const sharedSource = sharedModules.map((file) => stripJs(readFileSync(file, 'utf8'))).join('\n');
const knownInShared = namedIn(sharedSource, { prefixes: false });
const directKeys = [...sharedSource.matchAll(/(?:\bt\(\s*|data-i18n=)['"]([a-z][A-Za-z]*(?:\.[A-Za-z][\w-]*)+)['"]/g)]
  .flatMap(([, key]) => Object.hasOwn(sharedTexts.en, key + '.one') ? [key + '.one', key + '.other'] : [key]);
const actionKeys = [...sharedSource.matchAll(/\b(?:actionName|actionTitle)\('([a-z_]+)'/g)]
  .map(([, action]) => `terminal.${action}`);
check('shared modules use shared texts', [...new Set([
  ...[...directKeys, ...actionKeys].filter((key) => !Object.hasOwn(sharedTexts.en, key)),
  ...Object.keys({ ...hostTexts.en, ...webTexts.en }).filter(knownInShared),
])].sort());

// The server's local guide page reads the web catalogs too; the host's examples draw macOS texts.
const webSources = [
  ...files(join(web, 'js'), (f) => f.endsWith('.js') && !f.startsWith('vendor/')).map((f) => join(web, 'js', f)),
  join(web, 'index.html'),
  ...files(join(web, 'local'), (f) => /\.(html|js)$/.test(f)).map((f) => join(web, 'local', f)),
];
const hostSources = [
  ...files(join(host, 'src'), (f) => /\.(rs|js|html)$/.test(f)).map((f) => join(host, 'src', f)),
  ...files(join(host, 'examples'), (f) => f.endsWith('.rs')).map((f) => join(host, 'examples', f)),
];
check('web: every key is named by the client', unnamed(webTexts.en, webSources));
check('host: every key is named by the host', unnamed(hostTexts.en, hostSources));
check('shared: every key is named by a client', unnamed(sharedTexts.en, [...webSources, ...hostSources]));

// The strippers themselves: what they keep and what they drop.
{
  const count = (s) => [...s].filter((ch) => CJK.test(ch)).length;
  const rust = stripRust('let a = "// 中"; // 注释\n/* 注释 /* 嵌套 */ */ let b = r#"中"#; let c = \'"\'; let l: &\'a str = "中";\n#[cfg(test)]\nmod tests { "中" }');
  const html = stripHtml('<!-- 注释 --><p>中</p><script>\n// 注释\nconst a = \'中\'; /* 注释 */\n</script><style>/* 注释 */</style>');
  check('the scanners see strings, not comments or tests', [
    ...(count(rust) === 3 ? [] : [`rust kept ${count(rust)} of 3: ${rust}`]),
    ...(count(html) === 2 ? [] : [`html kept ${count(html)} of 2: ${html}`]),
  ]);
}
