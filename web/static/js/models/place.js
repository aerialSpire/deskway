// Where the person is in the workspace: which tool, which computer (null for all of them) and, per tool and computer,
// what it showed there. Pure: the page follows what comes out of here. One rule decides the computer
// (docs/design.md, Places): a tool chosen by hand, or the layout switched, shows all computers; only an entry that
// carries a computer narrows to it, and only a named target (a folder, a terminal, a screen) opens content.
export const TOOLS = Object.freeze(['terminal', 'desktop', 'files', 'ai']);

// The tools that show a computer, one of them the one a computer's card opens: the last of them gone to, else its desktop.
const COMPUTER_TOOLS = Object.freeze(['desktop', 'terminal', 'files']);

export const firstPlace = () => ({ tool: 'terminal', computer: null, at: {}, last: 'desktop' });

// Where the place is kept, in this browser, for each account.
export const placeKey = (account) => 'deskway.terminals.' + account;

const isPlace = (value) => value && TOOLS.includes(value.tool) && typeof value.at === 'object'
  && (value.computer === null || typeof value.computer === 'string');

// What was saved, or a fresh start when it is missing or of another shape.
export function restorePlace(saved) {
  const first = firstPlace();
  if (!isPlace(saved)) return first;
  return { tool: saved.tool, computer: saved.computer, at: saved.at, last: COMPUTER_TOOLS.includes(saved.last) ? saved.last : first.last };
}

// The computer the tools show, or null for all of them.
export const scopeOf = (place) => place.computer;
export const placeAt = (place, tool, computer) => place.at[tool]?.[computer];

export function movePlace(place, move) {
  const next = moved(place, move);
  const went = (move.type === 'tool' || move.type === 'open') && COMPUTER_TOOLS.includes(next.tool) && next.last !== next.tool;
  return went ? { ...next, last: next.tool } : next;
}

function moved(place, move) {
  const { type, tool = place.tool, computer, at } = move;
  switch (type) {
    // A tool chosen by hand: all computers, its list.
    case 'tool': return place.tool === tool && place.computer === null ? place : { ...place, tool, computer: null };
    // A computer chosen in the tool. In Files that shows what it holds (its drives); a folder shows once one is opened.
    case 'computer': return { ...place, computer,
      at: place.tool === 'files' && placeAt(place, 'files', computer) !== undefined ? remember(place.at, 'files', computer, undefined) : place.at };
    case 'all': return place.computer === null ? place : { ...place, computer: null };
    // An entry carrying a computer, and maybe what to show there.
    case 'open': return { ...place, tool, computer, at: at === undefined ? place.at : remember(place.at, tool, computer, at) };
    case 'at': return same(placeAt(place, tool, computer), at) ? place : { ...place, at: remember(place.at, tool, computer, at) };
    // Computers that left the account take their memory with them.
    case 'computers': {
      const known = new Set(move.ids);
      const gone = place.computer !== null && !known.has(place.computer);
      const kept = Object.fromEntries(Object.entries(place.at).map(([name, places]) => [name,
        Object.fromEntries(Object.entries(places).filter(([id]) => known.has(id)))]));
      const same = !gone && JSON.stringify(kept) === JSON.stringify(place.at);
      return same ? place : { ...place, computer: gone ? null : place.computer, at: kept };
    }
    default: throw new Error(`unknown move: ${type}`);
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const remember = (at, tool, computer, value) => ({ ...at, [tool]: { ...at[tool], [computer]: value } });

// The page owns browser history. Here both Back sources ask for the same
// destination after transient controls have had their turn. An omitted filter
// keeps the live subset, null means all computers.
export function workspaceTransition({ place, entry, portrait, shows, fromPage, mounting, atEntry }, event) {
  const type = event?.type ?? 'restore';
  const back = type === 'back';
  // A desktop shortcut visits a tool on this computer. Keep the desktop's own way back to its opening page.
  if (back && atEntry && entry?.fromDesktop) {
    const move = { type: 'open', tool: 'desktop', computer: place.computer, windowChecked: true };
    return { place: movePlace(place, move), move, entry: entry.previous, filter: null };
  }
  if (back && (atEntry || !portrait || place.tool === 'terminal' || place.computer === null)) return { leave: true };
  const move = back || type === 'layout' ? { type: 'all' } : event;
  const next = move ? movePlace(place, move) : place;
  const terminalList = (portrait || event?.fromDesktop) && next.tool === 'terminal' && event?.at === undefined;
  const origin = (fromPage || event?.fromDesktop) && move ? { tool: next.tool, computer: next.computer,
    ...(event.fromDesktop && { fromDesktop: true, previous: entry }),
    view: next.tool !== 'terminal' ? 'tool' : move.at === undefined ? 'list' : 'terminal' } : undefined;
  const list = next.tool === 'terminal' && (place.tool !== next.tool || place.computer !== next.computer);
  const result = { place: next, entry: origin, move, list };
  switch (type) {
    case 'at': case 'computers': return { ...result, entry };
    case 'layout': case 'tool': return { ...result, filter: null, list: true };
    case 'restore': return { ...result, filter: terminalList ? next.computer : null };
    case 'open':
      if (terminalList) return { ...result, filter: next.computer, list: true };
      if (mounting || place.tool !== next.tool || !shows(next.computer)) return { ...result, filter: null };
      break;
  }
  return result;
}
