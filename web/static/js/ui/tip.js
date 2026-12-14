// Floating tips: placement beside an anchor, the name of an icon (`data-tip`), and the full text of clipped one-line text.
import { h } from '../core/dom.js';

export function placeTip(text, tip, viewport, side = 'below') {
  const x = viewport?.offsetLeft ?? 0;
  const y = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? document.documentElement.clientWidth;
  const height = viewport?.height ?? document.documentElement.clientHeight;
  const anchor = text.getBoundingClientRect();
  tip.style.setProperty('--tip-viewport-width', `${width}px`);
  tip.style.setProperty('--tip-viewport-height', `${height}px`);
  const size = tip.getBoundingClientRect();
  const right = x + width;
  const bottom = y + height;
  const lastTop = bottom - size.height;
  const beside = side === 'right';
  const left = beside ? (anchor.right + size.width <= right ? anchor.right : anchor.left - size.width)
    : side === 'centre' ? anchor.left + (anchor.width - size.width) / 2 : anchor.left;
  const top = beside ? anchor.top : (anchor.bottom <= lastTop ? anchor.bottom : anchor.top - size.height);
  tip.style.left = `${Math.max(x, Math.min(left, right - size.width))}px`;
  tip.style.top = `${Math.max(y, Math.min(top, lastTop))}px`;
  tip.style.visibility = anchor.bottom <= y || anchor.top >= bottom || anchor.right <= x || anchor.left >= right
    ? 'hidden' : '';
}

// Tips can belong to an open menu, so both kinds share the top layer.
function textTip(role, id) {
  return document.body.appendChild(h('span', { class: 'tip-surface text-tip', role, id, popover: 'manual', hidden: true }));
}

function display(tip, visible) {
  tip.hidden = !visible;
  if (visible) tip.showPopover();
  else if (tip.matches(':popover-open')) tip.hidePopover();
}

// An anchor can stay attached inside a closed menu. Follow its visibility as well as its lifetime.
export function watchAnchor(anchor, lost) {
  const watch = new MutationObserver(() => {
    if (!anchor.isConnected || anchor.closest('[hidden]')) lost();
  });
  watch.observe(document.body, { childList: true, subtree: true, attributeFilter: ['hidden'] });
  return () => watch.disconnect();
}

// A press pins its explanation until the next press or a few seconds have passed.
let pressed, dismiss, closeClip;
export function dismissTips() {
  dismiss?.();
  closeClip?.();
}

export function pressTip(anchor, text) {
  dismiss?.();
  pressed ??= textTip('status');
  pressed.textContent = text;
  display(pressed, true);
  placeTip(anchor, pressed, window.visualViewport, 'below');
  const hide = () => {
    stop();
    clearTimeout(timer);
    document.removeEventListener('pointerdown', hide, true);
    display(pressed, false);
    dismiss = undefined;
  };
  dismiss = hide;
  const stop = watchAnchor(anchor, hide);
  const timer = setTimeout(hide, 3000);
  document.addEventListener('pointerdown', hide, true);
}

// Text that ends in an ellipsis shows its full text in a tip: while the mouse rests on it or the
// keyboard focuses it, and pinned by a click or tap when it is static text. Inside a control, or a
// surface marked `data-tip-hover` whose clicks act, a click keeps its own action. `scope` limits the texts that take part; a page installs this once.
// A redraw hands an open tip to the new text with the same `data-tip-key`. Text with a native title,
// or inside a surface marked `data-own-tip` that shows its own details card, is left alone.
const interactive = 'button, a[href], label, input, select, textarea, summary, [contenteditable], '
  + '[role="button"], [role="menuitem"], [role="menuitemradio"], [role="tab"], [role="switch"], [data-tip-hover]';
let installed = false;

export function installClipTips(scope = '*') {
  if (installed) return;
  installed = true;
  const tip = textTip('tooltip', 'clip-tip');
  const viewport = window.visualViewport;
  let anchor = null, pinned = false, hovered = null;
  let stop, pending;
  function lost() {
    const key = anchor?.dataset.tipKey;
    const next = key && document.querySelector(`[data-tip-key="${CSS.escape(key)}"]`);
    if (next && next.getClientRects().length && (next.dataset.tip || clipped(next))) show(next, pinned);
    else close();
  }

  function clipped(el) {
    return el.matches(scope) && !el.closest('[title], [data-own-tip], .xterm') && getComputedStyle(el).textOverflow === 'ellipsis'
      && el.scrollWidth > el.clientWidth;
  }
  // The clipped text at or around an element: itself, an ancestor, or for a focused control the
  // first clipped text inside it.
  function textAt(el, inside = false) {
    for (let node = el; node instanceof Element; node = node.parentElement) if (node.dataset.tip || clipped(node)) return node;
    return inside ? [...el.querySelectorAll('*')].find(clipped) : undefined;
  }
  function position() {
    if (anchor) placeTip(anchor, tip, viewport, anchor.dataset.tip ? 'centre' : undefined);
  }
  function show(text, pin) {
    if (anchor !== text) {
      stop?.();
      stop = watchAnchor(text, lost);
      anchor?.removeAttribute('aria-describedby');
      anchor = text;
      // A name is already the control's label.
      if (!anchor.dataset.tip) anchor.setAttribute('aria-describedby', tip.id);
    }
    pinned = pin;
    tip.textContent = text.dataset.tip ?? text.textContent;
    tip.toggleAttribute('data-name', !!text.dataset.tip);
    display(tip, true);
    position();
  }
  function close() {
    clearTimeout(pending);
    stop?.();
    stop = undefined;
    anchor?.removeAttribute('aria-describedby');
    anchor = null;
    pinned = false;
    display(tip, false);
  }
  const owns = (target) => anchor?.contains(target) || tip.contains(target);

  document.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    const text = textAt(event.target);
    if (hovered !== text) {
      clearTimeout(pending);
      // A static clipped text under the mouse shows that a click pins its tip.
      hovered?.removeAttribute('data-clipped');
      hovered = text;
      hovered?.toggleAttribute('data-clipped', !hovered.closest(interactive));
      if (!pinned && text?.dataset.tipDelay) {
        close();
        pending = setTimeout(() => {
          if (text.matches(':hover') && text.ariaExpanded !== 'true') show(text, false);
        }, Number(text.dataset.tipDelay));
      }
    }
    if (text?.dataset.tipDelay) return;
    if (text && !pinned) show(text, false);
    else if (!pinned && !owns(event.target)) close();
  }, { capture: true, passive: true });
  document.addEventListener('pointerdown', (event) => {
    if (!owns(event.target) || anchor?.dataset.tip) close();
  }, { capture: true });
  document.addEventListener('click', (event) => {
    const text = textAt(event.target);
    if (!text || text.closest(interactive)) return;
    if (anchor === text && pinned) close();
    else show(text, true);
  });
  document.addEventListener('focusin', (event) => {
    const text = event.target.matches?.(':focus-visible') && textAt(event.target, true);
    if (text) show(text, false);
  });
  document.addEventListener('focusout', () => { if (!pinned) close(); });
  closeClip = close;
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') dismissTips(); });
  window.addEventListener('scroll', position, { capture: true, passive: true });
  window.addEventListener('resize', position);
  viewport?.addEventListener('scroll', position);
  viewport?.addEventListener('resize', position);
}

// A one-line text whose full value shows in the shared tip when it is clipped.
export function tipText(key, value, className) {
  return h('span', { class: `tip-text ${className}`, 'data-tip-key': key }, value);
}
