// Capture a primary drag until release or cancellation. A press without movement has no final value.
export function pointerDrag(target, { start, move, finish, release, accepts }) {
  let value;
  target.onpointerdown = (event) => {
    if (event.button !== 0 || !event.isPrimary || (accepts && !accepts(event))) return;
    target.setPointerCapture(event.pointerId);
    target.toggleAttribute('data-held', true);
    start?.(event);
  };
  target.onpointermove = (event) => {
    if (target.hasPointerCapture(event.pointerId)) value = move(event);
  };
  target.onlostpointercapture = () => {
    target.removeAttribute('data-held');
    release?.();
    const final = value;
    value = undefined;
    if (final !== undefined) finish(final);
  };
}
