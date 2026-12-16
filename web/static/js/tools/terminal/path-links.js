// xterm asks again on every repaint. Cached lines must answer synchronously, including
// rows without file candidates, or even plain HTTP links blink while output streams.
import { pathLine, terminalCell } from '../../ui/terminal/terminal-interaction.js';
import { pathTokens, resolvePathLink } from '../../ui/terminal/terminal-path.js';

const KEEP_MS = 30_000;
const MAX_LOOKUPS = 4;

export function installPathLinks(term, { resolve, makeLink, context = () => [] }) {
  // The computer's answer for each path: { item } or { error } once it is in.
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
    const entry = known.get(path);
    if (entry && (!entry.at || Date.now() - entry.at < KEEP_MS)) return entry.request;
    const next = {};
    next.request = Promise.resolve().then(() => resolve(path)).then(item => ({ item }), error => ({ error }))
      .then(answer => {
        if (known.get(path) === next) Object.assign(next, { answer, at: Date.now() });
        return answer;
      });
    known.delete(path);
    if (known.size >= 128) known.delete(known.keys().next().value);
    known.set(path, next);
    return next.request;
  }

  // The reading to link, null for none, or undefined while the computer is still asked.
  function settled(word) {
    for (const reading of word.paths) {
      const entry = known.get(reading.path);
      if (!entry?.answer || Date.now() - entry.at >= KEEP_MS) return undefined;
      const { item, error } = entry.answer;
      if (!error) return item ? { ...reading, resolved: item } : null;
      if (error.why !== 'not_found') return null;
    }
    return null;
  }

  const covers = (row, { start, end }) => start.y <= row && row <= end.y;

  const provider = term.registerLinkProvider({ provideLinks(y, done) {
    cancel();
    resetContext();
    const { text, positions, breaks } = pathLine(term, y);
    const span = ({ index, length }) => ({ start: positions[index], end: positions[index + length - 1] });
    const words = [];
    for (const word of pathTokens(text, positions, breaks)) {
      if (!word.paths.some(reading => covers(y, span(reading)))) continue;
      const { start, end } = span(word);
      const hit = pointer?.line === y && start.y * term.cols + start.x <= pointer.cell && pointer.cell <= end.y * term.cols + end.x;
      if (hit) words.unshift(word);
      else if (words.length < MAX_LOOKUPS) words.push(word);
    }
    function answer() {
      const links = new Map();
      for (const word of words) {
        const link = settled(word);
        // Both parts of a broken path read as the same whole.
        if (link && covers(y, span(link))) links.set(link.index, makeLink(link.path, span(link), link));
      }
      done(links.size ? [...links.values()] : undefined);
    }
    const missing = words.filter(word => settled(word) === undefined);
    if (!missing.length) return answer();
    pending = done;
    timer = setTimeout(async () => {
      await Promise.all(missing.slice(0, MAX_LOOKUPS).map(word =>
        resolvePathLink(word, async path => {
          const { item, error } = await lookup(path);
          if (error) throw error;
          return item;
        }).catch(() => null)));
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
