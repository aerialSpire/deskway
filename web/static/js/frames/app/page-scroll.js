// A caption window fixes the frame and gives its page the scroll range.
export function pageScroller(page = document.querySelector('#app > .page')) {
  return page && document.documentElement.dataset.window === 'caption' ? page : document.scrollingElement;
}

// Resolve the target again after replacement. A focused row can move or disappear. A row with controls of its own keeps
// the focus on the same one.
const controls = (row) => [row, ...row.querySelectorAll('button')];
export function redrawPage(draw) {
  const top = pageScroller().scrollTop;
  const row = document.activeElement.closest('[data-page-focus]');
  const at = row && controls(row).indexOf(document.activeElement);
  draw();
  pageScroller().scrollTop = top;
  const next = row && document.querySelector(`#app [data-page-focus="${CSS.escape(row.dataset.pageFocus)}"]`);
  if (next) controls(next)[at]?.focus({ preventScroll: true });
}
