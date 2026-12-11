// The account: its menu under the name in the top bar, and its page (Account) where the display
// name, the sign-in name and password are changed, each in the same kind of dialog.
import { openSettings } from '../workspace/open.js';
import { $app } from '../page-roots.js';
import { h, svg } from '../dom.js';
import { ICONS } from '../ui/controls.js';
import { standalone } from '../env.js';
import { t } from '../i18n.js';
import { api } from '../net.js';
import { state, navigate, render } from '../state.js';
import { formDialog, gotIt } from '../views/page-dialogs.js';
import { shownError } from '../ui/dialogs.js';
import { canPromptInstall, promptInstall } from '../pwa.js';
import { signOut } from './login.js';
import { computerKey, passwordCharacters, passwordKeys, rekeyUpdate, validPassword } from '../host-key.js';
import { passwordField } from '../ui/password-field.js';
import { currentRoots, serverIdentity } from '../controller-login.js';
import { dropdown, menuSeparator } from '../ui/menu.js';
import { pageHead } from './common.js';
import { settingRow } from '../ui/controls.js';

// The name in the top bar opens the account's places: its page, its devices, and for the admin
// Members and Relays.
export function accountMenu() {
  const button = h('button', { class: 'btn text bar-btn name-btn', 'aria-label': state.me.display },
    h('span', { class: 'bar-person' }, svg(ICONS.person)), h('span', { class: 'bar-name' }, state.me.display), svg(ICONS.chevron));
  let extras = () => [];
  const menu = dropdown('account', button, (item, submenu) => {
    const install = installItem(item);
    const controls = extras(item, submenu);
    return [
      h('div', { class: 'menu-head' }, state.me.display, h('span', {}, t('account.signsInAs', { name: state.me.user }))),
      item(t('account.title'), () => navigate('account')),
      item(t('devices.title'), () => navigate('devices')),
      item(t('terminal.settings'), () => void openSettings()),
      state.me.admin && menuSeparator(),
      state.me.admin && h('div', { class: 'menu-label' }, t('menu.admin')),
      state.me.admin && item(t('members.title'), () => navigate('members')),
      state.me.admin && !state.me.local_mode && item(t('relays.title'), () => navigate('relays')),
      controls.length ? menuSeparator() : null, ...controls,
      install && menuSeparator(), install,
      menuSeparator(),
      item(t('menu.licenses'), () => window.open('/legal/THIRD-PARTY-NOTICES.txt', '_blank', 'noopener')),
      item(t('menu.signOut'), () => signOut()),
    ];
  });
  return { ...menu, button, setExtras(build) { extras = build; } };
}

// Installing Deskway, decided by what the browser offers, never by which device it is
// (docs/design.md): the browser's own install prompt where there is one; Safari's way, which
// only it has (navigator.standalone exists there), explained; nothing once installed.
function installItem(item) {
  if (standalone()) return null;
  if (canPromptInstall()) return item(t('menu.install'), promptInstall);
  if ('standalone' in navigator) return item(t('menu.addToHome'), showHomeScreenSteps);
  return null;
}

function showHomeScreenSteps() {
  const steps = h('ol', { class: 'steps' },
    h('li', {}, t('home.step1')), h('li', {}, t('home.step2')), h('li', {}, t('home.step3')));
  const note = h('div', { class: 'callout' }, h('b', {}, t('home.newDeviceTitle')), t('home.newDeviceText'));
  gotIt(t('home.title'), h('div', {}, h('p', {}, t('home.text')), steps, note), { primary: true });
}

// Account: one row per thing the account has, each changed in its own dialog.
export function renderAccount() {
  const row = (label, value, change) => settingRow(label, value, h('button', { class: 'btn compact', onclick: change }, t('common.change')));
  $app.replaceChildren(h('div', { class: 'page', 'data-page': 'account' },
    pageHead(accountMenu(), t('account.title'), { back: true }),
    h('div', { class: 'list' },
      row(t('account.display'), state.me.display, showChangeDisplay),
      row(t('account.name'), state.me.user, showChangeName),
      row(t('account.password'), t('account.passwordSub'), showChangePassword))));
}

