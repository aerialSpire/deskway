import { h, svg } from '../core/dom.js';
import { ICONS } from './controls.js';
import { store } from '../core/env.js';
import { t } from '../core/i18n.js';

const drafts = new Map();

export class ComposeBox {
  constructor({ deviceId, target, composeFocus, layout, focusStage, orientation }) {
    Object.assign(this, { target, layout, focusStage, orientation });
    this.key = `deskway.compose.${deviceId}`;
    if (!drafts.has(this.key)) drafts.set(this.key, new Map());
    this.drafts = drafts.get(this.key);
    this.pending = new Map();
    this.input = h('textarea', {
      class: 'input on-dark', rows: '2', 'aria-label': t('terminal.compose'), placeholder: t('terminal.composePlaceholder'),
    });
    this.input.addEventListener('input', () => this.save());
    this.input.addEventListener('focus', () => composeFocus(true));
    this.input.addEventListener('blur', () => composeFocus(false));
    this.closeButton = h('button', { class: 'btn on-dark compact compose-close', type: 'button',
      'aria-label': t('terminal.closeCompose'), title: t('terminal.closeCompose'), onclick: () => this.close(true),
    }, svg(ICONS.close));
    this.actionButtons = [];
    this.actionRow = h('div', { class: 'compose-actions' }, this.closeButton);
    this.el = h('div', { class: 'compose-box compose-surface', hidden: true }, this.input, this.actionRow);
    this.el.addEventListener('keydown', (e) => this.keyDown(e));
    this.el.addEventListener('keyup', (e) => e.stopPropagation());
  }

  get opened() { return !this.el.hidden; }

  get context() { return this.target()?.composeContext; }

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
    const { composeActions } = this.target();
    this.actions = composeActions;
    this.primaryAction = composeActions.find((action) => action.primary);
    this.actionButtons = composeActions.map((action) => h('button', {
      class: action.primary ? 'btn on-dark primary compact' : 'btn on-dark compact',
      type: 'button', onclick: () => this.send(action),
    }, t(action.label)));
    this.actionRow.replaceChildren(this.closeButton, ...this.actionButtons);
    this.input.value = this.drafts.get(this.id) ?? '';
    this.updateButtons();
    this.el.hidden = false;
    this.resize ??= new ResizeObserver(() => { if (this.opened) this.layout(); });
    this.resize.observe(this.el);
  }

  close(explicit = false) {
    if (!this.opened) return;
    if (explicit) store.set(this.key, '0');
    this.resize.disconnect();
    this.el.hidden = true;
    this.input.blur();
    if (explicit) this.focusStage();
    this.layout();
  }

  save() {
    if (this.input.value) this.drafts.set(this.id, this.input.value);
    else this.drafts.delete(this.id);
    this.updateButtons();
  }

  setSending(sending) {
    if (sending === this.sending) return;
    this.sending = sending;
    this.updateButtons();
  }

  updateButtons() {
    const pending = this.pending.get(this.id);
    for (const [index, button] of this.actionButtons.entries()) {
      const action = this.actions[index];
      button.disabled = !!pending || !this.input.value;
      const label = t(this.sending && pending === action.label ? 'terminal.sending' : action.label);
      if (button.textContent !== label) button.textContent = label;
    }
  }

  insert(text) {
    this.input.setRangeText(text, this.input.selectionStart, this.input.selectionEnd, 'end');
    this.save();
  }

  appendDraft(id, text) {
    if (id === undefined) return;
    const draft = (this.drafts.get(id) ?? '') + text;
    this.drafts.set(id, draft);
    if (this.opened && this.id === id) {
      this.input.value = draft;
      this.updateButtons();
    }
  }

  send(action) {
    const id = this.id;
    const text = this.input.value;
    if (!text || this.pending.has(id)) return;
    const receipt = action.send(text);
    if (!receipt) return;
    if (receipt === true) {
      this.clearSentDraft(id, text);
      this.input.focus({ preventScroll: true });
      return;
    }
    this.pending.set(id, action.label);
    this.updateButtons();
    receipt.then((ok) => {
      this.pending.delete(id);
      if (ok?.recovered !== undefined) {
        const draft = this.drafts.get(id);
        if (draft?.startsWith(text)) {
          const next = ok.recovered + draft.slice(text.length);
          if (next) this.drafts.set(id, next);
          else this.drafts.delete(id);
          if (this.id === id) this.input.value = next;
        }
        if (this.id === id) this.updateButtons();
      } else if (ok) this.clearSentDraft(id, text);
      else if (this.id === id) this.updateButtons();
    });
  }

  clearSentDraft(id, text) {
    if (this.drafts.get(id) === text) this.drafts.delete(id);
    if (this.id !== id) return;
    if (this.input.value === text) this.input.value = '';
    this.updateButtons();
  }

  keyDown(e) {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229 || this.orientation() !== 'landscape') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close(true);
    } else if (e.target === this.input && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) this.send(this.primaryAction);
    }
  }
}
