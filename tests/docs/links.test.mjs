// Every relative link and image in the repository's Markdown resolves: the file or folder exists,
// and a #fragment into a Markdown file names one of its headings or <a name> anchors.
// Anchors follow GitHub's rules, so the links work on github.com and on the website.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const files = execFileSync('git', ['ls-files', '-z', '--', '*.md'], { cwd: root, encoding: 'utf8' })
  .split('\0').filter(Boolean);

// Text outside fenced code blocks and inline code, where links are live.
function liveText(source) {
  return source.replace(/\r\n/g, '\n')
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, '')
    .replace(/(`+)(?!`)[\s\S]*?\1/g, '');
}

// GitHub's heading anchors: link targets dropped, lower case, punctuation removed except - and _,
// spaces as -. A repeated anchor gets -1, -2 and so on.
function anchors(source) {
  const ids = new Set();
  const text = source.replace(/\r\n/g, '\n').replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, '');
  for (const [, id] of text.matchAll(/<a\s+(?:name|id)=["']([^"']+)["']/gi)) ids.add(id);
  for (const [, heading] of text.matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)[ \t#]*$/gm)) {
    const base = heading
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
      .replace(/ /g, '-');
    let id = base;
    for (let n = 1; ids.has(id); n++) id = `${base}-${n}`;
    ids.add(id);
  }
  return ids;
}

function links(source) {
  const text = liveText(source);
  return [
    ...Array.from(text.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/g), ([, url]) => url),
    ...Array.from(text.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/gm), ([, url]) => url),
    ...Array.from(text.matchAll(/\b(?:href|src)=["']([^"']+)["']/g), ([, url]) => url),
  ];
}

const anchorCache = new Map();
const anchorsOf = (file) => {
  if (!anchorCache.has(file)) anchorCache.set(file, anchors(readFileSync(join(root, file), 'utf8')));
  return anchorCache.get(file);
};

test('Markdown links and anchors resolve', () => {
  const broken = [];
  for (const file of files) {
    for (const url of links(readFileSync(join(root, file), 'utf8'))) {
      if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(url)) continue;
      const [path, fragment] = url.split('#', 2);
      let target = file;
      if (path) {
        target = normalize(join(dirname(file), decodeURIComponent(path.split('?')[0]))).split(sep).join('/');
        if (relative(root, join(root, target)).startsWith('..') || !existsSync(join(root, target))) {
          broken.push(`${file}: ${url} (no such file)`);
          continue;
        }
      }
      if (fragment && target.endsWith('.md') && !anchorsOf(target).has(decodeURIComponent(fragment))) {
        broken.push(`${file}: ${url} (no such anchor in ${target})`);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test('protocol and self-hosting guides describe the installed protocol version', () => {
  const { protocol_version: version } = JSON.parse(readFileSync(join(root, 'proto/version.json'), 'utf8'));
  for (const [directory, label] of [['docs', 'Protocol'], ['docs/zh-Hans', '版本'], ['docs/zh-Hant', '版本為']]) {
    const guide = readFileSync(join(root, directory, 'protocol.md'), 'utf8');
    assert.match(guide, new RegExp(label + ' ' + version + '\\b'), directory);
    const hosting = readFileSync(join(root, directory, 'self-hosting.md'), 'utf8');
    assert.doesNotMatch(hosting, /(?:Protocol|協定|协议) \d+ (?:requires|要求)/, directory);
  }
});
