// Set the appearance and mark a computer's window before the first paint.
export function preparePage() {
  const root = document.documentElement;
  let saved;
  try { saved = localStorage.getItem('deskway.appearance'); } catch { /* Storage can be blocked. */ }
  root.dataset.theme = saved === 'light' || saved === 'dark' ? saved
    : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  if (new URLSearchParams(location.search).get('computer')) root.dataset.ownLaunch = performance.now();
  // Where the main pointer is a finger the page is drawn for it from the first paint (ui/app-feel.js follows the pointer
  // in use from then on), so a phone never starts in the mouse's sizes and grows at the first touch.
  if (matchMedia('(pointer: coarse)').matches) root.dataset.touch = '';

  const bar = document.querySelector('meta[name="theme-color"]');
  const updateBar = () => { bar.content = getComputedStyle(root).getPropertyValue('--ground').trim(); };
  updateBar();
  new MutationObserver(updateBar).observe(root, { attributeFilter: ['data-theme'] });
  return updateBar;
}
