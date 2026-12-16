// Shared by selection, right press and touch.
export const terminalPathActions = [
  ['open', 'files.open'],
  ['preview', 'files.preview'],
  ['download', 'files.download'],
  ['reveal', 'terminal.pathReveal'],
];

// A path as it is typed into a shell: quoted when it has a space.
export const typedPath = (path) => path.includes(' ') ? `"${path}"` : path;

// Drop prose delimiters while keeping parentheses in filenames and URLs.
export function trimClosingParens(value) {
  let excess = value.split(')').length - value.split('(').length;
  while (excess-- > 0 && value.endsWith(')')) value = value.slice(0, -1);
  return value;
}

const unquote = value => trimClosingParens(value.trim().replace(/^["'\x60([{<]+|["'\x60\]}>.,;:!?]+$/g, ''));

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
const parenthesized = /\((?:[a-z]:[\\/]|\/|(?:~|\.{1,2})[\\/])(?:[^()\r\n]|\([^()\r\n]*\))*/;
export const unfinishedPath = new RegExp(parenthesized.source + '$', 'i');
const enclosed = new RegExp(parenthesized.source + '\\)');
// Unquoted absolute paths may contain spaces. Stop before another path.
const absolute = /(?:[a-z]:[\\/]|\/)(?:[^\s"<>|]| (?![a-z]:|[.~]?[\\/]))+?\.[a-z][a-z\d]{0,11}(?::\d+(?::\d+)?)?(?=\s|$)/;
const tokens = new RegExp([markdown, quoted, enclosed, absolute, /\S+/].map(pattern => pattern.source).join('|'), 'gi');

// Keep source offsets separate from decoded paths, including on wrapped lines.
export function* pathTokens(text, positions) {
  for (const match of text.matchAll(tokens)) {
    const word = match[0];
    const target = word.replace(/^\[[^\]]*\]\(/, '');
    const raw = unquote(target);
    const path = /^file:\/\//i.test(raw) ? fileTarget(raw) : terminalPath(raw);
    if (!path) continue;
    const index = match.index + word.length - target.length + target.indexOf(raw);
    // TUI padding on a soft wrap looks like spaces in a filename. Keep the
    // literal spelling first and only consider gaps at physical row breaks.
    let joined;
    if (positions && target.startsWith('(') && path === raw && path.includes(' ')) {
      const compact = path.replace(/ +/g, (gap, offset) =>
        positions[index + offset - 1].y !== positions[index + offset + gap.length].y ? '' : gap);
      if (compact !== path) joined = compact;
    }
    yield { path, word, index, length: raw.length, joined };
  }
}

export async function resolvePathLink({ path, joined }, resolve) {
  try {
    return { path, resolved: await resolve(path) };
  } catch (error) {
    if (!joined || error.why !== 'not_found') throw error;
    return { path: joined, resolved: await resolve(joined) };
  }
}
