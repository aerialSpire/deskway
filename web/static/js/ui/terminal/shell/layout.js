export const emptyLayout = () => ({ tabs: [], selected: null, waiting: [] });

export const leaves = (tree) => typeof tree === 'string' ? [tree] : [...leaves(tree.first), ...leaves(tree.second)];
export const paneTab = (layout, id) => layout.tabs.find(({ tree }) => leaves(tree).includes(id));
export const isSplit = (tab) => !!tab && typeof tab.tree !== 'string';

export function paneInDirection(tree, id, direction) {
  const boxes = [];
  function measure(node, left, top, width, height) {
    if (typeof node === 'string') {
      boxes.push({ id: node, left, top, right: left + width, bottom: top + height });
    } else if (node.direction === 'right') {
      const split = width * node.ratio;
      measure(node.first, left, top, split, height);
      measure(node.second, left + split, top, width - split, height);
    } else {
      const split = height * node.ratio;
      measure(node.first, left, top, width, split);
      measure(node.second, left, top + split, width, height - split);
    }
  }
  measure(tree, 0, 0, 1, 1);
  const from = boxes.find((box) => box.id === id);
  if (!from) return;
  const horizontal = direction === 'left' || direction === 'right';
  const forward = direction === 'right' || direction === 'down';
  const [start, end, low, high] = horizontal ? ['left', 'right', 'top', 'bottom'] : ['top', 'bottom', 'left', 'right'];
  const center = (from[low] + from[high]) / 2;
  // Compare only panes across the intended edge. Prefer the one along the same sight line.
  return boxes.filter((box) => box.id !== id
    && (forward ? box[start] >= from[end] - 1e-9 : box[end] <= from[start] + 1e-9)
    && Math.min(box[high], from[high]) - Math.max(box[low], from[low]) > 1e-9)
    .map((box) => ({ id: box.id, distance: Math.abs(forward ? box[start] - from[end] : from[start] - box[end]),
      lateral: Math.max(0, box[low] - center, center - box[high]),
      center: Math.abs((box[low] + box[high]) / 2 - center) }))
    .sort((a, b) => a.distance - b.distance || a.lateral - b.lateral || a.center - b.center)[0]?.id;
}

export function paneDivider(tree, id, direction) {
  const axis = direction === 'left' || direction === 'right' ? 'right' : 'down';
  function find(node, path, divider) {
    if (typeof node === 'string') return node === id ? divider : undefined;
    if (node.direction === axis) divider = { path, ratio: node.ratio };
    return find(node.first, [...path, 'first'], divider) ?? find(node.second, [...path, 'second'], divider);
  }
  return find(tree, [], undefined);
}

function newTab(pane, tabs) {
  // A tab can keep its ID after the pane it was named for moves away.
  let id = pane;
  while (tabs.some((tab) => tab.id === id)) id = 'tab:' + id;
  return { id, focus: pane, tree: pane };
}

function prune(tree, live) {
  if (typeof tree === 'string') return live.delete(tree) ? tree : null;
  if (!tree || !['right', 'down'].includes(tree.direction)) return null;
  const first = prune(tree.first, live);
  const second = prune(tree.second, live);
  if (first === null || second === null) return first ?? second;
  if (first === tree.first && second === tree.second && tree.ratio === clampRatio(tree.ratio)) return tree;
  return { ...tree, first, second, ratio: clampRatio(tree.ratio) };
}

export const clampRatio = (ratio) => Number.isFinite(ratio) ? Math.max(.15, Math.min(.85, ratio)) : .5;

function replaceLeaves(tree, replace) {
  if (typeof tree === 'string') return replace(tree);
  const first = replaceLeaves(tree.first, replace);
  const second = replaceLeaves(tree.second, replace);
  if (first === null || second === null) return first ?? second;
  return first === tree.first && second === tree.second ? tree : { ...tree, first, second };
}

function split(tree, target, id, side) {
  const before = side === 'left' || side === 'up';
  const direction = side === 'left' || side === 'right' ? 'right' : 'down';
  return replaceLeaves(tree, (leaf) => leaf === target
    ? { direction, ratio: .5, first: before ? id : leaf, second: before ? leaf : id }
    : leaf);
}

function withTree(tab, tree) {
  const ids = leaves(tree);
  return { ...tab, tree, focus: ids.includes(tab.focus) ? tab.focus : ids[0] };
}

// Only the view loses hidden panes. Keep the original tree for moves, saves and restoring the filter.
export function filteredLayout(layout, shows) {
  const tabs = layout.tabs.flatMap(tab => {
    const tree = replaceLeaves(tab.tree, id => shows(id) ? id : null);
    return tree === tab.tree ? [tab] : tree === null ? [] : [withTree(tab, tree)];
  });
  if (tabs.length === layout.tabs.length && tabs.every((tab, i) => tab === layout.tabs[i])) return layout;
  const selected = tabs.some(tab => tab.id === layout.selected) ? layout.selected : tabs[0]?.id ?? null;
  return { ...layout, tabs, selected };
}

