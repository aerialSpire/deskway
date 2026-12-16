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
import { notifyState, readPush, turnNotifications, turnPush } from '../../core/notifications.js';

// On while `deskway.<key>` is '1' (or, for a setting on by default, anything but '0').
function switchRow(key, defaultOn, hint) {
  const isOn = () => (defaultOn ? store.get(`deskway.${key}`) !== '0' : store.get(`deskway.${key}`) === '1');
  const label = h('span', { id: `setting-${key}-label`, class: hint ? '' : 'tip-text' });
  const sub = hint && h('span', { class: 'sub', id: label.id + '-hint' });
  const button = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-labelledby': label.id, 'aria-describedby': sub?.id, 'data-keyboard-focus': true,
    onclick: () => {
      store.set(`deskway.${key}`, isOn() ? '0' : '1');
      render();
    } }, h('span'));
  const el = h('label', { class: 'setting-row dense' }, sub ? h('span', {}, label, sub) : label, button);
  function render() {
    label.textContent = t(`devices.${key}`);
    if (sub) sub.textContent = t(hint);
    setAttr(button, 'aria-checked', isOn());
  }
  return { el, render };
}

// Notifications: two switches whose notes say why one cannot be used (core/notifications.js).
function notificationRows() {
  let pushed = null, busy = false, failed = false;
  const row = (id) => {
    const label = h('span', { id: `setting-${id}-label` });
    const note = h('span', { class: 'sub', id: `setting-${id}-note` });
    const button = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-labelledby': label.id,
      'aria-describedby': note.id, 'data-keyboard-focus': true }, h('span'));
    return { el: h('label', { class: 'setting-row dense' }, h('span', {}, label, note), button), label, note, button };
  };
  const local = row('notify'), push = row('push');
  async function change(action) {
    busy = true;
    failed = false;
    render();
    try { await action(); } catch { failed = true; }
    pushed = await readPush().catch(() => false);
    busy = false;
    render();
  }
  local.button.onclick = () => change(() => turnNotifications(!notifyState().on));
  push.button.onclick = () => change(() => turnPush(!pushed));
  function render() {
    const { usable, blocked, on, pushable, homeScreen } = notifyState();
    local.label.textContent = t('settings.notify');
    push.label.textContent = t('settings.notifyClosed');
    local.note.textContent = t(!usable ? (homeScreen ? 'settings.notifyHomeScreen' : 'settings.notifyUnsupported')
      : blocked ? 'settings.notifyBlocked' : 'settings.notifyNote');
    local.note.classList.toggle('warn', blocked);
    push.note.textContent = t(failed ? 'settings.notifyFailed' : 'settings.notifyClosedNote');
    push.note.classList.toggle('warn', failed);
    setAttr(local.button, 'aria-checked', on);
    local.button.disabled = !usable || blocked || busy;
    setAttr(push.button, 'aria-checked', on && !!pushed);
    push.button.disabled = !on || !pushable || pushed === null || busy;
  }
  readPush().then((on) => { pushed = on; }, () => { pushed = false; }).then(render);
  return { rows: [local.el, push.el], render };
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
