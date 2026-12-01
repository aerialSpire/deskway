// Signing in with a password and, for a new browser, approval from a signed-in device.
import { $app, h, loading } from '../dom.js';
import { separateHomeScreenApp } from '../env.js';
import { t, currentLang, setLanguage } from '../i18n.js';
import { api, socket } from '../net.js';
import { ensurePasskey, reportPasskey, storedPasskey, deviceLabel } from '../auth.js';
import { keyCode } from '../auth-messages.js';
import { browserSignIn } from '../browser-sign-in.js';
import { state, setView, currentSession } from '../state.js';
import { closeDialogs } from '../dialogs.js';
import { ownComputer } from '../windows.js';
import { finishOwnLaunch, ownLaunchActive } from '../own-launch.js';
import { topbar, heading, codeBox } from './common.js';
import { mcpRequest } from '../mcp-approval.js';
import { mcpSignInNotice } from './mcp-approval.js';

// Not through api(): a 401 here is the answer asked for.
const getSession = () => fetch('/api/me');
const signIn = browserSignIn({ getSession, ensurePasskey, reportPasskey, keyCode });

// Finds out who is signed in, then shows the computers, or the sign-in page.
export async function start(afterSetup = false) {
  let res, waiting;
  try {
    ({ res, waiting } = afterSetup ? { res: await getSession() } : await signIn.current());
  } catch {
    // Not signed out: the server is unreachable. Saying "sign in" here would be wrong.
    showUnreachable();
    return;
  }
  if (waiting) { showWaiting(waiting.code, waiting); return; }
  if (res.status === 401) { showLogin(); return; }
  if (!res.ok) { showUnreachable(); return; }
  state.me = await res.json();
  if (mcpRequest(location)) { setView('mcp-approval'); finishOwnLaunch(); return; }
  state.devicesLoaded = false;
  socket.connect();
  // The first device report takes over in an own window. Detail is drawn if that falls back.
  if (ownComputer) setView(ownLaunchActive() ? 'launch' : 'detail', ownComputer);
  else setView('list');
}

// Posts a sign-in. An answer that went through goes to `done(res)`; otherwise `error` says why:
// too many tries, `wrong` (the key of what was wrong), or no server.
async function postSignIn(body, error, wrong, done) {
  error.textContent = '';
  try {
    const res = await api('POST', '/api/login', body);
    if (res.ok) await done(res);
    else error.textContent = t(res.status === 429 ? 'err.tooMany' : wrong);
  } catch {
    error.textContent = t('err.noServer');
  }
}

// The sign-in page, over anything that was open (a session, a dialog). Returns its error line,
// for a reason to show at once.
export function showLogin() {
  currentSession()?.leave();
  closeDialogs();
  socket.close();
  setView('login');
  const user = h('input', { class: 'input', autocomplete: 'username', required: true });
  const pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', required: true });
  const error = h('div', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, t('login.submit'));
  const form = h('form', {
    class: 'form login',
    onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      await postSignIn({ user: user.value.trim(), password: pass.value }, error, 'login.wrong', async (res) => {
        if (res.status === 202) showWaiting((await res.json()).code);
        else await start();
      });
      submit.disabled = false;
    },
  },
  // Opened from the Home Screen: signed in apart from Safari, and a new device.
  separateHomeScreenApp() ? h('div', { class: 'note-box', role: 'note' }, h('div', {}, h('b', {}, t('login.homeAppTitle')), t('login.homeAppText'))) : null,
  mcpSignInNotice(),
  h('div', { class: 'fields' },
    h('label', {}, t('login.user'), user),
    h('label', {}, t('login.password'), pass)),
  error,
  submit);
  // A new language redraws the page, keeping the account name already typed.
  const redraw = () => {
    const typed = user.value;
    showLogin();
    const again = $app.querySelector('.login input');
    if (again) again.value = typed;
  };
  const licenses = h('a', { href: '/legal/THIRD-PARTY-NOTICES.txt', target: '_blank', rel: 'noopener' }, t('menu.licenses'));
  $app.replaceChildren(h('div', { class: 'page single' }, topbar(null, { redraw }), heading(t('login.title')), form, licenses));
  finishOwnLaunch(() => user.focus());
  return error;
}

let waitTimer = null;

// A new device waits here. It first makes its passkey, then shows six digits made from that
// key; the person checks them on a device that is already signed in and approves there.
function showWaiting(serverCode, prepared = null) {
  clearInterval(waitTimer);
  currentSession()?.leave();
  closeDialogs();
  socket.close();
  state.me = null;
  setView('waiting');
  const current = () => state.view === 'waiting' && waitTimer === timer;
  const stop = () => {
    clearInterval(timer);
    if (waitTimer === timer) waitTimer = null;
  };
  const timer = setInterval(async () => {
    try {
      // Not through api(): this device is not signed in yet, so a 401 is no sign-out.
      const res = await fetch('/api/login/status');
      if (!current()) return;
      if (res.status === 204) {
        stop();
        await start();
      } else if (res.status === 410) {
        stop();
        showLogin().textContent = t('wait.rejected');
      }
    } catch { /* keep waiting through a network blip */ }
  }, 2000);
  waitTimer = timer;

  // A device with no key yet is named first, with the name its kind gives it filled in: the
  // one approving it, and its computers, see that name.
  const name = prepared || storedPasskey() ? null : h('input', { class: 'input', value: deviceLabel(), maxlength: 40, required: true });
  let naming = !!name;
  let result = prepared;
  const back = () => h('button', { class: 'btn text', type: 'button', onclick: () => { stop(); showLogin(); } }, t('wait.back'));
  const redraw = () => {
    if (!current()) return;
    const focused = naming && document.activeElement === name;
    const form = naming
      ? h('form', { class: 'form name-step', onsubmit: (e) => { e.preventDefault(); prepare(name.value.trim() || deviceLabel()); } },
        mcpSignInNotice(),
        h('div', { class: 'fields' }, h('label', {}, t('wait.name'), name)),
        h('button', { class: 'btn primary block', type: 'submit' }, t('common.continue')), back())
      : h('div', { class: 'form' }, mcpSignInNotice(), h('div', { class: 'wait-step' },
        result ? [
          h('p', { class: 'hint' }, t('wait.hint')),
          codeBox(result.code, t('wait.codeLabel', { code: result.code })),
          loading(t('wait.waiting')),
          result.noKey ? h('p', { class: 'hint' }, t('wait.noKey')) : null,
        ] : loading(t('wait.preparing'))), back());
    $app.replaceChildren(h('div', { class: 'page single' }, topbar(null, { redraw }), heading(t('wait.title')), form));
    if (focused) name.focus();
  };
  async function prepare(label) {
    naming = false;
    redraw();
    result = await signIn.waiting(label, serverCode);
    redraw();
  }
  if (naming || result) redraw();
  else prepare();
  finishOwnLaunch(() => name?.select());
}

export function showUnreachable() {
  setView('unreachable');
  const redraw = () => $app.replaceChildren(h('div', { class: 'page single' },
    topbar(null, { redraw }), heading(t('unreach.title')),
    h('p', { class: 'lead' }, t('unreach.text')),
    h('div', { class: 'actions-row' }, h('button', { class: 'btn primary', onclick: () => location.reload() }, t('common.retry')))));
  redraw();
  finishOwnLaunch();
  // The texts too, should they not have arrived the first time.
  setTimeout(() => { if (state.view === 'unreachable' && !state.me) setLanguage(currentLang()).then(start).catch(showUnreachable); }, 5000);
}
