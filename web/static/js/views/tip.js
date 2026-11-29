// A one-line label with a floating explanation when its text is clipped.
import { h } from '../dom.js';

let current = null;
let nextId = 0;
const labelKeys = new WeakMap();

function place(text, tip, viewport) {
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
  const top = anchor.bottom <= lastTop ? anchor.bottom : anchor.top - size.height;
  tip.style.left = `${Math.max(x, Math.min(anchor.left, right - size.width))}px`;
  tip.style.top = `${Math.max(y, Math.min(top, lastTop))}px`;
  tip.style.visibility = anchor.bottom <= y || anchor.top >= bottom || anchor.right <= x || anchor.left >= right
    ? 'hidden' : '';
}

// A redraw hands off an open tip and label focus to the new text with the same key.
export function tipText(key, value, className) {
  const focused = document.activeElement;
  const restoreFocus = labelKeys.get(focused) === key;
  const text = h('span', { class: `tip-text ${className}` }, value);
  labelKeys.set(text, key);
  queueMicrotask(() => {
    if (!text.isConnected) return;
    const id = `text-tip-${++nextId}`;
    const tip = h('span', { class: 'tip-surface text-tip', id, role: 'tooltip', hidden: true, tabindex: '-1' }, value);
    const viewport = window.visualViewport;
    const position = () => place(text, tip, viewport);
    const contains = (target) => text.contains(target) || tip.contains(target);
    const isOpen = () => current?.text === text;
    const close = () => {
      if (!isOpen()) return;
      tip.hidden = true;
      current.listeners.abort();
      current = null;
    };
    const leave = (target) => {
      if (isOpen() && !current.pinned && !current.focused && !contains(target)) close();
    };
    const open = (pinned = false) => {
      if (!text.hasAttribute('aria-describedby') || isOpen()) return;
      current?.close();
      const listeners = new AbortController();
      const { signal } = listeners;
      current = { key, text, pinned, focused: document.activeElement === text, close, listeners };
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
    text.addEventListener('blur', () => queueMicrotask(() => {
      if (!text.isConnected || !isOpen() || document.activeElement === text) return;
      current.focused = false;
      if (!current.pinned && !text.matches(':hover') && !tip.matches(':hover')) close();
    }));
    text.addEventListener('click', () => {
      if (!isOpen()) open(true);
      else if (current.pinned) close();
      else current.pinned = true;
    });

    const measure = () => {
      if (text.scrollWidth > text.clientWidth) {
        if (!tip.isConnected) text.after(tip);
        text.setAttribute('tabindex', '0');
        text.setAttribute('aria-describedby', id);
        if (isOpen()) position();
      } else {
        close();
        text.removeAttribute('tabindex');
        text.removeAttribute('aria-describedby');
        if (document.activeElement === text) text.blur();
        tip.remove();
      }
    };
    measure();
    const previous = current;
    if (previous?.key === key && !previous.text.isConnected) {
      previous.close();
      open(previous.pinned);
    }
    if (restoreFocus && !focused.isConnected && document.activeElement === document.body && text.hasAttribute('tabindex')) {
      text.focus({ preventScroll: true });
      if (isOpen()) current.focused = document.activeElement === text;
    }
    // Listen after restoring focus, so a dismissed tip stays closed.
    text.addEventListener('focus', () => {
      open();
      if (isOpen()) current.focused = true;
    });
    const observer = new ResizeObserver(() => {
      if (text.isConnected) measure();
      else { observer.disconnect(); close(); }
    });
    observer.observe(text);
  });
  return text;
}
