import { h } from '../dom.js';
import { agoText, t } from '../i18n.js';
import { spinner } from '../ui/controls.js';
import { computerUpdateText } from '../ui/version-note.js';
import { busy, workspaceStatus } from '../session/workspace-state.js';
import { offerMessage } from './offer-message.js';

export const computerState = ({ state, reason, account }, { name, last_seen } = {}) => {
  if (state === 'offline' && last_seen) return t('status.offlineSince', { ago: agoText(last_seen) });
  if (state === 'blocked') {
    if (reason === 'old') return computerUpdateText(name);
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

export function drawLinkStatus(el, device, retry) {
  const status = device?.status;
  const text = !status || status.state === 'ready' ? '' : computerState(status, device);
  if (el.textContent === text && el.dataset.computer === device?.id) return;
  if (device) el.dataset.computer = device.id;
  else delete el.dataset.computer;
  el.replaceChildren(busy(status ?? {}) ? spinner() : null,
    status?.state === 'failed' && retry ? h('button', { class: 'btn text compact', onclick: retry }, text) : text);
}
