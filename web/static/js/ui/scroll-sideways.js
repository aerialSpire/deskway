// A strip without a scrollbar: the wheel moves it along its own direction while there is more to see.
export function scrollSideways(strip) {
  strip.addEventListener('wheel', (event) => {
    const mode = event.deltaMode;
    if (event.ctrlKey || event.deltaX || !event.deltaY || strip.scrollWidth <= strip.clientWidth) return;
    const unit = mode === WheelEvent.DOM_DELTA_PAGE ? strip.clientWidth
      : mode === WheelEvent.DOM_DELTA_LINE ? parseFloat(getComputedStyle(strip).lineHeight) : 1;
    event.preventDefault();
    strip.scrollLeft += event.deltaY * unit;
  }, { passive: false });
}
