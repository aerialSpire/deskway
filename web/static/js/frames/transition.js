// Every switch of view comes in the same way (docs/design.md, Transitions): a page for another, the workspace entered,
// another tool, a portrait list for its leaf (a terminal, a desktop, the overview) and back, a layer opened. The view
// coming in fades and rises a little; with reduced motion it is simply there. The frames call it, never a page.
const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

export function arrived(el) {
  if (!el?.animate || reduced?.matches || el.hidden) return;
  const style = getComputedStyle(document.documentElement);
  const duration = parseFloat(style.getPropertyValue('--motion-switch')) || 0;
  el.animate([{ opacity: 0, translate: `0 ${style.getPropertyValue('--s1').trim() || '4px'}` }, { opacity: 1, translate: '0 0' }],
    { duration, easing: 'ease-out' });
}
