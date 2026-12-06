import { h } from '../dom.js';
import { store } from '../env.js';
import { t } from '../i18n.js';

const drafts = new Map();

export class ComposeBox {
  constructor(s) {
    this.s = s;
    this.key = `deskway.compose.${this.s.device.id}`;
    if (!drafts.has(this.key)) drafts.set(this.key, new Map());
    this.drafts = drafts.get(this.key);
    this.input = h('textarea', {
      class: 'input on-dark', rows: '3', 'aria-label': t('terminal.compose'), placeholder: t('terminal.composePlaceholder'),
    });
    this.input.addEventListener('input', () => this.save());
    this.input.addEventListener('focus', () => this.s.osk.composeFocus(true));
    this.input.addEventListener('blur', () => this.s.osk.composeFocus(false));
    this.closeButton = h('button', { class: 'btn on-dark text compact', type: 'button',
      'aria-label': t('terminal.closeCompose'), title: t('terminal.closeCompose'), onclick: () => this.close(true),
    }, '×');
    this.actionButtons = [];
    this.actionRow = h('div', { class: 'compose-actions' }, this.closeButton);
    this.el = h('div', { class: 'compose-box', hidden: true }, this.input, this.actionRow);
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

  get context() { return this.s.content?.keyboardInput?.composeContext; }

  sync() {
    const id = this.context;
    if (id === this.id) return;
    this.id = id;
    if (id !== undefined && store.get(this.key) === '1') this.show();
    else this.close();
  }

  open() {
    const id = this.context;
    if (id === undefined) return;
    this.id = id;
    store.set(this.key, '1');
    if (!this.opened) this.show();
    this.input.focus({ preventScroll: true });
  }

  show() {
    const { composeActions } = this.s.content.keyboardInput;
    this.primaryAction = composeActions.find((action) => action.primary);
    this.actionButtons = composeActions.map((action) => h('button', {
      class: action.primary ? 'btn on-dark primary compact' : 'btn on-dark compact',
      type: 'button', onclick: () => this.send(action),
    }, t(action.label)));
    this.actionRow.replaceChildren(...this.actionButtons, this.closeButton);
    this.input.value = this.drafts.get(this.id) ?? '';
    this.updateButtons();
    this.el.hidden = false;
    this.resize ??= new ResizeObserver(() => { if (this.opened) this.s.layout(); });
    this.resize.observe(this.el);
  }

  close(explicit = false) {
    if (!this.opened) return;
    if (explicit) store.set(this.key, '0');
    this.resize.disconnect();
    this.el.hidden = true;
    this.input.blur();
    if (explicit) this.s.stage.focus({ preventScroll: true });
    this.s.layout();
  }

  save() {
    if (this.input.value) this.drafts.set(this.id, this.input.value);
    else this.drafts.delete(this.id);
    this.updateButtons();
  }

  updateButtons() {
    for (const button of this.actionButtons) button.disabled = !this.input.value;
  }

  insert(text) {
    this.input.setRangeText(text, this.input.selectionStart, this.input.selectionEnd, 'end');
    this.save();
  }

  send(action) {
    if (action.send(this.input.value)) {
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
      if (!e.repeat) this.send(this.primaryAction);
    }
  }
}
