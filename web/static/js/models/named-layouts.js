// Named layouts: the landscape workspace's arrangement (its tabs, their splits and the views in them) kept under a
// name to come back to. Pure, over plain values; frames/workspace/saved.js stores them beside the saved workspace.
//
// Public surface: namedLayouts(value), withLayout(list, name, workspace), renamed(list, from, to), without(list, name),
// appliedTo(workspace, named).

const isLayout = (value) => !!value && typeof value === 'object' && Array.isArray(value.tabs);
const isNamed = (value) => typeof value?.name === 'string' && value.name.trim() !== '' && isLayout(value.layout)
  && (value.views === undefined || (!!value.views && typeof value.views === 'object'));

// The list as stored, without what is not one (a hand-edited or older entry), each name once.
export function namedLayouts(value) {
  const seen = new Set();
  return (Array.isArray(value) ? value : []).filter((named) => isNamed(named) && !seen.has(named.name) && seen.add(named.name))
    .map(({ name, layout, views }) => ({ name, layout, views: views ?? {} }));
}

// The workspace's arrangement saved under `name`: a name already used is replaced in its place, a new one goes last.
// Only the tabs and the views their panes show are kept; the preferences and what was read stay the workspace's own.
export function withLayout(list, name, { layout, views } = {}) {
  const named = { name, layout: isLayout(layout) ? layout : { tabs: [] }, views: views ?? {} };
  const at = list.findIndex((item) => item.name === name);
  return at < 0 ? [...list, named] : list.map((item, i) => (i === at ? named : item));
}

// Null when another layout already has the new name.
export function renamed(list, from, to) {
  if (from !== to && list.some(({ name }) => name === to)) return null;
  return list.map((item) => (item.name === from ? { ...item, name: to } : item));
}

export const without = (list, name) => list.filter((item) => item.name !== name);

// The saved workspace showing a named layout: its tabs and views, the rest (preferences, what was read) as it was.
export const appliedTo = (workspace, { layout, views }) => ({ ...workspace, layout, views });
