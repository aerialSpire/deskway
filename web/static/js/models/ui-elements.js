// The accessibility tree of a window as ui_tree answers it: its rows, where an element is on its display, and what can
// be asked of it. Pure.
//
// Public surface: treeRows(root, folded), findElement(root, id), elementPlace(node, displays), elementActions(node, handheld).

// The tree as a list, top to bottom: { node, depth, branch, folded }. A folded element's own children are left out.
export function treeRows(root, folded = new Set()) {
  const rows = [];
  const visit = (node, depth) => {
    const branch = !!node.children?.length, closed = branch && folded.has(node.id);
    rows.push({ node, depth, branch, folded: closed });
    if (branch && !closed) for (const child of node.children) visit(child, depth + 1);
  };
  visit(root, 0);
  return rows;
}

export function findElement(node, id) {
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findElement(child, id);
    if (found) return found;
  }
  return null;
}

// Where the element stands on its display, as fractions of it: { display, area: { x, y, w, h } }, cut at the display's
// edges, on the display that shows most of it. Null for one without a size or off every display.
export function elementPlace({ x, y, w, h }, displays = []) {
  let best = null, most = 0;
  for (const d of displays) {
    const left = Math.max(x, d.x), top = Math.max(y, d.y);
    const width = Math.min(x + w, d.x + d.w) - left, height = Math.min(y + h, d.y + d.h) - top;
    if (width <= 0 || height <= 0 || width * height <= most) continue;
    most = width * height;
    best = { display: d.id, area: { x: (left - d.x) / d.w, y: (top - d.y) / d.h, w: width / d.w, h: height / d.h } };
  }
  return best;
}

// What an element of a role takes (ui_act). The tree does not say it, and an element asked for another refuses it.
// Phones have no expand and collapse.
const ACTIONS = [
  [/edit|text_?field|text_?area|text_?view|combo|search/, ['set_value']],
  [/check|switch|toggle/, ['toggle']],
  [/tab_?item|list_?item|data_?item|radio|cell|(^|_)row|option/, ['select']],
  [/tree_?item|combo|menu_?item|split_?button|disclosure|pop_?up/, ['expand', 'collapse']],
];

export function elementActions({ role = '', disabled }, handheld) {
  if (disabled) return [];
  const own = ACTIONS.filter(([roles]) => roles.test(role)).flatMap(([, actions]) => actions);
  return ['invoke', 'focus', ...own].filter((action) => !handheld || !['expand', 'collapse'].includes(action));
}
