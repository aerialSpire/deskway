import { copyToClipboard } from '../clipboard.js';
import { h } from '../../core/dom.js';
import { menuItem } from '../menu.js';
import { t } from '../../core/i18n.js';
import { terminalPath, terminalPathActions } from './terminal-path.js';

const THRESHOLD = 6;
const HOLD_MS = 500;
const encoder = new TextEncoder();

function terminalUrl(value) {
  if (!/^https?:\/\/[^/\\?#]/i.test(value) || /[\u0000-\u0020\u007f-\u009f]/u.test(value) || encoder.encode(value).length > 4096) return null;
  if (value.slice(value.indexOf('://') + 3).split(/[/?#]/, 1)[0].match(/[@\\]/)) return null;
  try {
    const url = new URL(value);
    if (url.hostname && !url.username && !url.password) return url;
  } catch { /* invalid URI */ }
  return null;
}

// A line as written, across its wrapped rows, with where each character stands on the screen.
export function logicalLine(term, y) {
  const buffer = term.buffer.active;
  let first = y - 1;
  // Include a wrapped logical line through the approved URL bound.
  while (first > 0 && y - first < 64 && buffer.getLine(first)?.isWrapped) first--;
  let text = '';
  const positions = [];
  for (let row = first; row < buffer.length && row < first + 64 && text.length <= 4096; row++) {
    const line = buffer.getLine(row);
    if (!line || (row !== first && !line.isWrapped)) break;
    for (let col = 0; col < line.length; col++) {
      const cell = line.getCell(col);
      if (!cell?.getWidth()) continue;
      const chars = cell.getChars() || ' ';
      text += chars;
      for (let i = 0; i < chars.length; i++) positions.push({ x: col + 1, y: row + 1 });
    }
  }
  return { text, positions };
}

function links(term, y) {
  const { text, positions } = logicalLine(term, y);
  const found = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const value = match[0].replace(/[.,;!?)]*$/, '');
    const url = terminalUrl(value);
    if (!url) continue;
    const start = positions[match.index];
    const end = positions[match.index + value.length - 1];
    if (start.y <= y && y <= end.y) found.push({
      text: value, range: { start, end }, url,
    });
  }
  return found;
}

// A held touch and a right press can both arrive without a hover.
function terminalHit(term, x, y) {
  const screen = term.element.querySelector('.xterm-screen')?.getBoundingClientRect();
  if (!screen?.width || !screen.height) return;
  const position = (x - screen.left) / screen.width;
  const row = Math.floor((y - screen.top) / screen.height * term.rows);
  if (position < 0 || position >= 1 || row < 0 || row >= term.rows) return;
  const col = 1 + Math.floor(position * term.cols);
  const line = 1 + row + term.buffer.active.viewportY;
  const cell = line * term.cols + col;
  const link = links(term, line).find(({ range: { start, end } }) =>
    start.y * term.cols + start.x <= cell && cell <= end.y * term.cols + end.x);
  return { line, cell, link };
}

export function installTerminalLinks(term, activate) {
  const previous = term.options.linkHandler;
  let hovered = null;
  const hoverHandlers = {
    hover: (_event, value) => { hovered = terminalUrl(value); },
    leave: () => { hovered = null; },
  };
  const handler = {
    ...hoverHandlers,
    activate: (event, value) => {
      const url = terminalUrl(value);
      if (url) activate(event, url, value);
    },
  };
  term.options.linkHandler = handler;
  const provider = term.registerLinkProvider({ provideLinks: (line, done) => done(links(term, line).map(({ text, range, url }) => ({
    text, range, activate: event => activate(event, url, text), ...hoverHandlers,
  }))) });
  return {
    get hasHoveredLink() { return !!hovered; },
    // The link under the pointer, for a menu of what to do with it.
    linkAt(event) { return hovered ?? terminalHit(term, event.clientX, event.clientY)?.link?.url; },
    dispose() {
      provider.dispose();
      if (term.options.linkHandler === handler) term.options.linkHandler = previous;
    },
  };
}

export class TerminalInteraction {
  // `linkChoices(url)`: where a web link can open, the usual place first ([{ label, run }]).
  constructor({ el, screen, term, font, setFont, openSelection, canUsePaths, usePath, linkChoices }) {
    Object.assign(this, { el, term, font, setFont, openSelection, canUsePaths, usePath, linkChoices });
    this.points = new Map();
    this.listeners = new AbortController();
    this.bottom = h('button', {
      class: 'btn on-dark compact terminal-bottom', type: 'button', hidden: true,
      onclick: () => { this.cancelMotion(); this.term.scrollToBottom(); },
    }, t('terminal.latest'));
    this.el.append(this.bottom);
    this.subscriptions = [
      term.onScroll(() => this.scrollPosition()), term.onRender(() => this.scrollPosition()),
      installTerminalLinks(term, (event, url, value) => this.link(event, url, value)),
    ];
    const options = { signal: this.listeners.signal, passive: false };
    const capture = { ...options, capture: true };
    screen.addEventListener('pointerdown', () => { this.held = null; }, capture);
    // Keep the long press's trailing mouse events away from xterm.
    for (const type of ['mousedown', 'mouseup', 'click', 'contextmenu']) {
      screen.addEventListener(type, (event) => {
        const sameTouch = this.held != null && (event.pointerType
          ? event.pointerType === 'touch' && event.pointerId === this.held
          : (event.sourceCapabilities?.firesTouchEvents ?? event.detail > 0));
        if (sameTouch || (type === 'contextmenu' && this.drag)) {
          event.preventDefault();
          event.stopPropagation();
        } else if (type === 'contextmenu' && this.openPathMenu(event, this.term.getSelection())) {
          event.stopImmediatePropagation();
        }
      }, capture);
    }
    for (const [type, callback] of [
      ['pointerdown', this.down], ['pointermove', this.move], ['pointerup', this.up],
      ['pointercancel', this.cancel], ['lostpointercapture', this.lostCapture],
    ]) this.el.addEventListener(type, (event) => callback.call(this, event), options);
    document.addEventListener('pointerdown', (event) => {
      if (!this.menu?.contains(event.target)) this.closeMenu();
    }, { signal: this.listeners.signal });
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !this.menu) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.closeMenu();
    }, { capture: true, signal: this.listeners.signal });
  }

  scrollPosition() {
    const buffer = this.term.buffer.active;
    this.bottom.hidden = buffer.type !== 'normal' || buffer.viewportY >= buffer.baseY;
  }

  down(event) {
    if (event.pointerType !== 'touch' || !this.term.element.contains(event.target)) return;
    this.cancelMotion();
    // xterm captures a touch on the scrollbar for its own drag.
    if (event.defaultPrevented) return;
    this.points.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
    if (this.points.size === 1) {
      this.drag = {
        id: event.pointerId, start: event.clientY, y: event.clientY, time: event.timeStamp,
        remainder: 0, velocity: 0, active: false,
      };
      this.hold = setTimeout(() => this.longPress(event), HOLD_MS);
    } else if (this.points.size === 2) {
      this.cancelHold();
      this.drag = null;
      this.pinch = { distance: this.distance(), size: this.font() };
      this.noLinkUntil = Date.now() + 350;
    }
  }

  move(event) {
    if (!this.points.has(event.pointerId)) return;
    const point = this.points.get(event.pointerId);
    if (Math.hypot(event.clientX - point.startX, event.clientY - point.startY) >= THRESHOLD) this.cancelHold();
    point.x = event.clientX;
    point.y = event.clientY;
    if (this.pinch) {
      event.preventDefault();
      if (this.points.size === 2 && this.pinch.distance > 0) {
        this.setFont(this.pinch.size * this.distance() / this.pinch.distance);
      }
      return;
    }
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId || (!drag.active && Math.abs(event.clientY - drag.start) < THRESHOLD)) return;
    if (!drag.active) {
      drag.active = true;
      this.el.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    const dy = drag.y - event.clientY;
    const elapsed = Math.max(1, event.timeStamp - drag.time);
    drag.velocity = .6 * drag.velocity + .4 * Math.min(2, Math.max(-2, dy / elapsed));
    drag.y = event.clientY;
    drag.time = event.timeStamp;
    this.pan(drag, dy, event);
  }

  distance() {
    const [a, b] = this.points.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  get pansHistory() {
    return this.term.buffer.active.type === 'normal' && this.term.modes.mouseTrackingMode === 'none';
  }

  pan(drag, dy, event) {
    const screen = this.el.querySelector('.xterm-screen');
    const height = screen.getBoundingClientRect().height / this.term.rows;
    if (!height) return;
    const pixels = drag.remainder + dy;
    const lines = Math.trunc(pixels / height);
    drag.remainder = pixels - lines * height;
    if (!lines) return;
    if (this.pansHistory) {
      this.term.scrollLines(lines);
    } else {
      // xterm sends one arrow or mouse report per wheel event, regardless of its line delta.
      for (let i = 0; i < Math.abs(lines); i++) {
        screen.dispatchEvent(new WheelEvent('wheel', {
          bubbles: true, cancelable: true, deltaY: Math.sign(lines), deltaMode: WheelEvent.DOM_DELTA_LINE,
          clientX: event.clientX, clientY: event.clientY,
        }));
      }
    }
  }

  up(event) {
    if (!this.points.delete(event.pointerId)) return;
    this.cancelHold();
    const drag = this.drag;
    this.drag = null;
    if (this.pinch || drag?.active) this.noLinkUntil = Date.now() + 350;
    if (this.points.size < 2) this.pinch = null;
    if (!drag?.active || !this.pansHistory || event.timeStamp - drag.time > 80) return;
    let velocity = drag.velocity;
    let from = performance.now();
    let remaining = 350;
    const step = (now) => {
      const ms = Math.min(34, now - from);
      from = now;
      remaining -= ms;
      velocity *= Math.pow(.86, ms / 16);
      if (Math.abs(velocity) < .03 || remaining <= 0 || !this.pansHistory) return;
      this.pan(drag, velocity * ms, event);
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  // Only this surface losing the finger ends the drag. Taking it over from the emulator's own
  // element, which a touch is held by first, makes that element say it lost it too.
  lostCapture(event) {
    if (event.target === this.el && this.points.has(event.pointerId)) this.cancel();
  }

  cancelMotion() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  cancel() {
    this.cancelMotion();
    this.cancelHold();
    this.points.clear();
    this.drag = this.pinch = null;
    this.closeMenu();
  }

  cancelHold() { clearTimeout(this.hold); }

  longPress(event) {
    const { x, y } = this.points.get(event.pointerId);
    const hit = terminalHit(this.term, x, y);
    if (!hit) return;
    const { line, cell, link } = hit;
    this.drag = null;
    this.held = event.pointerId;
    if (link) { this.link(event, link.url, link.text); return; }
    if (this.canUsePaths()) {
      const { text, positions } = logicalLine(this.term, line);
      const under = [...text.matchAll(/\S+/g)].find(({ 0: word, index }) => {
        const start = positions[index], end = positions[index + word.length - 1];
        return start.y * this.term.cols + start.x <= cell && cell <= end.y * this.term.cols + end.x;
      });
      if (under && this.openPathMenu(event, under[0])) return;
    }
    this.openSelection();
  }

  // A tap opens a web link in its usual place; holding it shows the places and Copy.
  link(event, url, value) {
    if (Date.now() < (this.noLinkUntil ?? 0) || this.drag?.active || this.pinch) return;
    event.preventDefault();
    this.closeMenu();
    const choices = this.linkChoices?.(url) ?? [];
    if (event.type !== 'pointerdown' && choices.length) {
      choices[0].run();
      return;
    }
    const item = (label, run) => menuItem(label, () => { this.closeMenu(); run(); });
    this.showMenu(event, url.href, [...choices.map(({ label, run }) => item(label, run)), item(t('terminal.copyLink'), () => copyToClipboard(value))]);
  }

  openPathMenu(event, selection) {
    if (!this.canUsePaths()) return false;
    const path = terminalPath(selection);
    if (!path) return false;
    event.preventDefault();
    const actions = terminalPathActions.map(([action, key]) => menuItem(t(key), () => { this.closeMenu(); this.usePath(action, path); }));
    actions.push(menuItem(t('common.copy'), () => { this.closeMenu(); copyToClipboard(selection); }));
    this.showMenu(event, path, actions);
    return true;
  }

  showMenu(event, destination, actions) {
    this.closeMenu();
    this.menu = h('div', { class: 'menu terminal-url-menu', role: 'menu' },
      h('div', { class: 'terminal-url-destination' }, destination), ...actions);
    this.el.append(this.menu);
    const rect = this.el.getBoundingClientRect();
    this.menu.style.left = Math.max(0, Math.min(event.clientX - rect.left, rect.width - this.menu.offsetWidth)) + 'px';
    this.menu.style.top = Math.max(0, Math.min(event.clientY - rect.top, rect.height - this.menu.offsetHeight)) + 'px';
  }

  closeMenu() {
    this.menu?.remove();
    this.menu = null;
  }

  destroy() {
    this.cancel();
    this.listeners.abort();
    for (const subscription of this.subscriptions) subscription.dispose();
    this.bottom.remove();
  }
}
