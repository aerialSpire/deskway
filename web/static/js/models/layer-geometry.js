// Where the layer stands over the workspace, in pixels of the area it floats in. Pure: the drags, a changed window and
// a remembered size all keep to the same rules.
//
// Public surface: MIN, kept(rect, area), placed(size, area), dragged(start, handle, dx, dy, area), filled(area).

export const MIN = Object.freeze({ width: 480, height: 320 });

// Inside the area, and at least MIN where the area has room for it.
export function kept({ x, y, width, height }, area) {
  const w = Math.min(Math.max(width, MIN.width), area.width), h = Math.min(Math.max(height, MIN.height), area.height);
  return { x: Math.min(Math.max(x, 0), area.width - w), y: Math.min(Math.max(y, 0), area.height - h), width: w, height: h };
}

// The first place of a layer: the size last given to its kind, or two thirds of the area, in the middle.
export function placed(size, area) {
  const width = size?.width ?? Math.round(area.width * 2 / 3), height = size?.height ?? Math.round(area.height * 2 / 3);
  return kept({ x: Math.round((area.width - width) / 2), y: Math.round((area.height - height) / 2), width, height }, area);
}

// Dragged by its bar ('move') or an edge or corner ('n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'), `dx` and `dy` from
// where the drag began. The edge opposite the one dragged stays put.
export function dragged(start, handle, dx, dy, area) {
  if (handle === 'move') return kept({ ...start, x: start.x + dx, y: start.y + dy }, area);
  let { x, y, width, height } = start;
  const right = x + width, bottom = y + height;
  if (handle.includes('e')) width = Math.min(Math.max(width + dx, MIN.width), area.width - x);
  if (handle.includes('s')) height = Math.min(Math.max(height + dy, MIN.height), area.height - y);
  if (handle.includes('w')) {
    x = Math.min(Math.max(x + dx, 0), right - MIN.width);
    width = right - x;
  }
  if (handle.includes('n')) {
    y = Math.min(Math.max(y + dy, 0), bottom - MIN.height);
    height = bottom - y;
  }
  return kept({ x, y, width, height }, area);
}

export const filled = (area) => ({ x: 0, y: 0, width: area.width, height: area.height });
