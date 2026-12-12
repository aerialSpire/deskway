import { h } from '../dom.js';
import { agoText, t } from '../i18n.js';
import { spinner } from '../ui/controls.js';
import { busy, workspaceStatus } from '../session/workspace-state.js';
import { offerMessage } from './offer-message.js';
import { setAttr } from '../ui/dom-update.js';

export const computerState = ({ state, reason, account }, { last_seen } = {}) => {
  if (state === 'offline' && last_seen) return t('status.offlineSince', { ago: agoText(last_seen) });
  if (state === 'blocked') {
    const short = { old: 'update.required', auth: 'status.signInNeeded' }[reason];
    if (short) return t(short);
    const notice = offerMessage({ reason }, { view: 'terminal', t });
    return notice?.text ?? notice?.title ?? t('session.cantConnect');
  }
  return t({
    idle: 'status.idle', connecting: 'route.connecting', ready: 'route.connected',
    reconnecting: 'route.reconnecting', offline: 'status.offline', locked: account ? 'workspace.locked' : 'detail.workspaceLocked', failed: 'common.retry',
  }[state]);
};

export const statusFor = (source, device) => source?.link(device.id)?.status ?? workspaceStatus({ device });
export const statusSpinner = (label) => h('span', { class: 'link-spinner', title: label, role: 'img', 'aria-label': label }, spinner());
export const statusMark = (status, device) => busy(status) ? statusSpinner(computerState(status, device)) : null;

export function latencyText({ rtt }) {
  return rtt === undefined ? '' : t(rtt ? 'vitals.ms' : 'vitals.subMs', { rtt });
}

export function latency(status) {
  if (status.state !== 'ready' || (!status.stale && status.rtt === undefined)) return null;
  return h('span', { class: status.bars === 1 ? 'lat warn' : 'lat', title: t(status.stale ? 'status.latencyStale' : 'vitals.latency'),
    ...(status.stale && { role: 'img', 'aria-label': t('status.latencyStale') }) },
    h('span', { class: 'signal', 'aria-hidden': 'true' },
      Array.from({ length: 4 }, (_, i) => h('i', { class: i < status.bars ? 'on' : '' }))),
    latencyText(status));
}

// The way to a computer as one mark of one size, whatever its state, so nothing beside it moves: the signal when ready,
// a spinner while it connects, grey when it is away, the warning colour when it needs the person. Its words (the route
// and round trip, or the state) are its name and its tip.
export function linkMark() {
  const signal = h('span', { class: 'signal', 'aria-hidden': 'true' }, Array.from({ length: 4 }, () => h('i')));
  const turning = h('span', { class: 'link-spinner', 'aria-hidden': 'true' }, spinner());
  const el = h('span', { class: 'link-mark', role: 'img' }, signal, turning);
  return { el, update(status, computer) {
    const ready = status.state === 'ready';
    const text = ready ? [status.route && t(`route.${status.route}`), latencyText(status)].filter(Boolean).join(' · ') || t('route.connected')
      : computerState(status, computer);
    const look = busy(status) ? 'busy' : ['failed', 'blocked', 'locked'].includes(status.state) || (ready && status.bars === 1) ? 'warn'
      : ready && !status.stale ? 'ok' : 'off';
    setAttr(el, 'data-look', look);
    setAttr(el, 'aria-label', text);
    setAttr(el, 'title', text);
    signal.querySelectorAll('i').forEach((bar, i) => bar.classList.toggle('on', look === 'warn' ? !ready || i < status.bars : look === 'ok' && i < (status.bars ?? 4)));
    return text;
  } };
}

export function drawLinkStatus(el, device, retry) {
  const status = device?.status;
  const text = !status || status.state === 'ready' ? '' : computerState(status, device);
  if (el.textContent === text && el.dataset.computer === device?.id) return;
  if (device) el.dataset.computer = device.id;
  else delete el.dataset.computer;
  el.replaceChildren(...busy(status ?? {}) ? [spinner()] : [],
    status?.state === 'failed' && retry ? h('button', { class: 'btn text compact', onclick: retry }, text) : text);
}
