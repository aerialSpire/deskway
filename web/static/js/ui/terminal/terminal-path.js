// Shared by selection, right press and touch.
export const terminalPathActions = [
  ['open', 'files.open'],
  ['preview', 'files.preview'],
  ['download', 'files.download'],
  ['reveal', 'terminal.pathReveal'],
];

// A path as it is typed into a shell: quoted when it has a space.
export const typedPath = (path) => path.includes(' ') ? `"${path}"` : path;

// Drop prose delimiters while keeping parentheses, ASCII or full width, in filenames and URLs.
export function trimClosingParens(value) {
  for (const [open, close] of [['(', ')'], ['\uff08', '\uff09']]) {
    let excess = value.split(close).length - value.split(open).length;
    while (excess-- > 0 && value.endsWith(close)) value = value.slice(0, -1);
  }
  return value;
}

const unquote = value => trimClosingParens(value.trim()
  .replace(/^["'\x60([{<\u300c\u300e\u3010\u300a]+|["'\x60\]}>.,;:!?\u300d\u300f\u3011\u300b\uff0c\u3002\uff1b\uff1a\uff01\uff1f\u3001\u300c\u300e\u3010\u300a]+$/gu, ''));

export function terminalPath(value) {
  const path = unquote(value).replace(/:\d+(?::\d+)?$/, '');
  if (!path || path.length > 2048 || Array.from(path).length > 1024
      || /[\u0000-\u001f\u007f-\u009f]/u.test(path) || /^(?![a-z]:[\\/])[a-z][a-z\d+.-]*:/i.test(path)) return null;
  // A bare filename is a candidate, never evidence that a file exists.
  return /[/\\]/.test(path) || /^[\p{L}\p{N}_.() -]+\.[a-z][a-z\d]{0,11}$/iu.test(path) ? path : null;
}

// An OSC 8 label can differ from the destination. Resolve files on the terminal
// computer, never by navigating the controller to a file: URL.
export function fileTarget(value) {
  if (/^file:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.hostname) return null;
      value = decodeURIComponent(url.pathname).replace(/^\/(?=[A-Za-z]:\/)/, '');
    } catch { return null; }
  } else if (!/^(?:[A-Za-z]:[\\/]|(?:~|\.{1,2})?\/)/.test(value)) return null;
  return terminalPath(value);
}

const markdown = /\[[^\]\r\n]*\]\((?:[^()\r\n]|\([^()\r\n]*\))+\)/;
const quoted = /"[^"]+"|'[^']+'|\x60[^\x60]+\x60/;
const enclosed = /\((?:[a-z]:[\\/]|\/|(?:~|\.{1,2})[\\/])(?:[^()\r\n]|\([^()\r\n]*\))*\)/;
// Unquoted absolute paths may contain spaces. Stop before another path.
const absolute = /(?:[a-z]:[\\/]|\/)(?:[^\s"<>|]| (?![a-z]:|[.~]?[\\/]))+?\.[a-z][a-z\d]{0,11}(?::\d+(?::\d+)?)?(?=\s|$)/;
// Chinese prose puts a path right after its punctuation, without a space: "保存在：C:\a.png". Other words end
// where such a path starts.
const word = /\S+?(?=(?<=[\uff1a\uff0c\u3002\uff1b\u3001\uff01\uff1f\u300c\u300e\u3010\u300a\uff08])(?:[a-z]:[\\/]|~[\\/]|\/)|\s|$)/;
const tokens = new RegExp([markdown, quoted, enclosed, absolute, word].map(pattern => pattern.source).join('|'), 'giu');
// An unquoted absolute path that runs to the end of its line, spaces included.
const toLineEnd = /^(?:[a-z]:[\\/]|~[\\/]|\/)(?:[^\s"<>|]| (?![a-z]:|[.~]?[\\/]))*$/i;

function reading(raw, index) {
  const path = /^file:\/\//i.test(raw) ? fileTarget(raw) : terminalPath(raw);
  return path && { path, index, length: raw.length };
}

// A table can wrap both columns independently. Keep two separate hit areas so
// the intervening description never becomes part of the link.
function* tablePaths(text, positions) {
  for (let i = 1, start = 0; i < text.length; i++) {
    if (positions[i].y === positions[i - 1].y) continue;
    const row = text.slice(start, i).trimEnd();
    const end = start + row.length;
    start = i;
    const head = /\S {2,}(\S+(?: \S+)* \()((?:[a-z]:[\\/]|\/)[^\s()]+)$/i.exec(row);
    if (!head) continue;
    const first = end - head[2].length;
    const column = positions[first - head[1].length].x;
    let next = i;
    while (next < text.length && positions[next].y === positions[i].y && positions[next].x < column) next++;
    if (positions[next]?.y !== positions[i].y || positions[next].x !== column || !/\S {2,}$/.test(text.slice(i, next))) continue;
    const tail = /^([^\s()\\/]+\.[a-z][a-z\d]{0,11})\)/i.exec(text.slice(next));
    if (!tail || positions[next + tail[1].length].y !== positions[i].y) continue;
    const path = terminalPath(head[2] + tail[1]);
    if (!path) continue;
    for (const [index, word] of [[first, head[2]], [next, tail[1]]]) {
      const part = { path, index, length: word.length };
      yield { ...part, paths: [part], word };
    }
  }
}

// Each path in `text` with its readings, most likely first, and the word as shown.
// `breaks` are where a program broke the text onto its next row: a word that
// crosses them is read whole first, then as shorter runs of its parts. A path
// can also span soft wraps. Try removing their padding only if the original
// spelling was not found.
// Offsets stay those of the source text.
export function* pathTokens(text, positions, breaks = []) {
  const table = positions ? [...tablePaths(text, positions)] : [];
  yield* table;
  for (const match of text.matchAll(tokens)) {
    const word = match[0];
    if (table.some(part => match.index < part.index + part.length && match.index + word.length > part.index)) continue;
    const target = word.replace(/^\[[^\]]*\]\(/, '');
    const raw = unquote(target);
    const index = match.index + word.length - target.length + target.indexOf(raw);
    const whole = reading(raw, index);
    const paths = whole ? [whole] : [];
    if (positions && target.startsWith('(') && whole?.path === raw && raw.includes(' ')) {
      const compact = raw.replace(/ +/g, (gap, offset) =>
        positions[index + offset - 1].y !== positions[index + offset + gap.length].y ? '' : gap);
      if (compact !== raw) paths.push({ ...whole, path: compact });
    }
    const inside = breaks.filter(at => at > index && at < index + raw.length);
    if (inside.length) {
      const parts = [index, ...inside].map((at, i, all) => [at, all[i + 1] ?? index + raw.length]);
      const run = (first, last) => {
        const source = text.slice(parts[first][0], parts[last][1]);
        const value = unquote(source);
        return reading(value, parts[first][0] + source.indexOf(value));
      };
      for (const [k, [from, to]] of parts.entries()) {
        const readings = [...paths];
        for (let size = parts.length - 1; size > 0; size--) {
          for (let first = Math.max(0, k - size + 1); first <= Math.min(k, parts.length - size); first++) {
            const found = run(first, first + size - 1);
            if (found && !readings.some(({ path }) => path === found.path)) readings.push(found);
          }
        }
        if (readings.length) yield { ...readings.at(-1), paths: readings, word: text.slice(from, to) };
      }
      continue;
    }
    if (!whole) continue;
    if (target === raw) {
      const end = breaks.find(at => at > index) ?? text.length;
      const rest = unquote(text.slice(index, end));
      if (rest.length > raw.length && toLineEnd.test(rest)) paths.push(reading(rest, index));
    }
    // The sentence may go on right after the path: "C:\a.png，请查看". Its punctuation ends the next reading.
    const prose = raw.search(/[\uff0c\u3002\uff1b\uff01\uff1f\u3001\u300c\u300d\u300e\u300f\u3010\u3011\u300a\u300b]/u);
    if (prose > 0) paths.push(reading(unquote(raw.slice(0, prose)), index));
    yield { ...whole, paths: paths.filter(Boolean), word };
  }
}

// The first reading the computer has, trying the next only while one is missing.
export async function resolvePathLink(word, resolve) {
  const paths = word.paths ?? [word];
  for (const [i, reading] of paths.entries()) {
    try {
      return { ...reading, resolved: await resolve(reading.path) };
    } catch (error) {
      if (i === paths.length - 1 || error.why !== 'not_found') throw error;
    }
  }
}
