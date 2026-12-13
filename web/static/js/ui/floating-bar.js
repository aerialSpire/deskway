import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';

// A bar over the content, with a tab that brings it back after it slides away: the desktop's actions in full screen.
// `mark` is drawn in the tab; `panelOpen` and focus inside keep it out.
export class FloatingBar {
  constructor({ el, mark, panelOpen = () => false, pinned = () => false, onShow = () => {} }) {
    Object.assign(this, { el, panelOpen, pinned, onShow });
    this.tab = h('button', { class: 'toolbar-tab', type: 'button', 'aria-label': t('tb.showToolbar'),
      onclick: () => this.show() }, mark);
    this.listeners = new AbortController();
    const options = { signal: this.listeners.signal };
    this.tab.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') this.show(); }, options);
    el.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.hover = true;
      clearTimeout(this.timer);
    }, options);
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.hover = false;
      this.hideSoon(800);
    }, options);
    el.addEventListener('click', (e) => {
      if (e.pointerType !== 'mouse') this.hover = false;
      this.hideSoon(1500);
    }, options);
    el.addEventListener('focusout', () => this.hideSoon(800), options);
  }

  get visible() { return this.el.classList.contains('shown'); }

  show() {
    this.el.classList.add('shown');
    this.onShow();
    this.hideSoon(3000);
  }

  hideSoon(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.hover && !this.panelOpen() && !this.el.contains(document.activeElement)) this.hide();
    }, ms);
  }

  hide({ force = false } = {}) {
    clearTimeout(this.timer);
    if (force || !this.pinned()) this.el.classList.remove('shown');
  }

  destroy() {
    clearTimeout(this.timer);
    this.listeners.abort();
  }
}
