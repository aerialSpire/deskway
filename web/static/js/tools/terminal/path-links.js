// Resolve only candidates on the hovered visual row. Keep the cache local to this pane.
// The shared file opener decides between a native launch, preview and folder navigation.
import { logicalLine } from '../../ui/terminal/terminal-interaction.js';
import { pathTokens } from '../../ui/terminal/terminal-path.js';

const WAIT_MS = 150;
const KEEP_MS = 30_000;
const MOST = 4;

export function installPathLinks(term, { resolve, makeLink }) {
  const known = new Map();
  let asked = 0;
  function lookup(text) {
    const kept = known.get(text);
    if (kept && (kept.then || Date.now() - kept.at < KEEP_MS)) return Promise.resolve(kept);
    const pending = resolve(text).then((item) => ({ at: Date.now(), item }), () => ({ at: Date.now(), item: null }));
    if (known.size >= 128) known.delete(known.keys().next().value);
    known.set(text, pending);
    void pending.then(found => { if (known.get(text) === pending) known.set(text, found); });
    return pending;
  }
  const provider = term.registerLinkProvider({ provideLinks: async (y, done) => {
    const mine = ++asked;
    await new Promise((resolved) => setTimeout(resolved, WAIT_MS));
    if (mine !== asked) { done(undefined); return; }
    const { text, positions } = logicalLine(term, y);
    const words = [...pathTokens(text)].filter(({ index, length }) =>
      positions[index].y <= y && positions[index + length - 1].y >= y).slice(0, MOST);
    const found = await Promise.all(words.map(async word => ({ ...word, item: (await lookup(word.path)).item })));
    const links = found.filter(({ item }) => item).map(({ index, length, path, item }) => {
      const start = positions[index], end = positions[index + length - 1];
      return makeLink(path, { start, end }, { path, resolved: item });
    });
    done(links.length ? links : undefined);
  } });
  return { dispose: () => provider.dispose() };
}
