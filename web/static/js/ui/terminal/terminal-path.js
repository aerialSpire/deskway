// Shared by selection, right press and touch.
export const terminalPathActions = [
  ['open', 'files.open'],
  ['preview', 'files.preview'],
  ['download', 'files.download'],
  ['reveal', 'terminal.pathReveal'],
];

// A path as it is typed into a shell: quoted when it has a space.
export const typedPath = (path) => path.includes(' ') ? `"${path}"` : path;

const unquote = value => value.trim().replace(/^["'\x60([{<]+|["'\x60)\]}>.,;:!?]+$/g, '');

export function terminalPath(value) {
  const path = unquote(value);
  if (!path || path.length > 2048 || Array.from(path).length > 1024
      || /[\u0000-\u001f\u007f-\u009f]/u.test(path) || /^[a-z][a-z\d+.-]*:\/\//i.test(path)) return null;
  return /[/\\]/.test(path) ? path : null;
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

// Keep source offsets separate from decoded paths, including on wrapped lines.
export function* pathTokens(text) {
  for (const match of text.matchAll(/"[^"]+"|'[^']+'|\x60[^\x60]+\x60|\((?:[a-z]:[\\/]|[.~]?\/)[^()\r\n]+\)|\S+/gi)) {
    const word = match[0];
    const raw = unquote(word.replace(/^.*?\]\((?=[a-z]:[\\/]|[.~]?\/)/i, ''));
    const path = /^file:\/\//i.test(raw) ? fileTarget(raw) : terminalPath(raw);
    if (path) yield { path, word, index: match.index + word.indexOf(raw), length: raw.length };
  }
}
