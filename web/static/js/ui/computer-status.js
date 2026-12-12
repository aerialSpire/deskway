import { h, svg } from '../core/dom.js';
import { agoText, t } from '../core/i18n.js';
import { ICONS, spinner } from './controls.js';
import { busy, workspaceStatus } from '../session/workspace-state.js';
import { offerMessage } from '../models/offer-message.js';
import { setAttr } from './dom-update.js';
import { progressMark } from './progress.js';
import { pressTip } from './tip.js';

export const computerState = ({ state, reason }, { last_seen } = {}) => {
  if (state === 'offline' && last_seen) return t('status.offlineSince', { ago: agoText(last_seen) });
  if (state === 'blocked') {
    const short = { old: 'update.required', auth: 'status.signInNeeded' }[reason];
    if (short) return t(short);
    const notice = offerMessage({ reason }, { view: 'terminal', t });
    return notice?.text ?? notice?.title ?? t('session.cantConnect');
  }
  return t({
    idle: 'status.idle', connecting: 'route.connecting', ready: 'route.connected',
    reconnecting: 'route.reconnecting', offline: 'status.offline', locked: 'workspace.locked', failed: 'session.cantConnect',
  }[state]);
};

export const statusFor = (source, device) => source?.link(device.id)?.status ?? workspaceStatus({ device });
const statusSpinner = (label) => h('span', { class: 'link-spinner', title: label, role: 'img', 'aria-label': label }, spinner());

const warning = ({ state }) => ['failed', 'blocked', 'locked'].includes(state);

export function statusDot(status, active) {
  if (warning(status)) return 'warn';
  return ['ready', 'idle'].includes(status.state) ? active ? 'accent' : 'ok' : '';
}

// A list keeps one line for a signal or the words that stand in its place.
export function rowState(computer) {
  const { status } = computer;
  const text = latencyText(status) || computerState(status, computer);
  const key = [status.state, text, status.bars, status.stale, status.kept].join(' ');
  return { text, key, off: status.state === 'offline', warn: warning(status),
    node: () => latency(status, computer.id) ?? h('span', { class: 'side-state-text', title: text },
      busy(status) ? statusSpinner(text) : null, h('span', {}, text)) };
}

// The state before a computer's words, one size in every state: its dot, or while it connects the turning ring a
// working terminal's badge shows (progress.js), so the words after it never move as the state changes.
export const stateMark = (status, device, dot) => busy(status)
  ? h('span', { class: 'state-mark', role: 'img', 'aria-label': computerState(status, device), title: computerState(status, device) },
    progressMark('working'))
  : h('span', { class: 'state-mark' }, h('span', { class: `dot ${dot}`, 'aria-hidden': 'true' }));

export function latencyText({ rtt }) {
  return rtt === undefined ? '' : t(rtt ? 'vitals.ms' : 'vitals.subMs', { rtt });
}

// How the round trip looks: all four bars green, two or three yellow, one red (proto LATENCY_BARS_MS sets the bars).
const signalTone = ({ bars }) => bars === undefined || bars >= 4 ? 'good' : bars >= 2 ? 'fair' : 'poor';

// A computer kept connected shows the link's mark after its signal, wherever its signal is shown.
const keptMark = (status) => status.kept ? h('span', { class: 'kept-mark', 'aria-hidden': 'true' }, svg(ICONS.link)) : null;

// A WebRTC connection is live: the computer is reached now, not only known from before.
export const liveLink = (status) => status?.state === 'ready' && !status.stale;
// What a press on a live signal opens (frames/app/connection-panel.js sets it): the live connection panel.
let livePanel;
export const setLivePanel = (open) => { livePanel = open; };

// A computer's signal, one control wherever it shows (cards, status lines, sidebars, lists, pickers): its bars, the link
// mark when kept connected, its round trip. A press says how the computer is reached by itself, whatever is shown
// beside it: live, the live connection panel; otherwise the round trip last known, in a tip.
export function latency(status, computer) {
  if (status.state !== 'ready' || (!status.stale && status.rtt === undefined && !status.kept)) return null;
  const signal = !status.stale && status.rtt === undefined ? null : h('span', { class: 'signal', 'aria-hidden': 'true' },
    Array.from({ length: 4 }, (_, i) => h('i', { class: i < status.bars ? 'on' : '' })));
  const said = [latencyText(status) || null, status.stale && t('status.latencyStale'), status.kept && t('workspace.keepConnected')]
    .filter(Boolean).join(' · ') || t('route.connected');
  const press = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (liveLink(status) && livePanel && computer) livePanel(computer, el);
    else pressTip(el, said);
  };
  const el = h('span', { class: 'lat', role: 'button', tabindex: '0', 'data-signal': signalTone(status), 'aria-label': said,
    'aria-haspopup': liveLink(status) ? 'dialog' : null, onclick: press,
    onkeydown: (event) => { if (event.key === 'Enter' || event.key === ' ') press(event); } },
    signal, keptMark(status), h('span', { class: 'lat-ms', 'aria-hidden': 'true' }, latencyText(status)));
  return el;
}

// The way to a computer as one mark of one size, whatever its state, so nothing beside it moves: the signal when ready,
// a spinner while it connects, grey when it is away, the warning colour when it needs the person. Its words (the route
// and round trip, or the state) are its name and its tip.
export function linkMark() {
  const signal = h('span', { class: 'signal', 'aria-hidden': 'true' }, Array.from({ length: 4 }, () => h('i')));
  const turning = h('span', { class: 'link-spinner', 'aria-hidden': 'true' }, spinner());
  const kept = h('span', { class: 'kept-mark', 'aria-hidden': 'true', hidden: true }, svg(ICONS.link));
  const el = h('span', { class: 'link-mark', role: 'img' }, kept, signal, turning);
  return { el, update(status, computer) {
    const ready = status.state === 'ready';
    const text = ready ? [status.route && t(`route.${status.route}`), latencyText(status), status.kept && t('workspace.keepConnected')]
      .filter(Boolean).join(' · ') || t('route.connected') : computerState(status, computer);
    kept.hidden = !(ready && status.kept);
    const look = busy(status) ? 'busy' : warning(status) ? 'warn'
      : ready && !status.stale ? 'ok' : 'off';
    setAttr(el, 'data-look', look);
    setAttr(el, 'data-signal', look === 'ok' ? signalTone(status) : null);
    setAttr(el, 'aria-label', text);
    setAttr(el, 'title', text);
    signal.querySelectorAll('i').forEach((bar, i) => bar.classList.toggle('on', look === 'warn' ? !ready || i < status.bars : look === 'ok' && i < (status.bars ?? 4)));
    return text;
  } };
}
