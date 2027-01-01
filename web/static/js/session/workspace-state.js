import { LATENCY_BARS_MS, PROTOCOL_VERSION } from '../core/proto.js';
import { accessOff } from '../models/device-access.js';

export const TIMING = Object.freeze({
  sample: 1_000,       // Read local WebRTC counters once a second.
  stale: 4_000,        // An idle browser checks its path about every 2.5 s.
  inputStale: 2_000,   // Pending input should get an answer sooner.
  window: 10_000,      // A median over ten seconds smooths individual checks.
  latency: 2_000,      // Give the display time to settle between readings.
  showBusy: 300,       // Hide brief negotiations and path flaps.
  deadline: 30_000,    // Match the host's negotiation and ICE recovery deadlines.
  deskReply: 5_000,    // Wait for a seat reply before retrying on the live control channel.
  iceRefresh: 1_000,   // Use existing relay credentials if signaling is slow.
  retry: Object.freeze([1_000, 2_000, 5_000, 10_000, 30_000]), // Rebuild promptly, then back off.
  wakeProbe: 1_000,    // Give the current path one sample to prove it still works.
  sleep: 10_000,       // A timer this late is a reason to check all paths.
  unused: 120_000,     // Keep an on-demand link briefly after its last use.
  stallInput: 3_000,   // Input nobody acknowledged although the path still answers checks.
  stallRate: 10_000,   // A sending estimate that collapsed and stays there while more is wanted.
  stallProbe: 5_000,   // What measuring the speed again gets before the path is changed.
  stallPause: 30_000,  // Do not change paths again and again on a line that is simply slow.
});

const blocked = new Set(['auth', 'nokey', 'old', 'forged', 'forbidden', 'permissions', 'no_user_session',
  'panel_unavailable', 'user_changed', 'remote_off', 'browser_off', 'full', 'no_desktop', 'no_terminal', 'view_only', 'denied', 'ai_off']);

export const retryable = (reason) => reason === 'failed' || reason === 'gone';
export const retryDelay = (attempt) => TIMING.retry[Math.min(attempt, TIMING.retry.length - 1)];
export const busy = ({ state }) => state === 'connecting' || state === 'reconnecting';

// `ended`: how the connection that ended for the reason `end` did (connection.js 'ended'), kept in the status for its words.
export function workspaceStatus({ device, running, connection, end, ended, access, retrying, health, kept }) {
  const { online, key_status, version } = device;
  const refusal = (reason, account) => ({ state: reason === 'locked' ? 'locked' : 'blocked', reason, ...(account && { account }) });
  // The server refuses a computer that is too old: it stays offline until it is updated, so that comes first.
  if (version && version < PROTOCOL_VERSION) return Object.freeze(refusal('old'));
  if (!online || end === 'offline') return Object.freeze({ state: 'offline' });
  if (key_status === 'sign_in_again') return Object.freeze(refusal('auth'));
  const off = accessOff(device);
  if (off) return Object.freeze(refusal(off));
  if (!running || (!connection && !end && !retrying)) return Object.freeze({ state: 'idle' });
  if (blocked.has(end) || end === 'locked') return Object.freeze(refusal(end));
  if (end && !retrying) return Object.freeze({ state: 'failed', reason: end, ...(ended && { ended }) });
  if (retrying || connection === 'recovering') return Object.freeze({ state: 'reconnecting' });
  if (connection !== 'active' || !access) return Object.freeze({ state: 'connecting' });
  if (access.reason) return Object.freeze(refusal(access.reason, access.account));
  const { route, rtt, bars, stale } = health ?? {};
  // Kept connected (the person's choice): said with the round trip, so the list tells these computers apart.
  return Object.freeze({ state: 'ready', ...(route && { route }), ...(stale ? { stale } : rtt === undefined ? {} : { rtt, bars }), ...(kept && { kept }) });
}

export function sameStatus(a, b) {
  return a.state === b.state && a.reason === b.reason && a.account === b.account &&
    a.route === b.route && a.rtt === b.rtt && a.bars === b.bars && a.stale === b.stale && a.kept === b.kept &&
    a.ended === b.ended;
}

export function pathProgress(previous, { pair, counters }, now) {
  const changed = pair !== previous?.pair;
  const advanced = !!pair && (previous?.pair === undefined
    ? counters.some((value) => value > 0)
    : changed || counters.some((value, i) => value > (previous.counters[i] ?? 0)));
  return { pair, counters, advanced, last: advanced ? now : previous?.last ?? now };
}

export function pathHealth(previous, { route, rtt, progress, pendingSince = Infinity }, now) {
  const stale = now - progress.last >= TIMING.stale ||
    (now - Math.max(progress.last, pendingSince) >= TIMING.inputStale);
  const health = { ...previous, route, stale };
  if (stale || !Number.isFinite(rtt) || now - (previous?.at ?? -Infinity) < TIMING.latency) return health;
  const crossed = LATENCY_BARS_MS.filter((bound) => rtt >= bound).length;
  const shown = 4 - (previous?.bars ?? 4 - crossed);
  const prior = previous?.crossed ?? shown;
  // Each bound needs two readings on its other side, even when the readings cross different bounds.
  const level = crossed > shown ? Math.max(shown, Math.min(crossed, prior))
    : Math.min(shown, Math.max(crossed, prior));
  return { ...health, at: now, rtt: Math.round(rtt), crossed, bars: 4 - level };
}
