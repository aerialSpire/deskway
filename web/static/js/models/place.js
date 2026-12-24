// Where the person is in the workspace: which tool, which computer (null for all of them) and, per tool and computer,
// what it showed there. Pure: the page follows what comes out of here. One rule decides the computer
// (docs/design.md, Places): a tool chosen by hand, or the layout switched, shows all computers; only an entry that
// carries a computer narrows to it, and only a named target (a folder, a terminal, a screen) opens content.
export const TOOLS = Object.freeze(['terminal', 'desktop', 'files']);

// The workspace remembers the last tool used on a computer.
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

// A view opened over the tool in use that is no place itself, such as a device's apps: the place stays, and Back from
// there returns to what showed.
export const visitOver = ({ place, entry, showing }) => ({ tool: place.tool, computer: scopeOf(place), view: 'tool', origin: showing, previous: entry });

// The page owns browser history. Here both Back sources ask for the same
// destination after transient controls have had their turn. An omitted filter
// keeps the live subset, null means all computers.
// `showing` is what shows now, its `tool` the one in view (page.js here()). `entry` is where the tool in use was
// entered: from a page, or as a visit from another tool, with `origin` (what showed there) and `previous` (its entry).
// Back with no step left in the tool ends the visit, or leaves for the page.
export function workspaceTransition({ place, entry, portrait, shows, fromPage, mounting, atEntry, showing }, event) {
  const type = event?.type ?? 'restore';
  const back = type === 'back';
  if (back && (atEntry || !portrait || place.tool === 'terminal' || place.computer === null)) {
    if (!entry?.origin) return { leave: true };
    const { origin, previous } = entry;
    const { tool, computer } = origin.place;
    const move = { type: computer === null ? 'tool' : 'open', tool, computer };
    return { place: movePlace(place, move), entry: previous, move, origin };
  }
  const move = back || type === 'layout' ? { type: 'all' } : event;
  const next = move ? movePlace(place, move) : place;
  const terminalList = portrait && next.tool === 'terminal' && event?.at === undefined;
  const visit = showing && !fromPage && ['open', 'computer'].includes(type) && next.tool !== showing.tool;
  let entered;
  if ((fromPage || visit) && move) entered = { tool: next.tool, computer: next.computer,
    ...(visit && { origin: showing, previous: entry }),
    view: next.tool !== 'terminal' ? 'tool' : move.at === undefined ? 'list' : 'terminal' };
  // Moved on inside the tool, the way out is from its list.
  else if (entry && type !== 'layout' && next.tool === place.tool) entered = { ...entry, computer: null, view: next.tool === 'terminal' ? 'list' : 'tool' };
  const list = next.tool === 'terminal' && (place.tool !== next.tool || place.computer !== next.computer);
  const result = { place: next, entry: entered, move, list };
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
