import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api } from '../core/net.js';
import { settingsPicker } from '../ui/terminal/shell/settings-view.js';
import { loadingText } from '../ui/waiting.js';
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
  const panel = h('div', { class: 'fields webhook-fields' }, loadingText());
  const status = h('p', { role: 'status' });
  const button = (label, onclick, style = '') => h('button', { type: 'button', class: 'btn compact ' + style, onclick }, t(label));
  const actions = (...children) => h('div', { class: 'dialog-actions' }, children);
  const formats = [['json', 'JSON'], ['text', 'JSON · msg_type / content.text']];
  async function perform(action, fields) {
    status.textContent = '';
    panel.inert = true;
    try {
      const result = await request(action, fields);
      if (result === true) status.textContent = t('notify.sent');
      else draw(result);
    } catch {
      if (!action) panel.replaceChildren(button('common.retry', () => perform()));
      status.textContent = t('notify.failed');
    } finally {
      panel.inert = false;
    }
  }
  function draw(settings, editing = !settings.format) {
    status.textContent = '';
    const { push, format } = settings;
    panel.replaceChildren();
    if (!webhookOnly && push) {
      panel.append(h('div', { class: 'setting-row dense' }, t('notify.browser'), button('notify.test', () => perform('test-push'))));
    }
    if (!webhookOnly) panel.append(h('strong', {}, t('notify.account')));
    panel.append(h('p', {}, t('notify.events')));
    if (!editing) {
      const remove = () => {
        status.textContent = '';
        panel.replaceChildren(h('p', {}, t('notify.removeConfirm')), actions(
          button('common.cancel', () => draw(settings)),
          button('common.remove', () => perform('clear'), 'danger primary')));
      };
      panel.append(h('div', { class: 'webhook-summary' }, h('strong', {}, t('notify.configured')),
        h('div', {}, formats.find(([id]) => id === format)[1])),
      actions(button('common.remove', remove, 'danger'), button('common.change', () => draw(settings, true)),
        button('notify.test', () => perform('test-webhook'), 'primary')));
      return;
    }
    const url = h('input', { class: 'input', type: 'password', autocomplete: 'off', inputmode: 'url',
      placeholder: format ? t('notify.keepUrl') : 'https://…' });
    const label = h('span', { id: 'webhook-format' }, t('notify.format'));
    const field = h('div', { class: 'webhook-format' }, label);
    let mode = format || 'json';
    const choose = settingsPicker(label, id => {
      mode = id;
      choose(formats, mode);
      updateSave();
    });
    choose(formats, mode);
    const save = button('common.save', () => {
      const address = url.value.trim();
      if (address) perform('webhook', { url: address, format: mode });
      else perform('format', { format: mode });
    }, 'primary');
    function updateSave() {
      save.disabled = !url.value.trim() && (!format || mode === format);
    }
    updateSave();
    url.oninput = updateSave;
    panel.append(h('label', {}, 'Webhook URL', url), field,
      actions(format && button('common.cancel', () => draw(settings)), save));
    if (format) url.focus({ preventScroll: true });
  }
  dialog(webhookOnly ? 'Webhook' : t('notify.title'), h('div', {}, panel, status), [], { mustAnswer: false });
  void perform();
}
