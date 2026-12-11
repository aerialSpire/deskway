// `accepts` leaves a press alone that is not a drag, like one on a button in a bar that is dragged.
export function dragDivider(seam, { start, move, finish, accepts }) {
  let value;
  seam.onpointerdown = (event) => {
    if (event.button !== 0 || !event.isPrimary || (accepts && !accepts(event))) return;
    seam.setPointerCapture(event.pointerId);
    start?.(event);
  };
  seam.onpointermove = (event) => {
    if (seam.hasPointerCapture(event.pointerId)) value = move(event);
  };
  seam.onlostpointercapture = () => {
    const final = value;
    value = undefined;
    if (final !== undefined) finish(final);
  };
}
