// xterm asks again on every repaint. Cached lines must answer synchronously, including
// rows without file candidates, or even plain HTTP links blink while output streams.
import { logicalLine, terminalCell } from '../../ui/terminal/terminal-interaction.js';
import { pathTokens } from '../../ui/terminal/terminal-path.js';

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

  function lookup(path) {
    if (known.has(path)) return known.get(path);
    const request = resolve(path).catch(() => null).then(item => {
      if (known.get(path) === request) known.set(path, { item, at: Date.now() });
    });
    if (known.size >= 128) known.delete(known.keys().next().value);
    known.set(path, request);
    return request;
  }

  const provider = term.registerLinkProvider({ provideLinks(y, done) {
    cancel();
    resetContext();
    const { text, positions } = logicalLine(term, y);
    const words = [];
    for (const { index, length, path } of pathTokens(text)) {
      const start = positions[index], end = positions[index + length - 1];
      if (start.y > y || end.y < y) continue;
      const cached = known.get(path);
      if (cached?.at && Date.now() - cached.at >= KEEP_MS) known.delete(path);
      const hit = pointer?.line === y && start.y * term.cols + start.x <= pointer.cell && pointer.cell <= end.y * term.cols + end.x;
      if (hit) words.unshift({ path, start, end });
      else if (words.length < MAX_LOOKUPS) words.push({ path, start, end });
    }
    function answer() {
      const links = [];
      for (const { path, start, end } of words) {
        const resolved = known.get(path)?.item;
        if (resolved) links.push(makeLink(path, { start, end }, { path, resolved }));
      }
      done(links.length ? links : undefined);
    }
    const missing = words.filter(({ path }) => !known.get(path)?.at);
    if (!missing.length) return answer();
    pending = done;
    timer = setTimeout(async () => {
      await Promise.all(missing.slice(0, MAX_LOOKUPS).map(({ path }) => lookup(path)));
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
