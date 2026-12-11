import { refreshComputerStatuses } from './common.js';
import { pageHeading } from '../ui/page-bar.js';
import { $app } from '../page-roots.js';
import { h } from '../dom.js';
import { separateHomeScreenApp, singleWindowApp } from '../env.js';
import { t, currentLang, setLanguage } from '../i18n.js';
import { socket } from '../net.js';
import { connections } from '../session/connections.js';
import { bindLogin, currentRoots, LoginKeySaveError, revokeLogin, signInWithPassword, withLoginLock } from '../controller-login.js';
import { loginKeys, sameLogin } from '../login-keys.js';
import { passwordCharacters } from '../host-key.js';
import { passwordField } from '../ui/password-field.js';
import { state, setDevices, setView, currentSession, endCurrentSession, restoreUpdatePlace, observeDevices } from '../state.js';
import { pageComputers, startComputers, stopComputers } from '../terminals/computers.js';
import { finishClient } from '../client.js';
import { closeDialogs } from '../views/page-dialogs.js';
import { ownComputer, ownTerminals } from '../windows.js';
import { finishOwnLaunch, ownLaunchActive } from '../own-launch.js';
import { topbar } from './common.js';
import { mcpRequest } from '../mcp-approval.js';
import { mcpSignInNotice } from './mcp-approval.js';

let pageLogin = null;
let bindingTimer;
let closeTerminals;

export async function signOut(message) {
  const binding = pageLogin;
  showLogin(message);
  if (!binding) return;
  await Promise.allSettled([loginKeys().forget(binding), revokeLogin(binding)]);
}

export async function checkSession() {
  const binding = pageLogin;
  if (!binding || !await currentRoots() || pageLogin !== binding) return false;
  const response = await fetch('/api/me', { cache: 'no-store' });
  if (pageLogin !== binding) return false;
  if (response.status === 401 || response.ok && !sameLogin(binding, await response.json())) {
    if (pageLogin === binding) await signOut();
    return false;
  }
  return response.ok;
}

export async function start(expected) {
  let me, keys;
  try {
    const status = await withLoginLock(async () => {
      const response = await fetch('/api/me', { cache: 'no-store' });
      if (response.ok) {
        me = await response.json();
        if (!expected || sameLogin(expected, me)) {
          keys = await loginKeys().read(me);
          if (!keys) await revokeLogin(expected ?? me);
        }
      }
      return response.status;
    });
    if (status === 401) { showLogin(); return; }
    if (!me) { showUnreachable(expected); return; }
  } catch {
    showUnreachable(expected);
    return;
  }
  if (!keys) { showLogin(); return; }
  const { account, login_id, epoch, logout_token } = keys;
  pageLogin = { account, login_id, epoch, logout_token };
  bindLogin(pageLogin, signOut);
  state.me = me;
  clearInterval(bindingTimer);
  bindingTimer = setInterval(currentRoots, 2000);
  state.devicesLoaded = false;
  startComputers({ account, observeDevices });
  pageComputers.onChange(refreshComputerStatuses);
  socket.connect();
  if (mcpRequest(location)) { setView('mcp-approval'); finishOwnLaunch(); return; }
  // The first device report takes over in an own window. Detail is drawn if that falls back.
  if (ownTerminals) {
    const opening = pageLogin;
    await finishClient();
    const page = await import('../terminals/page.js');
    if (pageLogin !== opening) return;
    closeTerminals = page.closeTerminals;
    await page.showTerminals();
  } else if (ownComputer) setView(ownLaunchActive() ? 'launch' : 'detail', ownComputer);
  else if (!restoreUpdatePlace()) setView('list');
}

// The sign-in page, over anything that was open (a session, a dialog). Returns its error line,
// for a reason to show at once.
export function showLogin(message) {
  clearInterval(bindingTimer);
  pageLogin = null;
  bindLogin(null);
  const session = currentSession();
  if (session && singleWindowApp() && (ownComputer || history.state?.fromTerminals)) endCurrentSession(session);
  session?.leave();
  closeTerminals?.();
  stopComputers();
  connections.endAll();
  state.me = null;
  setDevices([]);
  state.approvals = [];
  state.thumbs = {};
  state.screenThumbs = {};
  closeDialogs();
  socket.close();
  setView('login');
  const user = h('input', { class: 'input', autocomplete: 'username', required: true });
  const pass = h('input', { class: 'input', id: 'login-password', type: 'password', autocomplete: 'current-password', required: true });
  const error = h('div', { class: 'error', role: 'alert' }, message ? t(message) : '');
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, t('login.submit'));
  const form = h('form', {
    class: 'form login',
    onsubmit: async (e) => {
      e.preventDefault();
      if (!passwordCharacters(pass.value)) {
        error.textContent = t('pw.characters');
        return;
      }
      submit.disabled = true;
      error.textContent = '';
      try {
        const res = await signInWithPassword(user.value.trim(), pass.value);
        if (res.ok) {
          pass.value = '';
          await start(res.binding);
        } else error.textContent = t(res.status === 429 ? 'err.tooMany' : 'login.wrong');
      } catch (e) {
        error.textContent = t(e instanceof LoginKeySaveError ? 'login.keySaveFailed' : 'err.noServer');
      }
      submit.disabled = false;
    },
  },
  separateHomeScreenApp() ? h('div', { class: 'callout', role: 'note' }, t('home.newDeviceText')) : null,
  mcpSignInNotice(),
  h('div', { class: 'fields' },
    h('label', {}, t('login.user'), user),
    h('div', { class: 'password-entry' },
      h('label', { for: pass.id }, t('login.password')), passwordField(pass, t).el)),
  error,
  submit);
  // A new language redraws the page, keeping the account name already typed.
  const redraw = () => {
    const typed = user.value;
    showLogin(message);
    const again = $app.querySelector('.login input');
    if (again) again.value = typed;
  };
  $app.replaceChildren(h('div', { class: 'page single' }, topbar(null, { redraw, title: t('login.title') }), pageHeading(t('login.title')), form));
  finishOwnLaunch(() => user.focus());
  return error;
}

export function showUnreachable(expected) {
  setView('unreachable');
  const redraw = () => $app.replaceChildren(h('div', { class: 'page single' },
    topbar(null, { redraw, title: t('unreach.title') }), pageHeading(t('unreach.title')),
    h('p', { class: 'lead' }, t('unreach.text')),
    h('div', { class: 'actions-row' }, h('button', { class: 'btn primary', onclick: () => location.reload() }, t('common.retry')))));
  redraw();
  finishOwnLaunch();
  // The texts too, should they not have arrived the first time.
  setTimeout(() => {
    if (state.view === 'unreachable' && !state.me) {
      setLanguage(currentLang()).then(() => start(expected)).catch(() => showUnreachable(expected));
    }
  }, 5000);
}
