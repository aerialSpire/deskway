// The remote control settings kept in this browser.
import { $app, h, svg, ICONS } from '../dom.js';
import { store } from '../env.js';
import { numberText, t } from '../i18n.js';
import { PICTURES, picture, setPicture } from '../picture.js';
import { SCROLLBACK_KEY, SCROLLBACK_VALUES, scrollback } from '../terminal-scrollback.js';
import { accountMenu } from './account.js';
import { pageHead, settingRow, updateNote } from './common.js';
import { dropdown } from './menu.js';

// On while `deskway.<key>` is '1' (or, for a setting on by default, anything but '0').
function localSetting(key, defaultOn) {
  const isOn = () => (defaultOn ? store.get(`deskway.${key}`) !== '0' : store.get(`deskway.${key}`) === '1');
  const text = (on) => t(`devices.${key}${on ? 'On' : 'Off'}`);
  const sub = h('span', {}, text(isOn()));
  const toggle = h('button', { class: 'switch', role: 'switch', 'aria-checked': String(isOn()), 'aria-label': t(`devices.${key}`),
    onclick: () => {
      const on = !isOn();
      store.set(`deskway.${key}`, on ? '1' : '0');
      toggle.setAttribute('aria-checked', String(on));
      sub.textContent = text(on);
    } }, h('span'));
  return settingRow(t(`devices.${key}`), sub, toggle);
}

export function renderPreferences() {
  const chosen = picture();
  const pictureMenu = dropdown('picture', h('button', { class: 'btn compact', 'aria-label': `${t('devices.picture')}: ${t(`picture.${chosen}`)}` },
    t(`picture.${chosen}`), svg(ICONS.chevron)), (item) => PICTURES.map((p) => item(t(`picture.${p}`), () => {
    setPicture(p);
    renderPreferences();
  }, { checked: p === chosen }))).el;
  const history = scrollback(store.get(SCROLLBACK_KEY));
  const historyMenu = dropdown('scrollback', h('button', { class: 'btn compact', 'aria-label': `${t('terminal.scrollback')}: ${numberText(history)}` },
    numberText(history), svg(ICONS.chevron)), (item) => SCROLLBACK_VALUES.map((lines) => item(numberText(lines), () => {
    store.set(SCROLLBACK_KEY, String(lines));
    window.dispatchEvent(new CustomEvent(SCROLLBACK_KEY, { detail: lines }));
    renderPreferences();
  }, { checked: lines === history }))).el;

  $app.replaceChildren(h('div', { class: 'page', 'data-page': 'preferences' },
    pageHead(accountMenu(), t('prefs.title'), { back: true }), updateNote(),
    h('p', { class: 'lead' }, t('prefs.lead')),
    h('div', { class: 'setting-list' },
      settingRow(t('devices.picture'), t(`picture.${chosen}Sub`), pictureMenu),
      settingRow(t('terminal.scrollback'), null, historyMenu),
      localSetting('sound', true),
      localSetting('autofull', true),
      localSetting('windows', false))));
}
