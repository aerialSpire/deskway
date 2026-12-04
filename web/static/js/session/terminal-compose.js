import { h } from '../dom.js';
import { store } from '../env.js';
import { t } from '../i18n.js';

const drafts = new Map();

export class TerminalCompose {
  constructor(view) {
    this.view = view;
    this.s = view.s;
    this.key = `deskway.compose.${this.s.device.id}`;
    if (!drafts.has(this.key)) drafts.set(this.key, new Map());
    this.drafts = drafts.get(this.key);
    this.input = h('textarea', {
      class: 'input on-dark', rows: '3', 'aria-label': t('terminal.compose'), placeholder: t('terminal.composePlaceholder'),
    });
    this.input.addEventListener('input', () => this.save());
    this.input.addEventListener('focus', () => this.s.osk.composeFocus(true));
    this.input.addEventListener('blur', () => this.s.osk.composeFocus(false));
    const action = (label, run, primary = false) => h('button', {
      class: primary ? 'btn on-dark primary compact' : 'btn on-dark compact', type: 'button', onclick: run,
    }, t(label));
    const close = h('button', { class: 'btn on-dark text compact', type: 'button',
      'aria-label': t('terminal.closeCompose'), title: t('terminal.closeCompose'), onclick: () => this.close(true),
    }, '×');
    this.pasteButton = action('terminal.pasteOnly', () => this.send(false));
    this.sendButton = action('terminal.sendCompose', () => this.send(true), true);
    this.el = h('div', { class: 'terminal-compose', hidden: true }, this.input,
      h('div', { class: 'terminal-compose-actions' }, this.pasteButton, this.sendButton, close));
    this.updateButtons();
    this.el.addEventListener('keydown', (e) => this.keyDown(e));
    this.el.addEventListener('keyup', (e) => e.stopPropagation());
  }

  get opened() { return !this.el.hidden; }

  button(className, beforeOpen = () => {}) {
    return h('button', { class: className, type: 'button', onclick: () => {
      beforeOpen();
      this.open();
    } }, t('terminal.compose'));
  }

  restore(id) {
    if (this.opened && this.id === id) return;
    this.id = id;
    if (store.get(this.key) === '1') this.show();
  }

  open() {
    if (!this.view.stream?.attached || !this.view.terminalVisible) return;
    this.id = this.view.stream.id;
    store.set(this.key, '1');
    if (!this.opened) this.show();
    this.input.focus({ preventScroll: true });
  }

  show() {
    this.input.value = this.drafts.get(this.id) ?? '';
    this.updateButtons();
    this.el.hidden = false;
    this.s.layout();
  }

  close(explicit = false) {
    if (!this.opened) return;
    if (explicit) store.set(this.key, '0');
    this.input.blur();
    this.el.hidden = true;
    if (explicit) this.s.stage.focus({ preventScroll: true });
    this.s.layout();
  }

  save() {
    if (this.input.value) this.drafts.set(this.id, this.input.value);
    else this.drafts.delete(this.id);
    this.updateButtons();
  }

  updateButtons() {
    this.pasteButton.disabled = !this.input.value;
    this.sendButton.disabled = !this.input.value;
  }

  insert(text) {
    this.input.setRangeText(text, this.input.selectionStart, this.input.selectionEnd, 'end');
    this.save();
  }

  send(enter) {
    if (this.view.paste(this.input.value, enter)) {
      this.input.value = '';
      this.save();
      this.input.focus({ preventScroll: true });
    }
  }

  keyDown(e) {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229 || this.s.osk.orientation() !== 'landscape') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close(true);
    } else if (e.target === this.input && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) this.send(true);
    }
  }
}
