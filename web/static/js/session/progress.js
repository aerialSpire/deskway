// The progress card: one small line at the top right of the screen (in the session's stack),
// the progress filling it, saying how a file transfer or a clipboard exchange goes or how it
// ended. For transfers in progress, a card appears only after SHOW_AFTER.
//
// Every note over the picture is one of these cards (style.css .note-card): noteCard() makes a
// standing one that its owner shows, hides and fills; Progress draws one that comes and goes.
//
// Public surface: SHOW_AFTER, percent(done, total), whyText(code), noteCard(cls, ...children),
// noteButton(attrs, ...children), closeButton(label, run), class Progress: el, draw(card),
// setPercent(p), remove().
import { h, keepEvents, svg, ICONS } from '../dom.js';
import { t } from '../i18n.js';

export const SHOW_AFTER = 500;

export const percent = (done, total) => (total ? Math.min(100, Math.floor((done / total) * 100)) : 0);

// Why a transfer or a clipboard exchange ended, by the code the computer (or this page) gives.
const WHY = {
  locked: 'xfer.why.locked', big: 'xfer.why.big', unsupported: 'xfer.why.unsupported', io: 'xfer.why.io',
  size: 'xfer.why.size', image: 'xfer.why.image', gone: 'xfer.why.gone', net: 'xfer.why.net',
  timeout: 'xfer.why.timeout', denied: 'clip.denied',
};
export const whyText = (code) => t(WHY[code] || 'xfer.failed');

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
