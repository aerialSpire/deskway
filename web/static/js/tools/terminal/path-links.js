// xterm asks again on every repaint. Cached lines must answer synchronously, including
// rows without file candidates, or even plain HTTP links blink while output streams.
import { pathLine, terminalCell } from '../../ui/terminal/terminal-interaction.js';
import { pathTokens, resolvePathLink } from '../../ui/terminal/terminal-path.js';

const KEEP_MS = 30_000;
const MAX_LOOKUPS = 4;

export function installPathLinks(term, { resolve, makeLink, context = () => [] }) {
  const known = new Map();
  let attachment, cwd, timer, pending, pointer, disposed;
  const track = event => { pointer = terminalCell(term, event.clientX, event.clientY); };
  term.element?.addEventListener('mousemove', track, true);

  function resetContext() {
    const [next, directory] = context();
    if (next !== attachment || cwd !== directory) {
      known.clear();
      attachment = next;
      cwd = directory;
    }
  }

  function cancel() {
    clearTimeout(timer);
    pending?.(undefined);
    pending = undefined;
  }

  function lookup(word) {
    const { key } = word;
    if (known.has(key)) return known.get(key);
    const request = resolvePathLink(word, resolve).catch(() => null).then(item => {
      if (known.get(key) === request) known.set(key, { item, at: Date.now() });
    });
    if (known.size >= 128) known.delete(known.keys().next().value);
    known.set(key, request);
    return request;
  }

  const provider = term.registerLinkProvider({ provideLinks(y, done) {
    cancel();
    resetContext();
    const { text, positions } = pathLine(term, y);
    const words = [];
    for (const { index, length, path, joined } of pathTokens(text, positions)) {
      const start = positions[index], end = positions[index + length - 1];
      if (start.y > y || end.y < y) continue;
      const key = joined ? path + '\0' + joined : path;
      const cached = known.get(key);
      if (cached?.at && Date.now() - cached.at >= KEEP_MS) known.delete(key);
      const hit = pointer?.line === y && start.y * term.cols + start.x <= pointer.cell && pointer.cell <= end.y * term.cols + end.x;
      const word = { key, path, joined, start, end };
      if (hit) words.unshift(word);
      else if (words.length < MAX_LOOKUPS) words.push(word);
    }
    function answer() {
      const links = [];
      for (const { key, start, end } of words) {
        const link = known.get(key)?.item;
        if (link?.resolved) links.push(makeLink(link.path, { start, end }, link));
      }
      done(links.length ? links : undefined);
    }
    const missing = words.filter(({ key }) => !known.get(key)?.at);
    if (!missing.length) return answer();
    pending = done;
    timer = setTimeout(async () => {
      await Promise.all(missing.slice(0, MAX_LOOKUPS).map(lookup));
      if (disposed || pending !== done) return;
      pending = undefined;
      resetContext();
      answer();
    }, 80);
  } });
  return { dispose() {
    disposed = true;
    cancel();
    known.clear();
    term.element?.removeEventListener('mousemove', track, true);
    provider.dispose();
  } };
}
