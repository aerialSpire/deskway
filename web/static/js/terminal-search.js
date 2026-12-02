import { h } from './dom.js';
import { SearchAddon } from '../vendor/addon-search.mjs';

export class TerminalSearch {
  constructor(labels, focusTerminal) {
    this.focusTerminal = focusTerminal;
    this.addons = new WeakMap();
    this.input = h('input', { class: 'input', type: 'search', autocomplete: 'off', spellcheck: 'false' });
    this.previous = h('button', { class: 'btn compact', type: 'button', onclick: () => this.find(false) }, '↑');
    this.next = h('button', { class: 'btn compact', type: 'submit' }, '↓');
    this.dismiss = h('button', { class: 'btn compact', type: 'button', onclick: () => this.close(true) }, '×');
    this.el = h('form', { class: 'terminal-search', role: 'search', hidden: true }, this.input, this.previous, this.next, this.dismiss);
    this.labels(labels);
    this.el.addEventListener('submit', (e) => { e.preventDefault(); this.find(true); });
    this.el.addEventListener('keydown', (e) => { this.escape(e); e.stopPropagation(); });
    this.el.addEventListener('keyup', (e) => e.stopPropagation());
    this.input.addEventListener('input', () => this.find(false, true));
  }

  labels({ search, previous, next, close }) {
    this.el.setAttribute('aria-label', search);
    this.input.setAttribute('aria-label', search);
    this.previous.setAttribute('aria-label', previous);
    this.next.setAttribute('aria-label', next);
    this.dismiss.setAttribute('aria-label', close);
  }

  open(term, surface) {
    if (term?.buffer.active.type !== 'normal') return;
    if (term !== this.term) {
      this.close();
      this.term = term;
      this.buffer = term.buffer.onBufferChange(() => this.close(this.el.contains(document.activeElement)));
      if (!this.addons.has(term)) {
        // Search highlights use xterm's decoration API.
        term.options.allowProposedApi = true;
        const addon = new SearchAddon();
        term.loadAddon(addon);
        this.addons.set(term, addon);
      }
      surface.insertBefore(this.el, term.element.parentElement);
      surface.classList.add('terminal-search-open');
      this.el.hidden = false;
      const css = getComputedStyle(surface);
      const color = (name) => css.getPropertyValue(name).trim();
      this.options = { decorations: {
        matchBackground: color('--dark-key-down'), matchOverviewRuler: color('--dark-quiet'),
        activeMatchBorder: color('--accent'), activeMatchColorOverviewRuler: color('--accent'),
      } };
      if (this.input.value) this.find(false, true);
    }
    this.input.focus({ preventScroll: true });
    this.input.select();
  }

  find(next, incremental = false) {
    const addon = this.addons.get(this.term);
    if (!addon) return;
    const options = { ...this.options, incremental };
    if (next) addon.findNext(this.input.value, options);
    else addon.findPrevious(this.input.value, options);
    this.reveal();
  }

  reveal() {
    const match = this.term?.getSelectionPosition();
    if (!match) return;
    const { viewportY } = this.term.buffer.active;
    if (match.start.y < viewportY || match.end.y >= viewportY + this.term.rows) {
      this.term.scrollToLine(Math.min(match.start.y, match.end.y - this.term.rows + 1));
    }
  }

  escape(event) {
    if (!this.term || event.key !== 'Escape' || event.isComposing) return false;
    event.preventDefault();
    event.stopPropagation();
    this.close(true);
    return true;
  }

  close(focus = false) {
    if (!this.term) return;
    this.addons.get(this.term).clearDecorations();
    if (this.input.value) this.term.clearSelection();
    this.buffer.dispose();
    this.term = null;
    this.el.parentElement.classList.remove('terminal-search-open');
    this.el.hidden = true;
    this.el.remove();
    if (focus) this.focusTerminal();
  }
}
