export const emptyLayout = () => ({ tabs: [], selected: null, waiting: [] });

export const leaves = (tree) => typeof tree === 'number' ? [tree] : [...leaves(tree.first), ...leaves(tree.second)];
const newTab = (id) => ({ id, focus: id, tree: id });

function prune(tree, live) {
  if (typeof tree === 'number') return live.delete(tree) ? tree : null;
  if (!tree || !['right', 'down'].includes(tree.direction)) return null;
  const first = prune(tree.first, live);
  const second = prune(tree.second, live);
  if (first === null || second === null) return first ?? second;
  if (first === tree.first && second === tree.second && tree.ratio === clampRatio(tree.ratio)) return tree;
  return { ...tree, first, second, ratio: clampRatio(tree.ratio) };
}

export const clampRatio = (ratio) => Number.isFinite(ratio) ? Math.max(.15, Math.min(.85, ratio)) : .5;
const split = (tree, focus, id, direction) => typeof tree === 'number'
  ? tree === focus ? { direction, ratio: .5, first: tree, second: id } : tree
  : { ...tree, first: split(tree.first, focus, id, direction), second: split(tree.second, focus, id, direction) };

export function reduceLayout(layout, event) {
  const { tabs, selected, waiting } = layout;
  switch (event.type) {
    case 'reconcile': {
      const rows = event.rows.toSorted((a, b) => a.id - b.id);
      const live = new Set(rows.map(({ id }) => id));
      const next = [];
      for (const tab of tabs) {
        const tree = prune(tab.tree, live);
        if (tree === null) continue;
        const ids = leaves(tree);
        next.push({ id: tab.id, tree, focus: ids.includes(tab.focus) ? tab.focus : ids[0] });
      }
      const busy = new Set(rows.filter((row) => row.attached && !row.here).map(({ id }) => id));
      const stillWaiting = waiting.filter((id) => busy.has(id));
      for (const id of stillWaiting) live.delete(id);
      next.push(...Array.from(live, newTab));
      return { tabs: next, selected: next.some(({ id }) => id === selected) ? selected : next[0]?.id ?? null, waiting: stillWaiting };
    }
    case 'open': {
      const tab = tabs.find(({ id }) => id === event.tab);
      if (event.direction && tab && leaves(tab.tree).includes(event.focus)) {
        return { ...layout, selected: tab.id, tabs: tabs.map((item) => item === tab
          ? { ...tab, focus: event.id, tree: split(tab.tree, event.focus, event.id, event.direction) } : item) };
      }
      return { ...layout, tabs: [...tabs, newTab(event.id)], selected: event.id };
    }
    case 'select':
      return { ...layout, selected: event.id };
    case 'focus':
      return { ...layout, tabs: tabs.map((tab) => tab.id === selected ? { ...tab, focus: event.id } : tab) };
    case 'resize': {
      function resize(tree, path) {
        if (!path.length) return { ...tree, ratio: clampRatio(event.ratio) };
        const [side, ...rest] = path;
        return { ...tree, [side]: resize(tree[side], rest) };
      }
      return { ...layout, tabs: tabs.map((tab) => tab.id === event.id ? { ...tab, tree: resize(tab.tree, event.path) } : tab) };
    }
    case 'dismiss':
      return { ...layout, waiting: [...waiting, ...event.busy], tabs: tabs.filter(({ id }) => id !== event.id) };
    default:
      return layout;
  }
}
