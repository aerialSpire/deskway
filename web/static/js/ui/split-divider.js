export function dragDivider(seam, { start, move, finish }) {
  let value;
  seam.onpointerdown = (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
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
