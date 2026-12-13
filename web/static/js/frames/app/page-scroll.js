// A caption window fixes the frame and gives its page the scroll range.
export function pageScroller(page = document.querySelector('#app > .page')) {
  return page && document.documentElement.dataset.window === 'caption' ? page : document.scrollingElement;
}

// Resolve the target again after replacement. A focused row can move or disappear.
export function redrawPage(draw) {
  const top = pageScroller().scrollTop;
  const key = document.activeElement.closest('[data-page-focus]')?.dataset.pageFocus;
  draw();
  pageScroller().scrollTop = top;
  if (key) document.querySelector(`#app [data-page-focus="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
