import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api } from '../core/net.js';
import { dialog } from '../ui/page-dialogs.js';

async function request(action, fields) {
  const response = await api(action ? 'POST' : 'GET', '/api/notifications', action ? { action, ...fields } : undefined);
  if (!response.ok) throw new Error();
  return response.json();
}

export function showWebhook() {
  openNotifications(true);
}

export function showNotifications() {
  openNotifications(false);
}

function openNotifications(webhookOnly) {
  const panel = h('div', { class: 'fields' });
  const status = h('p', { role: 'status' });
  const button = (label, run) => h('button', { class: 'btn compact', onclick: () => perform(run) }, t(label));
  const actions = (...children) => h('div', { class: 'dialog-actions' }, children);
  async function perform(run) {
    status.textContent = '';
    panel.inert = true;
    try {
      const result = await run();
      if (result === true) status.textContent = t('notify.sent');
      else draw(result);
    } catch {
      status.textContent = t('notify.failed');
    } finally {
      panel.inert = false;
    }
  }
  function draw({ push, format }) {
    const url = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: format ? 'https://••••••••' : 'https://…', 'aria-label': 'Webhook URL' });
    const mode = h('select', { class: 'input', 'aria-label': t('notify.format') },
      h('option', { value: 'json' }, 'JSON'),
      h('option', { value: 'text' }, 'JSON · msg_type / content.text'));
    mode.value = format || 'json';
    panel.replaceChildren(
      h('p', {}, t('notify.events')),
      !webhookOnly && push && h('strong', {}, t('notify.browser')),
      !webhookOnly && push && actions(button('notify.test', () => request('test-push'))),
      h('strong', {}, t('notify.account')),
      h('label', {}, 'Webhook URL', url),
      h('label', {}, t('notify.format'), mode),
      actions(format && button('common.remove', () => request('clear')),
        format && button('notify.test', () => request('test-webhook')),
        button('common.save', () => request('webhook', { url: url.value.trim(), format: mode.value }))));
  }
  dialog(webhookOnly ? 'Webhook' : t('notify.title'), h('div', {}, panel, status), [{ label: t('common.close') }]);
  void perform(() => request());
}
