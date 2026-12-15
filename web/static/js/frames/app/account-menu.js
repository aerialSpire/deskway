// The menu at the end of the app bar: everything the bar offers, always, whether or not its icon shows outside. Signed
// in it opens from the person and adds the account's places; signed out it opens from the globe with the choices a
// signed-out page has (appearance, language, licences).
import { h, svg } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { standalone } from '../../core/env.js';
import { currentLang, t } from '../../core/i18n.js';
import { LANGS } from '../../core/language.js';
import { state, navigate } from './state.js';
import { dropdown, languageChoices, menuSeparator } from '../../ui/menu.js';
import { canPromptInstall, promptInstall } from '../../core/pwa.js';
import { appearanceOptions, browserAppearance } from '../../core/appearance.js';
import { toast } from '../../ui/toast.js';
import { gotIt } from '../../ui/page-dialogs.js';

const label = (text) => h('div', { class: 'menu-label' }, text);

// `actions`: the bar's (app-bar.js) plus { chooseLanguage(code), signOut() }.
export function accountMenu(actions) {
  const person = svg(ICONS.person), globe = svg(ICONS.globe);
  const button = h('button', { class: 'btn icon compact app-bar-account', type: 'button' }, person);
  const appearance = browserAppearance();
  const menu = dropdown('app-bar-account', button, (item) => {
    const me = state.me;
    const face = actions.layout.face();
    return [
      me && h('div', { class: 'menu-head' }, me.display, h('span', {}, t('account.signsInAs', { name: me.user }))),
      me && item(t('account.title'), () => navigate('account'), { leading: svg(ICONS.person) }),
      me && item(t('devices.title'), () => navigate('devices'), { leading: svg(ICONS.laptop) }),
      me && menuSeparator(),
      me && item(t('files.transfer.title'), actions.transfers, { leading: svg(ICONS.transfers) }),
      me && item(t('scanOpen.title'), () => actions.scan(), { leading: svg(ICONS.qr) }),
      me && item(face.label, () => actions.layout.flip(), { leading: svg(face.icon) }),
      me && item(t('terminal.settings'), () => actions.settings(), { leading: svg(ICONS.settings) }),
      me && menuSeparator(),
      label(t('appearance.label')),
      ...appearanceItems(item, appearance),
      label(t('lang.label')),
      ...languageItems(item, actions),
      me?.admin && menuSeparator(),
      me?.admin && label(t('menu.admin')),
      me?.admin && item(t('members.title'), () => navigate('members')),
      me?.admin && !me.local_mode && item(t('relays.title'), () => navigate('relays')),
      menuSeparator(),
      installItem(item),
      item(t('menu.licenses'), () => window.open('/legal/THIRD-PARTY-NOTICES.txt', '_blank', 'noopener')),
      me && item(t('menu.signOut'), () => actions.signOut()),
    ];
  }, { keyboard: true });
  return {
    el: menu.el,
    relabel() {
      button.replaceChildren(state.me ? person : globe);
      const name = state.me ? state.me.display : t('lang.label');
      button.setAttribute('aria-label', name);
      button.setAttribute('data-tip', name);
      menu.refresh();
    },
  };
}

// The appearance and the language, as this menu offers them and as portrait's bar does by its own icons.
export const appearanceItems = (item, appearance) =>
  appearanceOptions(t).map(([mode, name]) => item(name, () => appearance.set(mode), { checked: appearance.mode === mode }));
export const languageItems = (item, actions) =>
  languageChoices(item, LANGS, currentLang(), (code) => t(`lang.${code}`), (code) => actions.chooseLanguage(code));

// Language and appearance at the end of the bar in both layouts.
export function barChoice(key, icon, items) {
  const button = h('button', { class: `btn icon compact app-bar-${key}`, type: 'button' }, svg(icon));
  const menu = dropdown(`app-bar-${key}`, button, items, { keyboard: true });
  return { el: menu.el, button, refresh: () => menu.refresh() };
}

// Installing Deskway, decided by what the browser offers, never by which device it is (docs/design.md): the browser's
// own install prompt where there is one; Safari's way, which only it has, explained; nothing once installed.
function installItem(item) {
  if (standalone()) return null;
  if (canPromptInstall()) return item(t('menu.install'), async () => { if (!await promptInstall()) toast(t('menu.installFailed')); });
  if ('standalone' in navigator) return item(t('menu.addToHome'), showHomeScreenSteps);
  return null;
}

function showHomeScreenSteps() {
  const steps = h('ol', { class: 'steps' },
    h('li', {}, t('home.step1')), h('li', {}, t('home.step2')), h('li', {}, t('home.step3')));
  const note = h('div', { class: 'callout' }, h('b', {}, t('home.newDeviceTitle')), t('home.newDeviceText'));
  gotIt(t('home.title'), h('div', {}, h('p', {}, t('home.text')), steps, note), { primary: true });
}
