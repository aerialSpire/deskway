// The browser's own rows in the one settings page (the terminal settings dialog shown as a page, shell/view.js):
// General (language; appearance and layout come from tools/terminal/settings.js) and Desktop. Each keeps the store it had.
//
// Public surface: settingsRows({ relanguage }) → { general: [el], notify: [el], desktop: [el], render() }.
import { h } from '../../core/dom.js';
import { singleWindowApp, store } from '../../core/env.js';
import { currentLang, LANGS, t } from '../../core/i18n.js';
import { PICTURES, picture, setPicture } from '../../core/picture.js';
import { setAttr } from '../../ui/dom-update.js';
import { pickerRow } from '../../ui/terminal/shell/settings-view.js';
import { showWebhook } from '../../pages/notifications.js';
import { notifyState, readPush, turnNotifications, turnPush } from '../../core/notifications.js';

// A switch row: its words, an optional line under them, the switch.
function switchMarkup(id, withNote) {
  const label = h('span', { id: `setting-${id}-label`, class: withNote ? '' : 'tip-text' });
  const note = withNote && h('span', { class: 'sub', id: label.id + '-hint' });
  const button = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-labelledby': label.id, 'aria-describedby': note?.id,
    'data-keyboard-focus': true }, h('span'));
  return { el: h('label', { class: 'setting-row dense' }, note ? h('span', {}, label, note) : label, button), label, note, button };
}

// On while `deskway.<key>` is '1' (or, for a setting on by default, anything but '0').
function switchRow(key, defaultOn, hint) {
  const isOn = () => (defaultOn ? store.get(`deskway.${key}`) !== '0' : store.get(`deskway.${key}`) === '1');
  const { el, label, note: sub, button } = switchMarkup(key, !!hint);
  button.onclick = () => {
    store.set(`deskway.${key}`, isOn() ? '0' : '1');
    render();
  };
  function render() {
    label.textContent = t(`devices.${key}`);
    if (sub) sub.textContent = t(hint);
    setAttr(button, 'aria-checked', isOn());
  }
  return { el, render };
}

function notificationRows() {
  const local = switchMarkup('notify', true), push = switchMarkup('push', true);
  const configure = h('button', { type: 'button', class: 'btn compact', onclick: showWebhook });
  const hint = h('span', { class: 'sub' });
  const hook = h('div', { class: 'setting-row dense' }, h('span', {}, 'Webhook', hint), configure);
  let pushed = null, changingLocal = false, changingPush = false, failure;
  let revision = 0;
  async function change(isLocal) {
    const current = ++revision;
    changingLocal = isLocal;
    changingPush = !isLocal;
    failure = null;
    render();
    try {
      if (isLocal) await turnNotifications(!notifyState().on);
      else await turnPush(!pushed);
      if (current !== revision) return;
      pushed = isLocal ? false : !pushed;
    } catch (err) {
      if (current !== revision) return;
      failure = err.name === 'TimeoutError' ? 'settings.pushTimeout'
        : err.message === 'unsupported endpoint' ? 'settings.pushUnavailable' : 'settings.notifyFailed';
    } finally {
      if (current === revision) {
        changingLocal = changingPush = false;
        render();
      }
    }
  }
  local.button.onclick = () => change(true);
  push.button.onclick = () => change(false);
  function render() {
    const { usable, blocked, on, pushable, homeScreen } = notifyState();
    local.label.textContent = t('settings.notify');
    push.label.textContent = t('settings.notifyClosed');
    hint.textContent = t('notify.independent');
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
    if (revision === 0) { pushed = on; render(); }
  });
  return { rows: [local.el, push.el, hook], render };
}

// `relanguage(code)`: the language was chosen; the page is drawn again in it.
export function settingsRows({ relanguage }) {
  const language = pickerRow('setting-language-label', () => t('lang.label'), relanguage);
  const view = pickerRow('setting-picture-label', () => t('devices.picture'), (chosen) => {
    setPicture(chosen);
    render();
  });
  const switches = [switchRow('sound', true), switchRow('autofull', false), !singleWindowApp() && switchRow('windows', false, 'devices.windowsHint')].filter(Boolean);
  const notify = notificationRows();
  function render() {
    language.label();
    language.choose(LANGS.map((code) => [code, t(`lang.${code}`)]), currentLang());
    view.label();
    view.choose(PICTURES.map((choice) => [choice, t(`picture.${choice}`)]), picture());
    for (const row of switches) row.render();
    notify.render();
  }
  render();
  return { general: [language.el], notify: notify.rows, desktop: [view.el, ...switches.map(({ el }) => el)], render };
}
