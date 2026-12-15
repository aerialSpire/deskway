const encoder = new TextEncoder();

export function terminalUrl(value) {
  if (!/^https?:\/\/[^/\\?#]/i.test(value) || /[\u0000-\u0020\u007f-\u009f]/u.test(value) || encoder.encode(value).length > 4096) return null;
  if (value.slice(value.indexOf('://') + 3).split(/[/?#]/, 1)[0].match(/[@\\]/)) return null;
  try {
    const url = new URL(value);
    if (url.hostname && !url.username && !url.password) return url;
  } catch { /* invalid URI */ }
  return null;
}

function logicalLine(term, y) {
  const buffer = term.buffer.active;
  let first = y - 1;
  // Include a wrapped logical line through the approved URL bound.
  while (first > 0 && y - first < 64 && buffer.getLine(first)?.isWrapped) first--;
  let text = '';
  const positions = [];
  for (let row = first; row < buffer.length && row < first + 64 && text.length <= 4096; row++) {
    const line = buffer.getLine(row);
    if (!line || (row !== first && !line.isWrapped)) break;
    for (let col = 0; col < line.length; col++) {
      const cell = line.getCell(col);
      if (!cell?.getWidth()) continue;
      const chars = cell.getChars() || ' ';
      text += chars;
      for (let i = 0; i < chars.length; i++) positions.push({ x: col + 1, y: row + 1 });
    }
  }
  return { text, positions };
}

function links(term, y, activate, hoverHandlers) {
  const { text, positions } = logicalLine(term, y);
  const found = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    let value = match[0].replace(/[.,;!?]+$/, '');
    let excess = value.split(')').length - value.split('(').length;
    while (excess-- > 0 && value.endsWith(')')) value = value.slice(0, -1);
    const url = terminalUrl(value);
    if (!url) continue;
    const start = positions[match.index];
    const end = positions[match.index + value.length - 1];
    if (start.y <= y && y <= end.y) found.push({
      text: value, range: { start, end }, activate: (event) => activate(event, url, value), ...hoverHandlers,
    });
  }
  return found;
}

export function installTerminalLinks(term, activate) {
  const previous = term.options.linkHandler;
  let hovered = false;
  const hoverHandlers = {
    hover: (_event, value) => { hovered = terminalUrl(value) !== null; },
    leave: () => { hovered = false; },
  };
  const handler = {
    ...hoverHandlers,
    activate: (event, value) => {
      const url = terminalUrl(value);
      if (url) activate(event, url, value);
    },
  };
  term.options.linkHandler = handler;
  const provider = term.registerLinkProvider({ provideLinks: (line, done) => done(links(term, line, activate, hoverHandlers)) });
  return {
    get hasHoveredLink() { return hovered; },
    dispose() {
      provider.dispose();
      if (term.options.linkHandler === handler) term.options.linkHandler = previous;
    },
  };
}
