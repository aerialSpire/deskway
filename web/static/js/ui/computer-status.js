import { h, svg } from '../core/dom.js';
import { agoText, t } from '../core/i18n.js';
import { deviceIcon, ICONS, spinner } from './controls.js';
import { busy, workspaceStatus } from '../session/workspace-state.js';
import { offerMessage } from '../models/offer-message.js';
import { ACCESS_OFF } from '../models/device-access.js';
import { setAttr, setText, syncChildren } from './dom-update.js';
import { progressMark } from './progress.js';
import { pressTip } from './tip.js';

export const computerState = ({ state, reason }, { last_seen } = {}) => {
  if (state === 'offline' && last_seen) return t('status.offlineSince', { ago: agoText(last_seen) });
  if (state === 'blocked') {
    const short = { old: 'update.required', auth: 'status.signInNeeded', ...ACCESS_OFF }[reason];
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

export const offline = ({ state }) => state === 'offline';
const warning = ({ state }) => ['failed', 'blocked', 'locked'].includes(state);

export function statusDot(status, active) {
  if (warning(status)) return 'warn';
  return ['ready', 'idle'].includes(status.state) ? active ? 'accent' : 'ok' : '';
}

// A list keeps one line for a signal or the words that stand in its place.
export function computerModel(computer, options) {
  return { device: computer, name: computer.name, icon: deviceIcon(computer), state: rowState(computer, options) };
}

function sidebarStatus({ state, reason }) {
  const key = state === 'blocked' && ['old', 'auth', 'permissions'].includes(reason) ? reason : state;
  return t(`sidebar.status.${key}`);
}

export function rowState(computer, { compact = true, fallback, sidebar = false } = {}) {
  const { status } = computer;
  const text = status.state === 'ready' ? signalDescription(status) : computerState(status, computer);
  const key = [status.state, text, status.bars, status.stale, status.kept].join(' ');
  const brief = sidebar ? sidebarStatus(status) : status.state === 'blocked' && !['old', 'auth'].includes(status.reason)
    ? t(status.reason === 'permissions' ? 'status.permissions' : 'status.blocked')
    : offline(status) ? t('status.offline') : text;
  const node = previous => latency(status, computer.id, previous, compact, fallback) ?? h('span', { class: 'computer-state',
    'data-tip': sidebar || brief !== text ? text : null }, busy(status) ? statusSpinner(text) : null, h('span', {}, brief));
  return { text, key, off: offline(status), warn: warning(status), node };
}

// A reading can arrive between pointer down and up. Only the state changes, even in a list
// whose other computers have gained or lost rows.
const displayed = new WeakMap();
export function updateState(slot, state) {
  if (displayed.get(slot) === state?.key) return;
  displayed.set(slot, state?.key);
  const next = state?.node(slot.firstElementChild);
  if (next !== slot.firstElementChild) slot.replaceChildren(...(next ? [next] : []));
}

// The state before a computer's words, one size in every state: its dot, or while it connects the turning ring a
// working terminal's badge shows (progress.js), so the words after it never move as the state changes.
export const stateMark = (status, device, dot) => busy(status)
  ? h('span', { class: 'state-mark', role: 'img', 'aria-label': computerState(status, device), title: computerState(status, device) },
    progressMark('working'))
  : h('span', { class: 'state-mark' }, h('span', { class: `dot ${dot}`, 'aria-hidden': 'true' }));

function latencyText({ rtt }) {
  return rtt === undefined ? '' : t(rtt ? 'vitals.ms' : 'vitals.subMs', { rtt });
}

function signalDescription(status) {
  const { route } = status;
  return [route && t(`route.${route}`), latencyText(status), status.stale && t('status.latencyStale'), status.kept && t('workspace.keepConnected')]
    .filter(Boolean).join(' · ') || t('route.connected');
}

// How the round trip looks: all four bars green, two or three yellow, one red (proto LATENCY_BARS_MS sets the bars).
const signalTone = ({ bars }) => bars === undefined || bars >= 4 ? 'good' : bars >= 2 ? 'fair' : 'poor';

// A computer kept connected shows the link's mark after its signal, wherever its signal is shown.
const keptMark = () => h('span', { class: 'kept-mark', 'aria-hidden': 'true' }, svg(ICONS.link));

// A WebRTC connection is live: the computer is reached now, not only known from before.
export const liveLink = (status) => status?.state === 'ready' && !status.stale;
// What a press on a live signal opens (frames/app/connection-panel.js sets it): the live connection panel.
let livePanel;
export const setLivePanel = (open) => { livePanel = open; };

export function pressSignal(status, computer, anchor, fallback) {
  if (liveLink(status) && livePanel && computer) livePanel(computer, anchor, fallback);
  else pressTip(anchor, signalDescription(status));
}

// A computer's signal, one control wherever it shows (cards, status lines, sidebars, lists, pickers): its bars, the link
// mark when kept connected, its round trip. A press says how the computer is reached by itself, whatever is shown
// beside it: live, the live connection panel; otherwise the round trip last known, in a tip.
export function latency(status, computer, previous, compact = false, fallback, mark) {
  if (status.state !== 'ready' || (!mark && !status.stale && status.rtt === undefined && !status.kept)) return null;
  const said = mark ? mark.update(status, { id: computer }) : signalDescription(status);
  const press = (event) => {
    event.preventDefault();
    event.stopPropagation();
    pressSignal(status, computer, el, fallback);
  };
  const el = previous?.matches('.lat') ? previous : h('span', { class: 'lat', role: 'button', tabindex: '0', 'data-keyboard-focus': true });
  setAttr(el, 'data-signal', signalTone(status));
  setAttr(el, 'aria-label', said);
  const tip = compact && !mark;
  setAttr(el, 'data-tip', tip ? said : null);
  setAttr(el, 'data-tip-delay', tip ? 300 : null);
  setAttr(el, 'aria-haspopup', liveLink(status) ? 'dialog' : null);
  el.onclick = press;
  el.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') press(event); };
  if (mark) {
    syncChildren(el, [mark.el]);
    return el;
  }
  let signal = el.querySelector('.signal');
  if (status.stale || status.rtt !== undefined) {
    signal ??= h('span', { class: 'signal', 'aria-hidden': 'true' }, Array.from({ length: 4 }, () => h('i')));
    signal.querySelectorAll('i').forEach((bar, i) => bar.classList.toggle('on', i < status.bars));
  } else signal = null;
  const kept = status.kept && (el.querySelector('.kept-mark') ?? keptMark());
  let value;
  if (!compact) {
    value = el.querySelector('.lat-ms') ?? h('span', { class: 'lat-ms', 'aria-hidden': 'true' });
    setText(value, latencyText(status));
  }
  syncChildren(el, [signal, kept, value]);
  return el;
}

// The way to a computer as one mark of one size, whatever its state, so nothing beside it moves: the signal when ready,
// a spinner while it connects, grey when it is away, the warning colour when it needs the person. Its words (the route
// and round trip, or the state) are its name and its tip.
export function linkMark() {
  const signal = h('span', { class: 'signal', 'aria-hidden': 'true' }, Array.from({ length: 4 }, () => h('i')));
  const turning = h('span', { class: 'link-spinner', 'aria-hidden': 'true' }, spinner());
  const kept = keptMark();
  kept.hidden = true;
  const el = h('span', { class: 'link-mark', role: 'img' }, kept, signal, turning);
  return { el, update(status, computer) {
    const ready = status.state === 'ready';
    const text = ready ? signalDescription(status) : computerState(status, computer);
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
