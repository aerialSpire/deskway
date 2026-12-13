// Bring elements up to date in place: what already matches is left alone, with its focus and scroll.

// Keep view records by key even when a row moves to a different group.
export function keyedViews(create) {
  let views = new Map();
  return (keys) => {
    views = new Map(keys.map((key) => [key, views.get(key) ?? create(key)]));
    return views;
  };
}

// Leave children already in the requested order attached.
export function syncChildren(parent, children) {
  const nodes = children.filter(Boolean);
  const keep = new Set(nodes);
  removeChildren(parent, keep);
  placeChildren(parent, nodes, keep);
}

// Attach destination lists and move their rows before removing obsolete sections or rows.
export function syncChildLists(lists) {
  const updates = lists.map(([parent, children]) => {
    const nodes = children.filter(Boolean);
    return { parent, nodes, keep: new Set(nodes) };
  });
  for (const { parent, nodes, keep } of updates) placeChildren(parent, nodes, keep);
  for (const { parent, keep } of updates) removeChildren(parent, keep);
}

function removeChildren(parent, keep) {
  for (const child of Array.from(parent.children)) if (!keep.has(child)) child.remove();
}

function placeChildren(parent, nodes, keep) {
  const kept = (child) => {
    while (child && !keep.has(child)) child = child.nextElementSibling;
    return child;
  };
  let next = kept(parent.firstElementChild);
  for (const node of nodes) {
    if (node !== next) moveChild(parent, node, next);
    next = kept(node.nextElementSibling);
  }
}

export function moveChild(parent, node, next = null) {
  if (!node.isConnected || !parent.isConnected) { parent.insertBefore(node, next); return; }
  if (parent.moveBefore) { parent.moveBefore(node, next); return; }
  const focus = node.contains(document.activeElement) ? document.activeElement : null;
  const popovers = [...node.querySelectorAll(':popover-open')];
  if (node.matches(':popover-open')) popovers.unshift(node);
  parent.insertBefore(node, next);
  for (const popover of popovers) if (!popover.matches(':popover-open')) popover.showPopover();
  focus?.focus({ preventScroll: true });
}

export function setText(el, value = '') {
  if (el.textContent !== value) el.textContent = value;
}

export function setAttr(el, name, value) {
  if (value == null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== String(value)) el.setAttribute(name, value);
}
