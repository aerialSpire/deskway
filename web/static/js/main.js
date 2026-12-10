import { relayConnections } from './session/file-relay.js';
// Startup: wires the pages, the server's messages and the page's own events together, then
// loads the language and finds out who is signed in.
import { store } from './env.js';
import { browserAppearance } from './appearance.js';
import { pickLanguage, setLanguage } from './i18n.js';
import { onUnauthorized, socket } from './net.js';
import { state, device, registerPage, restorePage, render, renderFromServer, updateWatch, currentSession, followsServer } from './state.js';
import { onDialogClosed } from './dialogs.js';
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
import { installAppFeel } from './app-feel.js';
import { installFocusRule } from './focus.js';
import { installClipTips } from './views/tip.js';
import { PROTOCOL_VERSION, Signal } from './proto.js';
import { finishOwnLaunch, startOwnLaunch } from './own-launch.js';

const setupLink = captureSetupLink();
browserAppearance();
installAppFeel();
installFocusRule();
// In the browser only the texts made by tipText show their full text.
installClipTips('.tip-text');
startPwa(() => { if (!currentSession() && state.view !== 'login') render(); });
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
  currentSession()?.connection.onSocketUp();
  for (const connection of relayConnections.values()) connection.onSocketUp();
};
socket.onDown = () => {
  state.socketDown = true;
  currentSession()?.connection.onSocketDown();
  for (const connection of relayConnections.values()) connection.onSocketDown();
  if (state.view === 'launch') showUnreachable();
  else if (followsServer()) render();
  // The server may have closed it because this browser was signed out (removed, or its account
  // removed): asking who is signed in shows the sign-in page then (api's 401), which also ends
  // a session. Unreachable, it stays as it is.
  checkSession().catch(() => {});
};
socket.onMessage = (m) => {
  const relay = relayConnections.get(m.session);
  if (relay) { relay.onSignal(m); return; }
  switch (m.type) {
    case Signal.PASSWORD_CHANGED:
      signOut('pw.signedOut');
      break;
    case Signal.HELLO:
      // A server newer than this page (another protocol, or another build after a deploy): the
      // pages say so, and reloading takes the new one. Never in the middle of a session.
      if (m.build && !state.build) state.build = m.build;
      if (m.version > PROTOCOL_VERSION || (m.build && m.build !== state.build)) {
        state.updateReady = true;
        if (!currentSession()) render();
      }
      break;
    case Signal.DEVICES: {
      const previous = state.view === 'detail' && device();
      state.devices = m.devices || [];
      state.devicesLoaded = true;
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
    case Signal.ICE: {
      const connection = currentSession()?.connection;
      if (connection?.id === m.session) connection.onSignal(m);
      break;
    }
    case Signal.THUMB:
      onThumb(m);
      break;
    case Signal.AUDIT:
      onAudit(m);
      break;
    case Signal.NONCE:
    case Signal.ATTACHED:
    case Signal.PRESENCE:
    case Signal.ANSWER:
    case Signal.CANDIDATE:
    case Signal.BYE: {
      const s = currentSession();
      if (s && m.session === s.connection.id) s.connection.onSignal(m);
      break;
    }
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
  currentSession()?.leave();
  if (e.persisted) socket.close();
});
window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });

// The e2e tests' surface, loaded only when they ask for it (test-api.js).
if (store.get('deskway.test') === '1') (await import('./test-api.js')).installTestApi();
// The texts first, so the first screen is already in the right language.
const texts = setLanguage(pickLanguage());
startOwnLaunch(texts);
texts.then(() => {
  if (!setupLink) return start();
  finishOwnLaunch();
  return showSetup(setupLink, start, showLogin);
}).catch(showUnreachable);
