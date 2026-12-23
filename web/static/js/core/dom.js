// Elements and browser DOM utilities.

export const byId = (id) => document.getElementById(id);

// An element with attributes (`on…` become listeners) and children (nulls are skipped).
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c !== null && c !== undefined && c !== false) el.append(c);
  }
  return el;
}

export const svg = (markup) => {
  const t = document.createElement('template');
  t.innerHTML = markup;
  return t.content.firstChild;
};

// The part of the layout viewport the browser currently shows.
export function visibleArea() {
  const vv = window.visualViewport;
  return vv
    ? { x: vv.offsetLeft, y: vv.offsetTop, w: vv.width, h: vv.height, scale: vv.scale }
    : { x: 0, y: 0, w: innerWidth, h: innerHeight, scale: 1 };
}

// Runs `changed` whenever that part may have changed: the window, the zoom, or the system's keyboard coming or going.
export function onVisibleArea(changed, signal) {
  window.addEventListener('resize', changed, { signal });
  for (const type of ['resize', 'scroll']) window.visualViewport?.addEventListener(type, changed, { signal });
  navigator.virtualKeyboard?.addEventListener('geometrychange', changed, { signal });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

let pickerEvents;
const pickerReturns = new WeakSet();

// A native picker can hide the page and return before its input gets the selection.
export function openFilePicker(input, onReturn) {
  pickerEvents?.abort();
  const events = pickerEvents = new AbortController();
  const { signal } = events;
  const clear = () => {
    events.abort();
    pickerEvents = null;
  };
  const options = { signal, capture: true };
  let wasHidden = false;
  input.addEventListener('change', clear, options);
  input.addEventListener('cancel', clear, options);
  document.addEventListener('visibilitychange', (event) => {
    if (document.hidden) wasHidden = true;
    else if (wasHidden && document.visibilityState === 'visible') {
      // Mark the event before the clipboard's regular visibility listener sees it.
      pickerReturns.add(event);
      clear();
      onReturn?.();
    }
  }, options);
  input.click();
}

export const isFilePickerReturn = (event) => pickerReturns.has(event);

// Floating controls over the remote screen keep their events: the screen must not see them.
export function keepEvents(el, kinds) {
  for (const k of kinds) el.addEventListener(k, (e) => e.stopPropagation());
}
