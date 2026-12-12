import { pageHead, refreshComputerStatuses } from './common.js';
import { $app } from '../core/page-roots.js';
import { h } from '../core/dom.js';
import { emptyState } from '../ui/controls.js';
import { framePage } from '../frames/app/frame.js';
import { separateHomeScreenApp } from '../core/env.js';
import { t, currentLang, setLanguage } from '../core/i18n.js';
import { socket } from '../core/net.js';
import { connections } from '../session/connections.js';
import { bindLogin, currentRoots, LoginKeySaveError, revokeLogin, signInWithPassword, withLoginLock } from '../core/controller-login.js';
import { loginKeys, sameLogin } from '../core/login-keys.js';
import { passwordCharacters } from '../core/host-key.js';
import { passwordField } from '../ui/password-field.js';
import { state, setDevices, setView, restoreUpdatePlace, observeDevices } from '../frames/app/state.js';
import { pageComputers, startComputers, stopComputers } from '../session/computers.js';
import { closeDialogs } from '../ui/page-dialogs.js';
import { ownComputer, ownTerminals } from '../frames/app/windows.js';
import { closeWorkspace, openWorkspace, ownPlace, resumesWorkspace } from '../frames/workspace/open.js';
import { finishOwnLaunch } from '../core/own-launch.js';
import { mcpRequest } from '../core/mcp-approval.js';
import { mcpSignInNotice } from './mcp-approval.js';
import { busy, recovered, recovering } from '../ui/waiting.js';

let pageLogin = null;
let bindingTimer;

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
  pageComputers.onChange(sayRecovering);
  socket.connect();
  if (mcpRequest(location)) { setView('mcp-approval'); finishOwnLaunch(); return; }
  if (ownComputer || ownTerminals || resumesWorkspace()) {
    await openWorkspace(ownPlace());
    finishOwnLaunch();
  }
  else if (!restoreUpdatePlace()) setView('list');
}

// The sign-in page, over anything that was open (a session, a dialog). Returns its error line,
// for a reason to show at once.
export function showLogin(message) {
  clearInterval(bindingTimer);
  pageLogin = null;
  bindLogin(null);
  closeWorkspace();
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
      error.textContent = '';
      await busy(submit, async () => {
        try {
          const res = await signInWithPassword(user.value.trim(), pass.value);
          if (res.ok) {
            pass.value = '';
            await start(res.binding);
          } else error.textContent = t(res.status === 429 ? 'err.tooMany' : 'login.wrong');
        } catch (e) {
          error.textContent = t(e instanceof LoginKeySaveError ? 'login.keySaveFailed' : 'err.noServer');
        }
      });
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
  $app.replaceChildren(h('div', { class: 'page single' }, pageHead(t('login.title'), { redraw }), form));
  finishOwnLaunch(() => user.focus());
  return error;
}

export function showUnreachable(expected) {
  setView('unreachable');
  // The server out of reach is the page's state: one card under the app bar, with the way to try again.
  const redraw = () => {
    framePage({ redraw });
    $app.replaceChildren(h('div', { class: 'page page-state', 'data-page': 'unreachable' },
      emptyState(t('unreach.text'), { title: t('unreach.title'), actions: [{ label: t('common.retry'), run: () => location.reload(), primary: true }] })));
  };
  redraw();
  finishOwnLaunch();
  // The texts too, should they not have arrived the first time.
  setTimeout(() => {
    if (state.view === 'unreachable' && !state.me) {
      setLanguage(currentLang()).then(() => start(expected)).catch(() => showUnreachable(expected));
    }
  }, 5000);
}

// A computer's link lost and coming back says so in one lasting line (ui/waiting.js), gone once it is back.
const comingBack = new Set();
function sayRecovering() {
  const now = new Set();
  for (const { id, name, status } of pageComputers?.computers ?? []) {
    if (status.state !== 'reconnecting') continue;
    now.add(id);
    recovering(`link:${id}`, t('link.reconnecting', { name }));
  }
  for (const id of comingBack) if (!now.has(id)) recovered(`link:${id}`);
  comingBack.clear();
  for (const id of now) comingBack.add(id);
}