// Pruning can lift a split. Its two sides still meet at the same fork in the saved tree.
export function dividerPath(tree, visible, path) {
  if (tree === visible) return path;
  const divider = path.reduce((node, side) => node[side], visible);
  const a = leaves(divider.first)[0], b = leaves(divider.second)[0];
  const result = [];
  while (typeof tree !== 'string') {
    const left = leaves(tree.first);
    if (left.includes(a) !== left.includes(b)) break;
    const side = left.includes(a) ? 'first' : 'second';
    result.push(side);
    tree = tree[side];
  }
  return result;
}

function movePane(layout, event) {
  const { id } = event;
  const source = paneTab(layout, id);
  if (!source) return layout;

  const destination = event.type === 'move-to-tab'
    ? layout.tabs.find((tab) => tab.id === event.tab && tab !== source)
    : source;
  const target = event.target ?? destination?.focus;
  const side = event.side ?? 'right';
  if (event.type !== 'move-to-new-tab'
      && (!destination || id === target || !leaves(destination.tree).includes(target)
        || !['left', 'right', 'up', 'down'].includes(side))) return layout;

  const remaining = replaceLeaves(source.tree, (leaf) => leaf === id ? null : leaf);
  const next = layout.tabs.flatMap((tab) => {
    if (tab === destination && event.type !== 'move-to-new-tab') {
      return [{ ...tab, tree: split(tab === source ? remaining : tab.tree, target, id, side), focus: id }];
    }
    if (tab === source) return remaining === null ? [] : [withTree(tab, remaining)];
    return [tab];
  });
  if (event.type === 'move-to-new-tab') {
    const tab = newTab(id, next);
    return { ...layout, tabs: [...next, tab], selected: tab.id };
  }
  return { ...layout, tabs: next, selected: destination.id };
}

export function reduceLayout(layout, event) {
  const { tabs, selected, waiting } = layout;
  switch (event.type) {
    case 'reconcile': {
      const { rows } = event;
      const live = new Set(rows.map(({ id }) => id));
      const next = [];
      for (const tab of tabs) {
        const tree = prune(tab.tree, live);
        if (tree === null) continue;
        next.push(withTree(tab, tree));
      }
      const busy = new Set(rows.filter((row) => row.attached && !row.here).map(({ id }) => id));
      const stillWaiting = waiting.filter((id) => busy.has(id));
      for (const id of stillWaiting) live.delete(id);
      if (event.adopt !== false) for (const id of live) next.push(newTab(id, next));
      return { tabs: next, selected: next.some(({ id }) => id === selected) ? selected : next[0]?.id ?? null, waiting: stillWaiting };
    }
    case 'open': {
      const tab = tabs.find(({ id }) => id === event.tab);
      if (event.direction && tab && leaves(tab.tree).includes(event.focus)) {
        return { ...layout, selected: tab.id, tabs: tabs.map((item) => item === tab
          ? { ...tab, focus: event.id, tree: split(tab.tree, event.focus, event.id, event.direction) } : item) };
      }
      const created = newTab(event.id, tabs);
      return { ...layout, tabs: [...tabs, created], selected: created.id, waiting: waiting.filter((id) => id !== event.id) };
    }
    case 'move-tab': {
      const { id, before } = event;
      const from = tabs.findIndex((tab) => tab.id === id);
      const to = before == null ? tabs.length : tabs.findIndex((tab) => tab.id === before);
      if (from < 0 || to < 0 || from === to || from + 1 === to) return layout;
      const next = tabs.filter((_, index) => index !== from);
      next.splice(to - Number(from < to), 0, tabs[from]);
      return { ...layout, tabs: next };
    }
    case 'move-pane':
    case 'move-to-tab':
    case 'move-to-new-tab':
      return movePane(layout, event);
    case 'swap-panes': {
      const { id, target } = event;
      const tab = paneTab(layout, id);
      if (!tab || target === id || !leaves(tab.tree).includes(target)) return layout;
      const tree = replaceLeaves(tab.tree, (leaf) => leaf === id ? target : leaf === target ? id : leaf);
      return { ...layout, selected: tab.id, tabs: tabs.map((item) => item === tab ? { ...tab, tree, focus: id } : item) };
    }
    case 'replace-pane': {
      const { id, replacement } = event;
      const tab = paneTab(layout, id);
      if (!tab) return layout;
      const tree = replaceLeaves(tab.tree, (leaf) => leaf === id ? replacement : leaf);
      const next = tabs.flatMap((item) => item !== tab ? [item] : tree === null ? []
        : [withTree({ ...tab, focus: tab.focus === id ? replacement : tab.focus }, tree)]);
      return { ...layout, tabs: next, selected: tree === null && selected === tab.id ? next[0]?.id ?? null : selected };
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
    case 'dismiss': {
      const next = tabs.filter(({ id }) => id !== event.id);
      return { tabs: next, selected: selected === event.id ? next[0]?.id ?? null : selected, waiting: [...waiting, ...event.busy] };
    }
    default:
      return layout;
  }
}
