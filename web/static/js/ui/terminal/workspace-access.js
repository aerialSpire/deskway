import { h, svg } from '../../core/dom.js';
import { bindTexts, t } from '../../core/i18n.js';
import { passwordField } from '../password-field.js';

import { ICONS } from '../controls.js';
import { busy } from '../waiting.js';

export class WorkspaceAccessCard {
  constructor({ id, unlock, desktop }) {
    Object.assign(this, { id, requestUnlock: unlock, desktop });
    this.el = h('section', { class: 'workspace-access', hidden: true });
    for (const type of ['keydown', 'keyup']) {
      this.el.addEventListener(type, (event) => event.stopPropagation());
    }
  }

  show(access, visible) {
    this.el.hidden = !visible || !access?.reason;
    if (!visible && this.input) this.input.value = '';
    if (access === this.access) return;
    this.access = access;
    this.destroy();
    this.pending = false;
    this.el.replaceChildren();
    if (!access?.reason) return;
    if (access.reason !== 'locked') {
      this.el.append(h('p', { class: 'dialog', role: 'status', 'data-i18n': `workspace.${access.reason}` }, t(`workspace.${access.reason}`)));
      return;
    }
    const { account } = access;
    this.input = h('input', { id: `workspace-password-${this.id}`, class: 'input', type: 'password',
      autocomplete: 'off', required: true, maxlength: 1024 });
    const password = passwordField(this.input, t);
    const label = h('label', { for: this.input.id });
    if (account) bindTexts(label, () => {
      label.textContent = t('workspace.password', { account });
      password.translate();
    });
    this.submit = h('button', { type: 'submit', class: 'btn primary', 'data-i18n': 'workspace.confirm' }, t('workspace.confirm'));
    this.feedback = h('p', { class: 'sub', role: 'status', hidden: true });
    this.el.append(h('div', { class: 'dialog workspace-access-body' }, svg(ICONS.lock), h('h2', { 'data-i18n': 'workspace.locked' }, t('workspace.locked')),
      h('p', { 'data-i18n': 'workspace.lockedText' }, t('workspace.lockedText')),
      account ? h('form', { onsubmit: (event) => this.unlock(event) },
        h('div', { class: 'password-entry' }, label, password.el),
        this.submit, this.feedback, h('small', { class: 'sub', 'data-i18n': 'workspace.passwordNote' }, t('workspace.passwordNote')))
        : h('p', { class: 'sub', 'data-i18n': 'workspace.unavailable' }, t('workspace.unavailable')),
      this.desktop?.available() && h('button', { type: 'button', class: 'btn', onclick: this.desktop.open, 'data-i18n': 'workspace.desktop' }, t('workspace.desktop'))));
  }

  unlock(event) {
    event.preventDefault();
    if (this.pending || this.submit.disabled) return;
    const password = this.input.value;
    this.input.value = '';
    this.pending = true;
    this.feedback.hidden = true;
    const access = this.access;
    void busy(this.submit, () => this.requestUnlock(password)).then((message) => {
      if (this.access === access && this.el.isConnected) this.result(message ?? { result: 'unavailable' });
    });
  }

  result(message) {
    if (!this.pending) return;
    this.pending = false;
    if (message.result === 'ok') return;
    this.feedback.textContent = t(`workspace.${message.result}`, message);
    this.feedback.hidden = false;
    // Too many tries: the button waits as long as the computer asks.
    if (message.result === 'wait' && message.seconds > 0) {
      this.submit.disabled = true;
      this.timer = setTimeout(() => { this.submit.disabled = false; }, message.seconds * 1000);
    }
  }

  destroy() {
    clearTimeout(this.timer);
    if (this.input) this.input.value = '';
  }
}
