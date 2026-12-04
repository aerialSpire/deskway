export function paneTitle(row, mode, home, windows) {
  if (row?.custom_name) return { text: row.custom_name };
  if (mode !== 'cwd') return { text: row?.title ?? '' };
  if (!row?.cwd) return { text: '' };

  const native = (path) => windows ? path.replaceAll('/', '\\') : path;
  const compare = (path) => windows ? path.toLowerCase() : path;
  const path = native(row.cwd);
  const separator = windows ? '\\' : '/';
  let root = native(home ?? '');
  while (root.endsWith(separator) && root.length > 1) root = root.slice(0, -1);
  const prefix = root.endsWith(separator) ? root : root + separator;
  let text = path;
  if (root && (compare(path) === compare(root) || compare(path) === compare(prefix))) text = '~';
  else if (root && compare(path).startsWith(compare(prefix))) text = '~' + separator + path.slice(prefix.length);
  return { text, path };
}

export function fitDirectory(path, width, measure) {
  if (measure(path) <= width) return path;
  const chars = Array.from(path);
  let suffix = '';
  for (let i = chars.length - 1; i >= 0; i--) {
    const candidate = chars[i] + suffix;
    if (measure('…' + candidate) > width) break;
    suffix = candidate;
  }
  return '…' + suffix;
}

export function terminalName(text) {
  const clean = text.replace(/\p{Cc}/gu, '').replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
  return Array.from(clean).slice(0, 64).join('').replace(/\p{White_Space}+$/u, '');
}
