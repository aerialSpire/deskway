// Paths in a terminal's output become links once the computer has found them: a file opens its preview, a folder
// opens in Files, both in the layer. Looked up when the pointer rests on a line, a few at a time, and remembered a
// while; a press on a link only follows what was found.
//
// Public surface: installPathLinks(term, { resolve(text), open(text, item) }) → { dispose() }.
import { logicalLine } from '../../ui/terminal/terminal-interaction.js';
import { terminalPath } from '../../ui/terminal/terminal-path.js';

const WAIT_MS = 150;
const KEEP_MS = 30_000;
const MOST = 4;

export function installPathLinks(term, { resolve, open }) {
  const known = new Map();
  let asked = 0;
  function lookup(text) {
    const kept = known.get(text);
    if (kept && (kept.then || Date.now() - kept.at < KEEP_MS)) return Promise.resolve(kept);
    const pending = resolve(text).then((item) => ({ at: Date.now(), item }), () => ({ at: Date.now(), item: null }));
    known.set(text, pending);
    void pending.then((found) => known.set(text, found));
    return pending;
  }
  const provider = term.registerLinkProvider({ provideLinks: async (y, done) => {
    const mine = ++asked;
    await new Promise((resolved) => setTimeout(resolved, WAIT_MS));
    if (mine !== asked) { done(undefined); return; }
    const { text, positions } = logicalLine(term, y);
    const words = [...text.matchAll(/\S+/g)].map(({ 0: word, index }) => ({ word, index, path: terminalPath(word) }))
      .filter(({ path }) => path).slice(0, MOST);
    const found = await Promise.all(words.map(async (word) => ({ ...word, item: (await lookup(word.path)).item })));
    const links = found.filter(({ item }) => item).flatMap(({ word, index, path, item }) => {
      const at = index + word.indexOf(path);
      const start = positions[at], end = positions[at + path.length - 1];
      if (!start || !end || y < start.y || end.y < y) return [];
      return [{ text: path, range: { start, end }, decorations: { underline: true, pointerCursor: true },
        activate: (event) => { if (event.button === 0) open(path, item); } }];
    });
    done(links.length ? links : undefined);
  } });
  return { dispose: () => provider.dispose() };
}
