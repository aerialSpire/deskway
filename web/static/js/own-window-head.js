// Mark a computer's window before the styles and the first paint.
if (new URLSearchParams(location.search).get('computer')) {
  document.documentElement.dataset.ownLaunch = performance.now();
}
