// The progress card: one small line at the top right of the screen (in the session's stack),
// the progress filling it, saying how a file transfer or a clipboard exchange goes or how it
// ended. For transfers in progress, a card appears only after SHOW_AFTER.
//
// Every note over the picture is one of these cards (styles/components/note-card.css): noteCard() makes a
// standing one that its owner shows, hides and fills; Progress draws one that comes and goes.
//
// Public surface: SHOW_AFTER, percent(done, total), noteCard(cls, ...children),
// noteButton(attrs, ...children), closeButton(label, run), class Progress: el, draw(card),
// setPercent(p), remove().
import { h, keepEvents, svg } from '../core/dom.js';
import { ICONS } from './controls.js';
import { t } from '../core/i18n.js';

export const SHOW_AFTER = 500;

export const percent = (done, total) => (total ? Math.min(100, Math.floor((done / total) * 100)) : 0);

export const noteCard = (cls, ...children) => h('div', { class: `note-card${cls ? ` ${cls}` : ''}`, role: 'status' }, ...children);

// The buttons a note carries: small dark buttons, the primary one in the accent.
export const noteButton = (attrs, ...children) =>
  h('button', { type: 'button', ...attrs, class: `btn on-dark mini${attrs.class ? ` ${attrs.class}` : ''}` }, ...children);
export const closeButton = (label, run) => noteButton({ class: 'icon', 'aria-label': label, onclick: run }, svg(ICONS.close));

export class Progress {
  // `cls`: the card's own class beside `note-card` (the clipboard's is `clip-note`).
  constructor(stack, cls = '') {
    this.stack = stack;
    this.cls = cls;
    this.el = null;
  }

  // The whole card: { tone ('ok' | 'bad' | null), icon, label, pct (number, or null for none),
  // thumbnail (optional node), detail (optional), wrap (stack and wrap the text), more (how many wait),
  // actions: [{ text, run, accent }], close: { label, run } }.
  draw({ tone = null, icon = null, thumbnail, label, detail, wrap = false, pct = null, more = 0, actions = [], close }) {
    if (!this.el) {
      this.el = noteCard(this.cls);
      const keepFocus = (e) => { if (e.target.closest('button')) e.preventDefault(); };
      this.el.addEventListener('pointerdown', keepFocus, true);
      this.el.addEventListener('mousedown', keepFocus, true);
      keepEvents(this.el, ['pointerdown', 'pointermove', 'touchstart', 'contextmenu', 'wheel']);
      this.stack.append(this.el);
    }
    this.el.classList.toggle('bad', tone === 'bad');
    this.el.classList.toggle('ok', tone === 'ok');
    this.el.style.setProperty('--p', `${pct || 0}%`);
    const name = h('span', { class: 'x-name' }, label);
    const description = detail ? h('span', { class: 'x-detail' }, detail) : null;
    this.el.replaceChildren(...[
      icon ? h('span', { 'aria-hidden': 'true' }, icon) : null,
      thumbnail,
      ...(wrap ? [h('span', { class: 'text' }, name, description)] : [name, description]),
      pct === null ? null : h('span', { class: 'x-pct' }, `${pct}%`),
      more > 0 ? h('span', { class: 'x-more' }, ` · ${t('xfer.more', { n: more })}`) : null,
      ...actions.map((a) => noteButton({ class: a.accent ? 'primary' : '', onclick: a.run }, a.text)),
      close ? closeButton(close.label, close.run) : null,
    ].filter(Boolean));
  }

  setDetail(text) {
    const detail = this.el?.querySelector('.x-detail');
    if (detail) detail.textContent = text;
  }

  // Only the number, while the rest stays as drawn.
  setPercent(p) {
    if (!this.el) return;
    this.el.style.setProperty('--p', `${p}%`);
    const pct = this.el.querySelector('.x-pct');
    if (pct) pct.textContent = `${p}%`;
  }

  remove() {
    if (this.el) { this.el.remove(); this.el = null; }
  }
}

// Only actionable clipboard offers expire. Redrawing the same offer does not extend it.
const CLIPBOARD_OFFER_MS = 8000;
export class ClipboardNote extends Progress {
  constructor(stack) {
    super(stack, 'clip-note');
  }

  drawOffer(offer, options) {
    this.draw(options);
    if (this.offer === offer) return;
    this.stopExpiry();
    this.offer = offer;
    const events = this.events = new AbortController();
    const restart = () => {
      clearTimeout(this.expiry);
      this.expiry = setTimeout(options.close.run, CLIPBOARD_OFFER_MS);
    };
    for (const type of ['pointerenter', 'pointerdown', 'focusin', 'keydown']) {
      this.el.addEventListener(type, restart, { signal: events.signal });
    }
    restart();
  }

  stopExpiry() {
    clearTimeout(this.expiry);
    this.events?.abort();
    this.offer = null;
  }

  remove() {
    this.stopExpiry();
    super.remove();
  }
}

// A small mark of how something goes, one size: the turning ring while it works, else a dot of its tone. A terminal's
// badge shows it, and so does a computer's state while it connects.
export function progressMark(tone, slot = h('span', { class: 'terminal-progress', 'aria-hidden': 'true' })) {
  if (slot.dataset.tone !== tone) {
    slot.dataset.tone = tone;
    const working = tone === 'working';
    const className = working ? 'terminal-progress-ring' : `dot ${tone}`.trimEnd();
    const mark = slot.firstElementChild;
    if (mark && mark.classList.contains('terminal-progress-ring') === working) mark.className = className;
    else slot.replaceChildren(h('span', { class: className }));
  }
  return slot;
}
