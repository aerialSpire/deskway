// Where the person is in the workspace: which tool, and which computer or all of them. The two are chosen apart, and
// every tool remembers what it last showed on each computer. Pure: the page follows what comes out of here.
export const TOOLS = Object.freeze(['terminal', 'desktop', 'files', 'ai']);

// The tools that show a computer, one of them the one a computer's card opens: the last of them gone to, else its desktop.
const COMPUTER_TOOLS = Object.freeze(['desktop', 'terminal', 'files']);

export const firstPlace = () => ({ tool: 'terminal', computer: null, all: { terminal: true, desktop: false, files: false, ai: true }, at: {},
  last: 'desktop' });

// Where the place is kept, in this browser, for each account.
export const placeKey = (account) => 'deskway.terminals.' + account;

const isPlace = (value) => value && TOOLS.includes(value.tool) && typeof value.all === 'object' && typeof value.at === 'object'
  && (value.computer === null || typeof value.computer === 'string');

// What was saved, or a fresh start when it is missing or of another shape.
export function restorePlace(saved) {
  const first = firstPlace();
  if (!isPlace(saved)) return first;
  return { tool: saved.tool, computer: saved.computer, all: Object.fromEntries(TOOLS.map((tool) => [tool, saved.all[tool] ?? first.all[tool]])), at: saved.at,
    last: COMPUTER_TOOLS.includes(saved.last) ? saved.last : first.last };
}

// The computer a tool shows, or null for all of them.
export const scopeOf = (place, tool = place.tool) => (place.all[tool] ? null : place.computer);
export const placeAt = (place, tool, computer) => place.at[tool]?.[computer];

export function movePlace(place, move) {
  const next = moved(place, move);
  const went = (move.type === 'tool' || move.type === 'open') && COMPUTER_TOOLS.includes(next.tool) && next.last !== next.tool;
  return went ? { ...next, last: next.tool } : next;
}

function moved(place, move) {
  const { type, tool = place.tool, computer, at } = move;
  switch (type) {
    // The computer stays. Without one, a tool that shows a single computer starts with all of them.
    case 'tool': return place.tool === tool ? place : { ...place, tool };
    // In Files a computer chosen shows what it holds (its drives); a folder shows once one is opened.
    case 'computer': return { ...place, computer, all: { ...place.all, [place.tool]: false },
      at: place.tool === 'files' && placeAt(place, 'files', computer) !== undefined ? remember(place.at, 'files', computer, undefined) : place.at };
    case 'all': return place.all[place.tool] ? place : { ...place, all: { ...place.all, [place.tool]: true } };
    // Something in a tool that shows all computers was chosen: its computer is the current one for the other tools.
    // A tool showing one computer keeps it, whatever else stands in its tabs.
    case 'focus': return !place.all[place.tool] || place.computer === computer ? place : { ...place, computer };
    // Something named: the tool, its computer and what to show there.
    case 'open': return {
      ...place, tool, computer, all: { ...place.all, [tool]: place.all[tool] && (tool === 'terminal' || tool === 'ai') },
      at: at === undefined ? place.at : remember(place.at, tool, computer, at),
    };
    case 'at': return same(placeAt(place, tool, computer), at) ? place : { ...place, at: remember(place.at, tool, computer, at) };
    // Computers that left the account take their memory with them.
    case 'computers': {
      const known = new Set(move.ids);
      const gone = place.computer !== null && !known.has(place.computer);
      const kept = Object.fromEntries(Object.entries(place.at).map(([tool, places]) => [tool,
        Object.fromEntries(Object.entries(places).filter(([id]) => known.has(id)))]));
      const same = !gone && JSON.stringify(kept) === JSON.stringify(place.at);
      return same ? place : { ...place, computer: gone ? null : place.computer, at: kept };
    }
    default: throw new Error(`unknown move: ${type}`);
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const remember = (at, tool, computer, value) => ({ ...at, [tool]: { ...at[tool], [computer]: value } });
