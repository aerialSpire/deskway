import { $app } from '../core/page-roots.js';
import { notifyState, readPush, turnNotifications, turnPush } from '../core/notifications.js';
import { frameBar } from '../frames/app/frame.js';
import { navigate, state } from '../frames/app/state.js';
import { switchMarkup } from '../ui/controls.js';
import { setAttr } from '../ui/dom-update.js';
import { toast } from '../ui/toast.js';
import { pageHead } from './common.js';
import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api } from '../core/net.js';
import { settingsPicker } from '../ui/terminal/shell/settings-view.js';
import { failedCard, loadingText, waitingCard } from '../ui/waiting.js';
import { dialog } from '../ui/page-dialogs.js';

async function request(action, fields) {
  const response = await api(action ? 'POST' : 'GET', '/api/notifications', action ? { action, ...fields } : undefined);
  if (!response.ok) throw new Error();
  return response.json();
}

let changing = false;
let revision = 0;

// Another browser can pause the account while this page is in the background.
async function refreshNotifications(showSettings) {
  const me = state.me;
  const current = ++revision;
  try {
    const result = await request();
    if (state.me !== me) return;
    showSettings?.(result);
    if (current !== revision) return;
    if (me && !changing && me.notifications !== result.enabled) {
      me.notifications = result.enabled;
      frameBar().relabel();
      updateMaster();
    }
  } catch {
    showSettings?.({ failed: true });
  }
}

document.addEventListener('visibilitychange', () => {
  if (state.me && document.visibilityState === 'visible') refreshNotifications();
});

function updateMaster() {
  const button = $app.querySelector('[aria-labelledby="setting-notifications-label"]');
  if (button) {
    setAttr(button, 'aria-checked', !!state.me?.notifications);
    button.disabled = changing;
  }
}

export async function toggleNotifications() {
  const me = state.me;
  if (!me || changing) return;
  changing = true;
  revision++;
  updateMaster();
  try {
    const result = await request(me.notifications ? 'disable' : 'enable', { local: notifyState().on });
    if (state.me !== me) return;
    if (result.needsChannel) {
      navigate('notifications');
      toast(t('notify.choose'));
      return;
    }
    me.notifications = result.enabled;
    frameBar().relabel();
    toast(t(result.enabled ? 'notify.on' : 'notify.off'));
  } catch {
    toast(t('notify.failed'));
  } finally {
    changing = false;
    updateMaster();
  }
}

function notificationType(event, muted) {
  const { el, label, button } = switchMarkup('notify-' + event, false);
  label.textContent = t('terminal.groupStatus.' + (event === 'failed' ? 'error' : event));
  setAttr(button, 'aria-checked', !muted);
  button.onclick = async () => {
    button.disabled = true;
    try {
      const result = await request(muted ? 'unmute' : 'mute', { event });
      muted = result.muted[event];
      setAttr(button, 'aria-checked', !muted);
    } catch {
      toast(t('notify.failed'));
    } finally {
      button.disabled = false;
    }
  };
  return el;
}

