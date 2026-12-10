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
  for (const child of Array.from(parent.children)) if (!keep.has(child)) child.remove();
  let next = parent.firstElementChild;
  for (const node of nodes) {
    if (node !== next) parent.insertBefore(node, next);
    next = node.nextElementSibling;
  }
}

export function setText(el, value = '') {
  if (el.textContent !== value) el.textContent = value;
}

export function setAttr(el, name, value) {
  if (value == null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== String(value)) el.setAttribute(name, value);
}
