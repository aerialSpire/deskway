import { CAPS } from '../core/proto.js';
import { ACCESS_OFF, accessOff } from './device-access.js';

export function workspaceActions(d, t) {
  const notice = d.online ? workspaceNotice(d.workspace_access, t) : undefined;
  const open = !!d.online && !accessOff(d);
  if (d.caps?.includes(CAPS.DESK)) return { available: open };
  const available = open && (!notice || d.workspace_access === 'locked');
  return { notice, available };
}

function workspaceNotice(reason, t) {
  switch (reason) {
    case 'locked': return t('detail.workspaceLocked');
    case 'no_user_session': return t('detail.workspaceNoUser');
    case 'view_only': return t('audit.code.view_only');
  }
}

// What stands in place of a tool whose link failed (workspace-state.js): how it ended, where that has words of its own.
export const failedMessage = ({ reason, ended }, options) =>
  offerMessage({ ...ended, reason }, options) ?? offerMessage({ reason: 'failed' }, options);

export function offerMessage({ reason, established, cause, via }, { view, t }) {
  const endedText = (desktop) => t(view === 'terminal' ? 'terminal.ended' : view === 'files' ? 'files.ended' : desktop);
  switch (reason) {
    case 'failed':
    case 'gone':
      if (!established) return { action: 'retry', title: t('session.notConnected'), text: t('session.notConnectedText') };
      if (cause === 'host') return { action: 'reconnect', title: t('session.offlineTitle'), text: endedText('session.offlineText') };
      return { action: 'reconnect', title: t('session.failedTitle'), text: endedText('session.failedText') };
    case 'offline':
      return { action: 'reconnect', title: t('session.offlineTitle'), text: t(view === 'terminal' ? 'terminal.offline' : view === 'files' ? 'files.offline' : 'session.offlineText') };
    case 'remote_off': return { title: t(ACCESS_OFF.remote_off), text: t('session.remoteOff') };
    case 'browser_off': return { title: t(ACCESS_OFF.browser_off), text: t('session.browserOff') };
    case 'panel_unavailable': return { title: t('session.endedTitle'), text: t('session.panelUnavailable') };
    case 'ended':
      // A server bye after establishment means the restarted computer no longer names the session.
      if (via === 'bye' && established) return { action: 'reconnect', title: t('session.restartedTitle'), text: endedText('session.restartedText') };
      return { title: t('session.endedTitle'), text: endedText('session.endedText') };
    case 'sync_pending': return { action: 'retry', title: t('session.notConnected'), text: t('session.syncPending') };
    case 'auth':
      return { title: t('session.authTitle'), text: t('session.signInAgain') };
    case 'locked': return { action: 'desktop', title: t('session.endedTitle'), text: workspaceNotice(reason, t) };
    case 'no_user_session':
      if (view === 'desktop') return { title: t('session.endedTitle'), text: t('session.noUserSession') };
      return { action: 'desktop', title: t('session.endedTitle'), text: workspaceNotice(reason, t) };
    case 'user_changed': return { title: t('session.endedTitle'), text: t('detail.workspaceUserChanged') };
    case 'view_only': return { title: workspaceNotice(reason, t) };
    case 'no_terminal': return { title: t('terminal.unavailable') };
    case 'permissions': return { title: t('session.permissionsTitle'), text: t('session.permissionsText') };
    case 'full': return { title: t('session.cantConnect'), text: t('workspace.full') };
    case 'unreachable': return { title: t('session.unreachableTitle'), text: t('session.unreachableText') };
    case 'nokey': return { title: t('session.cantConnect'), text: t('session.signInAgain') };
    case 'no_desktop': return { title: t('session.noDesktop') };
    case 'forbidden': return { title: t('session.forbiddenTitle'), text: t('session.forbiddenText') };
    case 'forged': return { title: t('session.impostorTitle'), text: t('session.forged') };
  }
}
