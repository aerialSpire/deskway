// Set the appearance and mark a computer's window before the first paint.
export function preparePage() {
  const root = document.documentElement;
  let saved;
  try { saved = localStorage.getItem('deskway.appearance'); } catch { /* Storage can be blocked. */ }
  root.dataset.theme = saved === 'light' || saved === 'dark' ? saved
    : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  if (new URLSearchParams(location.search).get('computer')) root.dataset.ownLaunch = performance.now();

  const bar = document.querySelector('meta[name="theme-color"]');
  const updateBar = () => { bar.content = getComputedStyle(root).getPropertyValue('--ground').trim(); };
  updateBar();
  new MutationObserver(updateBar).observe(root, { attributeFilter: ['data-theme'] });
  return updateBar;
}