// The account as the server now has it: the top bar and the page show it at once.
async function took(res) {
  state.me = await res.json();
  render();
}

function showChangeDisplay() {
  const input = h('input', { class: 'input', value: state.me.display, maxlength: 20, placeholder: t('account.display'), 'aria-label': t('account.display') });
  formDialog(t('display.title'), t('display.intro'), [input], t('common.save'), async () => {
    const name = input.value.trim();
    if (!name) throw shownError('display.empty');
    if (name === state.me.display) return null;
    const res = await api('PATCH', '/api/me', { display: name });
    if (!res.ok) throw shownError('err.notSaved');
    await took(res);
    return null;
  });
  input.select();
}

function showChangeName() {
  const name = h('input', { class: 'input', value: state.me.user, maxlength: 32, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', placeholder: t('signin.new'), 'aria-label': t('signin.new') });
  const password = secretInput(t('pw.current'), 'current-password');
  formDialog(t('signin.title'), t('signin.intro'), [name, h('div', { class: 'hint' }, t('signin.rule')), passwordField(password, t).el], t('common.save'), async () => {
    const value = name.value.trim();
    if (!/^[A-Za-z0-9._-]{2,32}$/.test(value)) throw shownError('signin.rule');
    if (!passwordCharacters(password.value)) throw shownError('pw.characters');
    const plan = await rekeyPlan();
    const { login } = await passwordKeys(password.value, plan.salt, accountServerID());
    const res = await api('POST', '/api/me/name', { name: value, login });
    if (res.status === 409) throw shownError('signin.taken');
    await secretResult(res, 'pw.wrongCurrent');
    await took(res);
    return { title: t('signin.doneTitle'), text: t('signin.doneText', { name: value }) };
  });
  name.select();
}

const secretInput = (label, autocomplete) => h('input', { class: 'input', type: 'password', required: true, autocomplete, placeholder: label, 'aria-label': label });

// Turns a server answer into the message the person should see.
async function secretResult(res, wrong) {
  if (res.ok) return true;
  if (res.status === 403) throw shownError(wrong);
  if (res.status === 429) throw shownError('err.tooMany');
  throw shownError('err.notSaved');
}

function showChangePassword() {
  const current = secretInput(t('pw.current'), 'current-password');
  const next = secretInput(t('pw.new'), 'new-password');
  const again = secretInput(t('pw.again'), 'new-password');
  formDialog(t('pw.title'), t('pw.intro'),
    [current, next, again].map((input) => passwordField(input, t).el), t('common.save'), async () => {
      if (![current, next, again].every(({ value }) => passwordCharacters(value))) throw shownError('pw.characters');
      if (!validPassword(next.value)) throw shownError('pw.rule');
      if (next.value.normalize('NFC') !== again.value.normalize('NFC')) throw shownError('pw.mismatch');
      if (current.value.normalize('NFC') === next.value.normalize('NFC')) throw shownError('pw.same');
      const roots = await currentRoots();
      if (!roots) return null;
      const { epoch, salt, computers } = await rekeyPlan();
      if (epoch !== roots.epoch) { await signOut('pw.signedOut'); return null; }
      const server = accountServerID();
      const [before, after] = await Promise.all([
        passwordKeys(current.value, salt, server), passwordKeys(next.value, salt, server),
      ]);
      const updates = Object.fromEntries(await Promise.all(computers.filter(({ status }) => status === 'ready').map(async ({ id }) => {
        const oldKey = await computerKey(before.hostRoot, roots.account, id);
        const newKey = await computerKey(after.hostRoot, roots.account, id);
        return [id, await rekeyUpdate(roots.account, id, epoch, oldKey, newKey)];
      })));
      const response = await api('POST', '/api/password', {
        current_login: before.login, new_login: after.login, epoch, computers, updates,
      });
      if (response.status === 409) { location.reload(); return null; }
      await secretResult(response, 'pw.wrongCurrent');
      await signOut('pw.signedOut');
      return null;
    });
}

const accountServerID = () => serverIdentity(state.me ?? {});

async function rekeyPlan() {
  const response = await api('GET', '/api/password');
  if (!response.ok) throw shownError('err.noServer');
  return response.json();
}
