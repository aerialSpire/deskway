import { h, svg } from '../dom.js';
import { t } from '../i18n.js';
import { passwordField } from '../password-field.js';
import { Control, validate } from '../proto.js';

const LOCK = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></svg>';

export class WorkspaceAccessCard {
  constructor(session) {
    this.session = session;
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
      this.el.append(h('p', { class: 'dialog', role: 'status' }, t(`workspace.${access.reason}`)));
      return;
    }
    const { account } = access;
    this.input = h('input', { id: `workspace-password-${this.session.id}`, class: 'input', type: 'password',
      autocomplete: 'off', required: true, maxlength: 1024 });
    const password = passwordField(this.input, t);
    this.submit = h('button', { type: 'submit', class: 'btn primary' }, t('workspace.confirm'));
    this.feedback = h('p', { class: 'sub', role: 'status', hidden: true });
    this.el.append(h('div', { class: 'dialog workspace-access-body' }, svg(LOCK), h('h2', {}, t('workspace.locked')), h('p', {}, t('workspace.lockedText')),
      account ? h('form', { onsubmit: (event) => this.unlock(event) },
        h('div', { class: 'password-entry' }, h('label', { for: this.input.id }, t('workspace.password', { account })), password.el),
        this.submit, this.feedback, h('small', { class: 'sub' }, t('workspace.passwordNote'))) : h('p', { class: 'sub' }, t('workspace.unavailable')),
      this.session.workspace.canShowDesktop && h('button', { type: 'button', class: 'btn', onclick: () => this.session.showView('desktop') }, t('workspace.desktop'))));
  }

  unlock(event) {
    event.preventDefault();
    if (this.pending || this.submit.disabled || !this.session.connected) return;
    const password = this.input.value;
    this.input.value = '';
    this.pending = true;
    this.submit.disabled = true;
    this.feedback.hidden = true;
    try {
      if (this.session.send({ t: Control.WORKSPACE_UNLOCK, password })) return;
    } catch { /* The connection closed before the request could be sent. */ }
    this.result({ t: Control.WORKSPACE_UNLOCK_RESULT, result: 'unavailable' });
  }

  result(message) {
    if (!this.pending || validate('control', message)) return;
    this.pending = false;
    if (message.result === 'ok') return;
    this.feedback.textContent = t(`workspace.${message.result}`, message);
    this.feedback.hidden = false;
    if (message.result === 'wait' && message.seconds > 0) {
      this.timer = setTimeout(() => { this.submit.disabled = false; }, message.seconds * 1000);
    } else {
      this.submit.disabled = false;
    }
  }

  destroy() {
    clearTimeout(this.timer);
    if (this.input) this.input.value = '';
  }
}
