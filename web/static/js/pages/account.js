// The account's page (Account): the display name, the sign-in name and the password, each changed in the same kind of
// dialog. Its menu is the app bar's (frames/app/account-menu.js).
import { $app } from '../core/page-roots.js';
import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api } from '../core/net.js';
import { state, render } from '../frames/app/state.js';
import { formDialog } from '../ui/page-dialogs.js';
import { shownError } from '../ui/dialogs.js';
import { signOut } from './login.js';
import { computerKey, passwordCharacters, passwordKeys, rekeyUpdate, validPassword } from '../core/host-key.js';
import { passwordField } from '../ui/password-field.js';
import { currentRoots, serverIdentity } from '../core/controller-login.js';
import { pageHead } from './common.js';
import { showNotifications } from './notifications.js';
import { settingRow } from '../ui/controls.js';

// Account: one row per thing the account has, each changed in its own dialog.
export function renderAccount() {
  const row = (label, value, change) => settingRow(label, value, h('button', { class: 'btn compact', onclick: change }, t('common.change')));
  $app.replaceChildren(h('div', { class: 'page', 'data-page': 'account' },
    pageHead(t('account.title'), { back: true }),
    h('div', { class: 'list' },
      row(t('account.display'), state.me.display, showChangeDisplay),
      row(t('account.name'), state.me.user, showChangeName),
      row(t('notify.title'), t('notify.channels'), showNotifications),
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
