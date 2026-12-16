// Transient feedback only. Connection state belongs to the frame and device indicators.
import { h } from '../core/dom.js';

const ERROR_MS = 4000;
let region, current, expiry, tracking;

// Follow the visible surface, including a floating layer or a browser full-screen element.
// Sample only while a line is visible: keypad and terminal cursor moves need not resize the window.
function place() {
  const full = document.fullscreenElement;
  const home = full ?? document.body;
  if (region.parentElement !== home) home.append(region);
  const viewport = window.visualViewport;
  const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
  const right = x + (viewport?.width ?? innerWidth);
  const bottom = y + (viewport?.height ?? innerHeight);
  const box = selector => home.querySelector(selector)?.getBoundingClientRect();
  const layer = box('.workspace-layer:not([hidden])');
  const surface = full ? null : layer?.width ? layer : box('.tool-area:not([hidden]), #pane-area:not([hidden])');
  const left = surface?.width ? Math.max(x, surface.left) : x;
  const end = surface?.width ? Math.min(right, surface.right) : right;
  region.style.left = left + 'px';
  region.style.width = Math.max(0, end - left) + 'px';
  let edge = surface?.height ? Math.min(bottom, surface.bottom) : bottom;
  for (const pad of home.querySelectorAll('.keypad, #client-note')) {
    const r = pad.getBoundingClientRect();
    if (r.height && r.top > y && r.right > left && r.left < end) edge = Math.min(edge, r.top);
  }
  const input = !layer?.width && box('.pane.focused .xterm-helper-textarea');
  if (input?.height && input.bottom > edge - region.offsetHeight && input.top < edge && input.top > y + region.offsetHeight) {
    edge = Math.min(edge, input.top);
  }
  region.style.bottom = Math.max(0, innerHeight - edge) + 'px';
}

export function toast(text, ms = ERROR_MS, action) {
  if (current && ((!action && current.text === text) || (current.ms >= ERROR_MS && ms < ERROR_MS))) return;
  if (!region) {
    region = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.addEventListener('fullscreenchange', () => { if (current) place(); });
  }
  current = { text, ms };
  region.replaceChildren(h('div', { class: 'toast' }, text, action &&
    h('button', { type: 'button', class: 'btn text compact', onclick: () => { dismiss(); action.run(); } }, action.label)));
  place();
  tracking ??= setInterval(place, 100);
  clearTimeout(expiry);
  expiry = setTimeout(dismiss, ms);
  function dismiss() {
    clearTimeout(expiry);
    clearInterval(tracking);
    tracking = current = undefined;
    region.replaceChildren();
  }
}
