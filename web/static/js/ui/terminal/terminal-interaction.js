import { copyToClipboard } from '../clipboard.js';
import { h } from '../../core/dom.js';
import { dropdown } from '../menu.js';
import { t } from '../../core/i18n.js';
import { fileTarget, pathTokens, terminalPath, terminalPathActions, trimClosingParens, unfinishedPath } from './terminal-path.js';

const THRESHOLD = 6;
const HOLD_MS = 500;
const encoder = new TextEncoder();

function terminalUrl(value) {
  if (!/^https?:\/\/[^/\\?#]/i.test(value) || /[\u0000-\u0020\u007f-\u009f]/u.test(value) || encoder.encode(value).length > 4096) return null;
  if (value.slice(value.indexOf('://') + 3).split(/[/?#]/, 1)[0].match(/[@\\]/)) return null;
  try {
    const url = new URL(value);
    if (url.hostname && !url.username && !url.password) return { url, text: value };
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

// Some TUIs print a parenthesized path over several independent rows. Join
// only a closed path target, retaining the original cells for hit testing.
export function pathLine(term, y, line = logicalLine(term, y)) {
  const continuation = /^\s*[^()\s]+(?:\)|\s*$)/;
  let first = line.positions[0]?.y;
  if (!first) return line;
  const rows = [line];
  // A row can finish one path and start another. Find the opening of the
  // leading fragment even when the trailing fragment has its own opening.
  while (first > 1 && rows.length < 8 && continuation.test(rows[0].text)) {
    const previous = logicalLine(term, first - 1);
    first = previous.positions[0]?.y;
    if (!first) break;
    rows.unshift(previous);
    if (unfinishedPath.test(previous.text)) break;
    if (previous.text.includes(')')) break;
  }
  if (!unfinishedPath.test(rows[0].text)) rows.splice(0, rows.length - 1);
  let closed = rows.length > 1 && line.text.includes(')') ? rows.length : 0;
  if (unfinishedPath.test(line.text) || (rows.length > 1 && !closed)) {
    while (rows.length < 8) {
      const next = logicalLine(term, rows.at(-1).positions.at(-1).y + 1);
      if (!continuation.test(next.text)) break;
      rows.push(next);
      if (next.text.includes(')')) {
        closed = rows.length;
        break;
      }
    }
  }
  if (!closed) return line;
  const combined = { text: '', positions: [] };
  for (let i = 0; i < closed; i++) {
    const row = rows[i];
    const from = i ? row.text.search(/\S/) : 0;
    const end = row.text.trimEnd().length;
    combined.text += row.text.slice(from, end);
    combined.positions.push(...row.positions.slice(from, end));
  }
  return combined;
}

function links(term, y, { text, positions } = logicalLine(term, y)) {
  const found = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const value = trimClosingParens(match[0].replace(/[.,;!?]+$/, ''));
    const link = terminalUrl(value);
    if (!link) continue;
    const start = positions[match.index];
    const end = positions[match.index + value.length - 1];
    if (start.y <= y && y <= end.y) found.push({
      ...link, range: { start, end },
    });
  }
  return found;
}

// A held touch and a right press can both arrive without a hover.
export function terminalCell(term, x, y) {
  const screen = term.element.querySelector('.xterm-screen')?.getBoundingClientRect();
  if (!screen?.width || !screen.height) return;
  const position = (x - screen.left) / screen.width;
  const row = Math.floor((y - screen.top) / screen.height * term.rows);
  if (position < 0 || position >= 1 || row < 0 || row >= term.rows) return;
  const col = 1 + Math.floor(position * term.cols);
  const line = 1 + row + term.buffer.active.viewportY;
  return { line, cell: line * term.cols + col };
}

function terminalHit(term, x, y) {
  const position = terminalCell(term, x, y);
  if (!position) return;
  const { line, cell } = position;
  const logical = logicalLine(term, line);
  const link = links(term, line, logical).find(({ range: { start, end } }) =>
    start.y * term.cols + start.x <= cell && cell <= end.y * term.cols + end.x);
  if (link) return { link };
  const { text, positions } = pathLine(term, line, logical);
  for (const { index, length, path, word, joined } of pathTokens(text, positions)) {
    const start = positions[index], end = positions[index + length - 1];
    if (start.y * term.cols + start.x <= cell && cell <= end.y * term.cols + end.x) return { path, word, joined };
  }
  return {};
}

export function installTerminalLinks(term, activate) {
  const previous = term.options.linkHandler;
  const target = value => {
    const path = fileTarget(value);
    return path ? { path } : terminalUrl(value);
  };
  let hovered = null;
  const leave = () => { hovered = null; };
  const makeLink = (text, range, link) => ({
    text, range, activate: event => activate(event, link), hover: () => { hovered = link; }, leave,
  });
  const handler = {
    // xterm otherwise discards OSC 8 file links before our allowlist sees them.
    allowNonHttpProtocols: true,
    hover: (_event, value) => { hovered = target(value); }, leave,
    activate: (event, value) => {
      const link = target(value);
      if (link) activate(event, link);
    },
  };
  term.options.linkHandler = handler;
  const provider = term.registerLinkProvider({ provideLinks: (line, done) =>
    done(links(term, line).map(link => makeLink(link.text, link.range, link))) });
  return {
    makeLink,
    get hasHoveredLink() { return !!hovered; },
    // The link under the pointer, for a menu of what to do with it.
    linkAt(event) {
      if (hovered) return hovered;
      const hit = terminalHit(term, event.clientX, event.clientY);
      return hit?.link ?? (hit?.path && !term.hasSelection() ? hit : null);
    },
    dispose() {
      provider.dispose();
      if (term.options.linkHandler === handler) term.options.linkHandler = previous;
    },
  };
}

export class TerminalInteraction {
  // `linkChoices(link)`: destinations and Copy link, the usual place first ([{ label, run }]).
  constructor({ el, screen, term, font, setFont, openSelection, canUsePaths, usePath, linkChoices, tapToType }) {
    Object.assign(this, { el, term, font, setFont, openSelection, canUsePaths, usePath, linkChoices, tapToType });
    this.points = new Map();
    this.listeners = new AbortController();
    this.bottom = h('button', {
      class: 'btn on-dark compact terminal-bottom', type: 'button', hidden: true,
      onclick: () => { this.cancelMotion(); this.term.scrollToBottom(); },
    }, t('terminal.latest'));
    this.el.append(this.bottom);
    this.subscriptions = [
      term.onScroll(() => this.scrollPosition()), term.onRender(() => this.scrollPosition()),
      installTerminalLinks(term, (event, link) => this.link(event, link)),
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
        } else if (type === 'contextmenu' && (event.shiftKey || this.term.modes.mouseTrackingMode === 'none') && this.openPathMenu(event, this.term.getSelection())) {
          event.stopImmediatePropagation();
        }
      }, capture);
    }
    for (const [type, callback] of [
      ['pointerdown', this.down], ['pointermove', this.move], ['pointerup', this.up],
      ['pointercancel', this.cancel], ['lostpointercapture', this.lostCapture],
    ]) this.el.addEventListener(type, (event) => callback.call(this, event), options);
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
    const tapped = this.hold != null && this.drag?.id === event.pointerId && !this.drag.active;
    this.cancelHold();
    const drag = this.drag;
    this.drag = null;
    if (tapped) {
      const hit = terminalHit(this.term, event.clientX, event.clientY);
      if (hit?.path && this.canUsePaths()) {
        this.noLinkUntil = Date.now() + 350;
        this.usePath('open', hit.path, { event, joined: hit.joined });
      } else if (hit && !hit.link) this.tapToType?.();
    }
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
    this.menu?.close();
  }

  cancelHold() { clearTimeout(this.hold); this.hold = null; }

  longPress(event) {
    const { x, y } = this.points.get(event.pointerId);
    const hit = terminalHit(this.term, x, y);
    if (!hit) return;
    const { path, link } = hit;
    this.drag = null;
    this.held = event.pointerId;
    if (link) { this.link(event, link); return; }
    if (path && this.openPathMenu(event, hit.word, path)) return;
    this.openSelection();
  }

  // A tap opens a web link in its usual place; holding it shows the places and Copy.
  link(event, link) {
    if (Date.now() < (this.noLinkUntil ?? 0) || this.drag?.active || this.pinch) return;
    event.preventDefault();
    this.menu?.close();
    if (link.path) {
      if (this.canUsePaths()) this.usePath('open', link.path, { event });
      return;
    }
    const choices = this.linkChoices?.(link) ?? [];
    if (event.type !== 'pointerdown' && choices.length && !choices[0].ask) {
      choices[0].run();
      return;
    }
    this.showMenu(event, link.url.href, choices);
  }

  openPathMenu(event, selection, path = terminalPath(selection)) {
    if (!this.canUsePaths()) return false;
    if (!path) return false;
    event.preventDefault();
    const actions = terminalPathActions.map(([action, key]) => ({ label: t(key), run: () => this.usePath(action, path) }));
    actions.push({ label: t('common.copy'), run: () => copyToClipboard(selection) });
    this.showMenu(event, path, actions);
    return true;
  }

  showMenu(event, destination, actions) {
    this.menu?.close();
    this.menu = dropdown(Symbol(), null, item => [
      h('div', { class: 'terminal-url-destination' }, destination),
      ...actions.map(({ label, run }) => item(label, run)),
    ], { className: 'terminal-url-menu', onClose: () => {
      this.menu.el.remove();
      this.menu = null;
    } });
    this.el.append(this.menu.el);
    this.menu.open({ x: event.clientX, y: event.clientY });
  }

  destroy() {
    this.cancel();
    this.listeners.abort();
    for (const subscription of this.subscriptions) subscription.dispose();
    this.bottom.remove();
  }
}
