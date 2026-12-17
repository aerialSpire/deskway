import { h, keepEvents } from '../../core/dom.js';
import { SearchAddon } from '../../../vendor/addon-search.mjs';

export class TerminalSearch {
  constructor(labels, focusTerminal) {
    this.focusTerminal = focusTerminal;
    this.input = h('input', { class: 'input', type: 'search', autocomplete: 'off', spellcheck: 'false' });
    this.previous = h('button', { class: 'btn compact', type: 'button', onclick: () => this.find(false) }, '↑');
    this.next = h('button', { class: 'btn compact', type: 'submit' }, '↓');
    this.dismiss = h('button', { class: 'btn compact', type: 'button', onclick: () => this.close(true) }, '×');
    this.el = h('form', { class: 'terminal-search', role: 'search' }, this.input, this.previous, this.next, this.dismiss);
    this.labels(labels);
    this.el.addEventListener('submit', (e) => { e.preventDefault(); this.find(true); });
    keepEvents(this.el, ['keydown', 'keyup']);
    this.input.addEventListener('input', () => this.find(false, true));
    this.input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      e.preventDefault();
      this.find(false);
    });
  }

  labels({ search, previous, next, close }) {
    this.el.setAttribute('aria-label', search);
    this.input.setAttribute('aria-label', search);
    this.previous.setAttribute('aria-label', previous);
    this.next.setAttribute('aria-label', next);
    this.dismiss.setAttribute('aria-label', close);
  }

  open(term, surface) {
    if (term !== this.term) {
      this.close();
      this.term = term;
      // Search highlights use xterm's decoration API.
      term.options.allowProposedApi = true;
      this.addon = new SearchAddon();
      term.loadAddon(this.addon);
      surface.append(this.el);
      const css = getComputedStyle(surface);
      const color = (name) => css.getPropertyValue(name).trim();
      this.options = { decorations: {
        matchBackground: color('--terminal-match'), matchOverviewRuler: color('--terminal-match'),
        activeMatchBorder: color('--accent'), activeMatchColorOverviewRuler: color('--accent'),
      } };
      if (this.input.value) this.find(false, true);
    }
    this.input.focus({ preventScroll: true });
    this.input.select();
  }

  find(next, incremental = false) {
    if (!this.addon) return;
    const options = { ...this.options, incremental };
    if (next) this.addon.findNext(this.input.value, options);
    else this.addon.findPrevious(this.input.value, options);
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

  navigate(event, mac) {
    if (!this.term || event.isComposing || event.altKey || event.ctrlKey) return false;
    if (!(mac ? event.metaKey && event.code === 'KeyG' : !event.metaKey && event.code === 'F3')) return false;
    event.preventDefault();
    event.stopPropagation();
    this.find(!event.shiftKey);
    return true;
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
    this.addon.dispose();
    this.addon = null;
    if (this.input.value) this.term.clearSelection();
    this.term = null;
    this.el.remove();
    if (focus) this.focusTerminal();
  }
}
