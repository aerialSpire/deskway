export const endStates = Object.freeze({
  left: 'unavailable', taken: 'unavailable', ended: 'unavailable', busy: 'unavailable',
  failed: 'reconnecting', gone: 'reconnecting', offline: 'offline', auth: 'unavailable',
  sync_pending: 'unavailable', forbidden: 'unavailable', permissions: 'unavailable',
  no_desktop: 'unavailable', no_terminal: 'unavailable', locked: 'unavailable',
  no_user_session: 'unavailable', panel_unavailable: 'unavailable', user_changed: 'unavailable',
  view_only: 'unavailable', denied: 'unavailable', full: 'unavailable', ai_off: 'unavailable',
  idle: 'unavailable', remote_off: 'unavailable', unreachable: 'unavailable',
  old: 'unavailable', nokey: 'unavailable', forged: 'unavailable',
});

export function workspaceState({ online, connection, end, access, retrying }) {
  if (end && (!Object.hasOwn(endStates, end) || endStates[end] === 'unavailable')) return { state: 'unavailable', reason: end };
  if (!online) return { state: 'offline' };
  if (end === 'offline') return { state: 'offline', reason: end };
  if (end || connection === 'recovering') return { state: 'reconnecting', ...(end && { reason: end }) };
  if (connection !== 'active' || !access) return { state: retrying ? 'reconnecting' : 'connecting' };
  if (!access.reason) return { state: 'ready' };
  if (access.reason === 'locked' && access.account) return { state: 'locked', account: access.account };
  return { state: 'unavailable', reason: access.reason };
}

const retrySeconds = [1, 2, 5, 10, 30];
export const retryDelay = (attempt) => retrySeconds[Math.min(attempt, retrySeconds.length - 1)] * 1000;
