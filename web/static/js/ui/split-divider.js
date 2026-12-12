// Something dragged to set a size or a place. `accepts` leaves a press alone that is not a drag, like one on a button in
// a bar that is dragged. `axis` makes it a seam (styles/components/seam.css): an edge dragged across, 'x' (a line top to bottom,
// dragged sideways) or 'y', whose spectrum line shows under the pointer and while it is held, the same everywhere.
export function dragDivider(seam, { start, move, finish, accepts, axis }) {
  let value;
  if (axis) seam.dataset.seam = axis;
  seam.onpointerdown = (event) => {
    if (event.button !== 0 || !event.isPrimary || (accepts && !accepts(event))) return;
    seam.setPointerCapture(event.pointerId);
    seam.toggleAttribute('data-held', true);
    start?.(event);
  };
  seam.onpointermove = (event) => {
    if (seam.hasPointerCapture(event.pointerId)) value = move(event);
  };
  seam.onlostpointercapture = () => {
    seam.removeAttribute('data-held');
    const final = value;
    value = undefined;
    if (final !== undefined) finish(final);
  };
}
