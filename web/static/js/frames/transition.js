// Every switch of view comes in the same way (docs/design.md, Transitions): a page for another, the workspace entered,
// another tool, a portrait list for its leaf (a terminal, a desktop, the overview) and back, a layer opened. The view
// coming in fades and rises a little; with reduced motion it is simply there. The frames call it, never a page.
const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

export function arrived(el, { stationary = false } = {}) {
  if (!el?.animate || reduced?.matches || el.hidden) return;
  const style = getComputedStyle(document.documentElement);
  const duration = parseFloat(style.getPropertyValue('--motion-switch')) || 0;
  // A persistent sidebar keeps its hit targets in place, even during rapid switches.
  if (stationary) {
    for (const animation of el.getAnimations()) if (animation.id === 'switch') animation.cancel();
    el.animate([{ opacity: .6 }, { opacity: .32, offset: .18 }, { opacity: 1 }],
      { id: 'switch', duration, easing: 'ease-out' });
    return;
  }
  el.animate([{ opacity: 0, translate: `0 ${style.getPropertyValue('--s1').trim() || '4px'}` }, { opacity: 1, translate: '0 0' }],
    { duration, easing: 'ease-out' });
}
