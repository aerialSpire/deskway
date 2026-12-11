// Startup: wires the pages, the server's messages and the page's own events together, then
// loads the language and finds out who is signed in.
import { connections } from './session/connections.js';
import { stopComputers } from './terminals/computers.js';
import { singleWindowApp, store } from './env.js';
import { ownComputer } from './windows.js';
import { browserAppearance } from './appearance.js';
import { pickLanguage, setLanguage, t } from './i18n.js';
import { checkClientUpdate, finishClient, showClientUpdates } from './client.js';
import { onUnauthorized, socket } from './net.js';
import { state, device, endCurrentSession, setDevices, registerPage, restorePage, render, renderFromServer, updateWatch, currentSession, followsServer, rememberUpdatePlace } from './state.js';
import { onDialogClosed } from './views/page-dialogs.js';
import { start, signOut, checkSession, showLogin, showUnreachable } from './views/login.js';
import { currentRoots } from './controller-login.js';
import { captureSetupLink, showSetup } from './views/setup.js';
import { renderList, onThumb } from './views/list.js';
import { renderDetail } from './views/detail.js';
import { renderDevices } from './views/devices.js';
import { renderPreferences } from './views/preferences.js';
import { renderAccount } from './views/account.js';
import { renderMembers } from './views/members.js';
import { renderRelays } from './views/relays.js';
import { closeAiClient, renderAiClient } from './views/ai-client.js';
import { renderMcpApproval } from './views/mcp-approval.js';
import { showNextApproval } from './views/approvals.js';
import { startOwnWindow } from './views/takeover.js';
import { startPwa } from './pwa.js';
import { locate } from './here.js';
import { onAudit } from './views/audit.js';
import { installAppFeel } from './ui/app-feel.js';
import { installFocusRule, isTypingPlace } from './ui/focus.js';
import { installClipTips } from './ui/tip.js';
import { Signal } from './proto.js';
import { finishOwnLaunch, startOwnLaunch } from './own-launch.js';
import { versionNote } from './ui/version-note.js';

const setupLink = captureSetupLink();
browserAppearance();
installAppFeel();
installFocusRule();
// In the browser only the texts made by tipText show their full text.
installClipTips('.tip-text');
startPwa(() => { if (!currentSession() && state.view !== 'login') render(); });
const note = document.getElementById('client-note');
let readyAction, retryAction, composing = false, lastInput = -Infinity;
const presentClientNote = () => {
  const retry = !readyAction && retryAction;
  note.hidden = !readyAction && !retry;
  note.replaceChildren(...(note.hidden ? [] : [versionNote(t(retry ? 'boot.downloadFailed' : 'update.ready'), {
    action: retry || readyAction, label: t(retry ? 'common.retry' : 'update.now'), warning: Boolean(retry),
  })]));
};
showClientUpdates({
  canUpdate: () => !currentSession() && !composing && performance.now() - lastInput > 1500,
  beforeReload() {
    rememberUpdatePlace();
    if (state.view === 'setup') setupLink?.restoreLink();
  },
  ready(action) {
    if (readyAction === action) return;
    readyAction = action;
    presentClientNote();
  },
  downloadFailed(failed, retry = () => finishClient().catch(() => {})) {
    retryAction = failed ? retry : null;
    presentClientNote();
  },
});
new MutationObserver(presentClientNote).observe(document.documentElement, { attributeFilter: ['lang'] });
for (const type of ['keydown', 'beforeinput', 'compositionstart', 'compositionend']) {
  document.addEventListener(type, (event) => {
    if (type === 'compositionend') composing = false;
    if (!isTypingPlace(event.target) && !event.target.isContentEditable) return;
    lastInput = performance.now();
    if (type === 'compositionstart') composing = true;
  }, true);
}
registerPage('list', renderList);
registerPage('detail', renderDetail);
registerPage('devices', renderDevices);
registerPage('preferences', renderPreferences);
registerPage('account', renderAccount);
registerPage('members', renderMembers);
registerPage('relays', renderRelays);
registerPage('aiclient', renderAiClient, closeAiClient);
registerPage('mcp-approval', renderMcpApproval);
window.addEventListener('popstate', restorePage);
onUnauthorized(() => signOut());
// A request to approve waits while another dialog is open.
onDialogClosed(showNextApproval);

socket.onUp = async () => {
  if (!await checkSession().catch(() => false)) return;
  if (state.socketDown) {
    state.socketDown = false;
    if (followsServer()) render();
  }
  updateWatch();
  locate();
  // A session outlives the socket: its connection claims it again on the new one.
  connections.onSocketUp();
};
socket.onDown = () => {
  state.socketDown = true;
  connections.onSocketDown();
  if (state.view === 'launch') showUnreachable();
  else if (followsServer()) render();
  // The server may have closed it because this browser was signed out (removed, or its account
  // removed): asking who is signed in shows the sign-in page then (api's 401), which also ends
  // a session. Unreachable, it stays as it is.
  checkSession().catch(() => {});
};
socket.onMessage = (m) => {
  if (m.session !== undefined) { connections.onSignal(m); return; }
  switch (m.type) {
    case Signal.PASSWORD_CHANGED:
      signOut('pw.signedOut');
      break;
    case Signal.HELLO:
      checkClientUpdate(m);
      break;
    case Signal.DEVICES: {
      const previous = state.view === 'detail' && device();
      setDevices(m.devices || []);
      currentSession()?.toolbar?.showAi(state.devices.find((d) => d.id === currentSession().device.id));
      renderFromServer(previous);
      startOwnWindow();
      break;
    }
    case Signal.APPROVALS:
      state.approvals = m.approvals || [];
      // Add an AI client shows an AI client's request itself.
      if (state.view === 'aiclient') render();
      showNextApproval();
      break;
    case Signal.THUMB:
      onThumb(m);
      break;
    case Signal.AUDIT:
      onAudit(m);
      break;
  }
};

document.addEventListener('fullscreenchange', showNextApproval);
// Back after a while in the background, or the network is back: the socket may have died without
// the browser knowing yet (net.js, renew).
const AWAY_MS = 10000;
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else currentRoots().then((keys) => {
    if (keys && hiddenAt && Date.now() - hiddenAt >= AWAY_MS) socket.renew();
  });
});
window.addEventListener('storage', (event) => {
  if (event.key === 'deskway.login' || event.key === null) currentRoots();
});
window.addEventListener('online', () => socket.renew());
// Leaving the page (closing it, or reloading it) ends the session, telling the computer; a
// reload starts a new page handle. Safari may keep the page frozen in memory instead of closing
// it; a page that comes back from that freeze starts fresh.
window.addEventListener('pagehide', (e) => {
  const session = currentSession();
  // This traversal is already leaving the computer's page.
  if (session && ownComputer && singleWindowApp()) endCurrentSession(session);
  session?.leave();
  stopComputers();
  connections.endAll();
  if (e.persisted) socket.close();
});
window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });

// The e2e tests' surface, loaded only when they ask for it (test-api.js).
const testEntry = './test-api.js';
if (store.get('deskway.test') === '1') (await import(testEntry)).installTestApi();
// The texts first, so the first screen is already in the right language.
const texts = setLanguage(pickLanguage());
startOwnLaunch(texts);
export const firstScreen = texts.then(() => {
  if (!setupLink) return start();
  finishOwnLaunch();
  return showSetup(setupLink, start, showLogin);
}).catch(showUnreachable);