export function renderNotifications() {
  const types = h('div', { class: 'list' }, waitingCard());
  const master = switchMarkup('notifications', true);
  master.label.textContent = t('settings.notify');
  master.note.textContent = t('notify.scope');
  master.button.onclick = toggleNotifications;
  const local = switchMarkup('notify', true), push = switchMarkup('push', true);
  const configure = h('button', { type: 'button', class: 'btn compact', onclick: () => showWebhook(showHook) });
  const hint = h('span', { class: 'sub' });
  function showHook({ format, failed }) {
    hint.textContent = t(failed ? 'notify.failed' : format ? 'notify.configured' : 'notify.independent');
  }
  const test = h('button', { type: 'button', class: 'btn compact', onclick: async () => {
    test.disabled = true;
    try {
      await request('test-push');
      toast(t('notify.sent'));
    } catch {
      toast(t('notify.failed'));
    } finally {
      test.disabled = false;
    }
  } }, t('notify.test'));
  const testRow = h('div', { class: 'setting-row' }, 'Web Push', test);
  const hook = h('div', { class: 'setting-row dense' }, h('span', {}, 'Webhook URL', hint), configure);
  let pushed = null, changingLocal = false, changingPush = false, failure;
  let browserRevision = 0;
  async function change(isLocal) {
    const current = ++browserRevision;
    changingLocal = isLocal;
    changingPush = !isLocal;
    failure = null;
    render();
    try {
      if (isLocal) await turnNotifications(!notifyState().on);
      else await turnPush(!pushed);
      if (current !== browserRevision) return;
      pushed = isLocal ? false : !pushed;
    } catch (err) {
      if (current !== browserRevision) return;
      failure = err.name === 'TimeoutError' ? 'settings.pushTimeout'
        : err.message === 'unsupported endpoint' ? 'settings.pushUnavailable' : 'settings.notifyFailed';
    } finally {
      if (current === browserRevision) {
        changingLocal = changingPush = false;
        render();
      }
    }
  }
  local.button.onclick = () => change(true);
  push.button.onclick = () => change(false);
  function render() {
    const { usable, blocked, on, pushable, homeScreen } = notifyState();
    local.label.textContent = t('notify.local');
    push.label.textContent = t('settings.notifyClosed');
    testRow.hidden = !on || !pushed;
    configure.textContent = t('notify.configure');
    local.note.textContent = t(!usable ? (homeScreen ? 'settings.notifyHomeScreen' : 'settings.notifyUnsupported')
      : blocked ? 'settings.notifyBlocked' : 'settings.notifyNote');
    local.note.classList.toggle('warn', blocked);
    push.note.textContent = t(!pushable ? 'settings.pushUnavailable' : failure ||
      (changingPush || pushed === null ? 'settings.pushPending' : 'settings.notifyClosedNote'));
    push.note.classList.toggle('warn', !!failure);
    setAttr(local.button, 'aria-checked', on);
    local.button.disabled = !usable || blocked || changingLocal;
    setAttr(push.button, 'aria-checked', on && !!pushed);
    push.button.disabled = !on || !pushable || pushed === null || changingLocal || changingPush;
  }
  readPush().catch(() => false).then((on) => {
    if (browserRevision === 0) { pushed = on; render(); }
  });
  render();
  $app.replaceChildren(h('div', { class: 'page', 'data-page': 'notifications' },
    pageHead(t('notify.title'), { back: true }),
    h('div', { class: 'list' }, master.el),
    h('h2', { class: 'section-title' }, t('notify.types')),
    types,
    h('h2', { class: 'section-title' }, t('notify.browser')),
    h('div', { class: 'list' }, local.el, push.el, testRow),
    h('h2', { class: 'section-title' }, t('notify.account')),
    h('div', { class: 'list' }, hook)));
  updateMaster();
  function loaded(settings) {
    showHook(settings);
    if (settings.failed) {
      types.replaceChildren(failedCard(t('notify.failed'), () => {
        types.replaceChildren(waitingCard());
        refreshNotifications(loaded);
      }));
      return;
    }
    types.replaceChildren(...['waiting', 'done', 'failed'].map(event => notificationType(event, settings.muted?.[event])));
  }
  refreshNotifications(loaded);
}

export function showWebhook(updated) {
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
      else {
        updated?.(result);
        draw(result);
      }
    } catch {
      if (!action) panel.replaceChildren(button('common.retry', () => perform()));
      status.textContent = t('notify.failed');
    } finally {
      panel.inert = false;
    }
  }
  function draw(settings, editing = !settings.format) {
    status.textContent = '';
    const { format } = settings;
    panel.replaceChildren();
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
  dialog('Webhook', h('div', {}, panel, status), [], { mustAnswer: false });
  void perform();
}
