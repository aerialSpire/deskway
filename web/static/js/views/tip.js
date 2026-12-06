// A one-line label with a floating explanation when its text is clipped.
import { h } from '../dom.js';

let current = null;
let nextId = 0;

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
  const left = beside ? (anchor.right + size.width <= right ? anchor.right : anchor.left - size.width) : anchor.left;
  const top = beside ? anchor.top : (anchor.bottom <= lastTop ? anchor.bottom : anchor.top - size.height);
  tip.style.left = `${Math.max(x, Math.min(left, right - size.width))}px`;
  tip.style.top = `${Math.max(y, Math.min(top, lastTop))}px`;
  tip.style.visibility = anchor.bottom <= y || anchor.top >= bottom || anchor.right <= x || anchor.left >= right
    ? 'hidden' : '';
}

// A redraw hands off an open tip to the new text with the same key.
export function tipText(key, value, className) {
  const text = h('span', { class: `tip-text ${className}` }, value);
  queueMicrotask(() => {
    if (!text.isConnected) return;
    const id = `text-tip-${++nextId}`;
    const tip = h('span', { class: 'tip-surface text-tip', id, role: 'tooltip', hidden: true }, value);
    const viewport = window.visualViewport;
    const position = () => placeTip(text, tip, viewport);
    const contains = (target) => text.contains(target) || tip.contains(target);
    const isOpen = () => current?.text === text;
    const close = () => {
      if (!isOpen()) return;
      tip.hidden = true;
      current.listeners.abort();
      current = null;
    };
    const leave = (target) => {
      if (isOpen() && !current.pinned && !contains(target)) close();
    };
    const open = (pinned = false) => {
      if (!text.hasAttribute('aria-describedby') || isOpen()) return;
      current?.close();
      const listeners = new AbortController();
      const { signal } = listeners;
      current = { key, text, pinned, close, listeners };
      tip.hidden = false;
      position();
      document.addEventListener('pointerdown', (e) => { if (!contains(e.target)) close(); }, { capture: true, signal });
      // The replacement text may never receive a pointerleave after a redraw under the mouse.
      document.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'mouse') leave(e.target);
      }, { capture: true, passive: true, signal });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); }, { signal });
      window.addEventListener('scroll', position, { capture: true, passive: true, signal });
      window.addEventListener('resize', position, { signal });
      viewport?.addEventListener('scroll', position, { signal });
      viewport?.addEventListener('resize', position, { signal });
    };

    text.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') open(); });
    text.addEventListener('pointerleave', (e) => leave(e.relatedTarget));
    tip.addEventListener('pointerleave', (e) => leave(e.relatedTarget));
    text.addEventListener('click', () => {
      if (!isOpen()) open(true);
      else if (current.pinned) close();
      else current.pinned = true;
    });

    const measure = () => {
      if (text.scrollWidth > text.clientWidth) {
        if (!tip.isConnected) text.after(tip);
        text.setAttribute('aria-describedby', id);
        if (isOpen()) position();
      } else {
        close();
        text.removeAttribute('aria-describedby');
        tip.remove();
      }
    };
    measure();
    const previous = current;
    if (previous?.key === key && !previous.text.isConnected) {
      previous.close();
      open(previous.pinned);
    }
    const observer = new ResizeObserver(() => {
      if (text.isConnected) measure();
      else { observer.disconnect(); close(); }
    });
    observer.observe(text);
  });
  return text;
}
