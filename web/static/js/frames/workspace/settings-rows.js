// The browser's own rows in the one settings page (the terminal settings dialog shown as a page, shell/view.js):
// General (language; appearance and layout come from tools/terminal/settings.js) and Desktop. Each keeps the store it had.
//
// Public surface: settingsRows({ relanguage }) → { general: [el], desktop: [el], render() }.
import { singleWindowApp, store } from '../../core/env.js';
import { currentLang, LANGS, t } from '../../core/i18n.js';
import { PICTURES, picture, setPicture } from '../../core/picture.js';
import { setAttr } from '../../ui/dom-update.js';
import { pickerRow } from '../../ui/terminal/shell/settings-view.js';
import { switchMarkup } from '../../ui/controls.js';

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

// `relanguage(code)`: the language was chosen; the page is drawn again in it.
export function settingsRows({ relanguage }) {
  const language = pickerRow('setting-language-label', () => t('lang.label'), relanguage);
  const view = pickerRow('setting-picture-label', () => t('devices.picture'), (chosen) => {
    setPicture(chosen);
    render();
  });
  const switches = [switchRow('sound', true), switchRow('autofull', false), !singleWindowApp() && switchRow('windows', false, 'devices.windowsHint')].filter(Boolean);
  function render() {
    language.label();
    language.choose(LANGS.map((code) => [code, t(`lang.${code}`)]), currentLang());
    view.label();
    view.choose(PICTURES.map((choice) => [choice, t(`picture.${choice}`)]), picture());
    for (const row of switches) row.render();
  }
  render();
  return { general: [language.el], desktop: [view.el, ...switches.map(({ el }) => el)], render };
}
