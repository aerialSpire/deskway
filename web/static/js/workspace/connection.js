// How the shown computer is reached: one button in the bar, the same in every tool, and the details under it.
import { h, svg } from '../dom.js';
import { ICONS, spinner } from '../ui/controls.js';
import { t } from '../i18n.js';
import { CAPS, Control } from '../proto.js';
import { busy } from '../session/workspace-state.js';
import { setAttr, setText } from '../ui/dom-update.js';
import { computerState, latencyText } from '../views/computer-status.js';
import { ConnectionDetails } from '../views/session/connection-details.js';

export function connectionStatus({ link, signal }) {
  const text = h('span', { class: 'connection-text', 'aria-live': 'polite' }), latency = h('span', { class: 'connection-latency' });
  const dot = h('span', { class: 'dot', 'aria-hidden': 'true' }), turning = h('span', { 'aria-hidden': 'true' }, spinner());
  const arrow = svg(ICONS.chevron);
  const button = h('button', { class: 'btn text compact connection-status', type: 'button', 'data-keyboard-focus': true,
    'aria-expanded': 'false', 'aria-controls': 'connection-details', onclick: press }, dot, turning, text, latency, arrow);
  const panel = h('div', { class: 'panels connection-panel' });
  let current, computer, details, unbind;

  function press() {
    if (current?.status.state === 'failed') current.retry();
    else if (panel.childElementCount) close(true);
    else if (current?.status.state === 'ready') open();
  }

  function open() {
    details = new ConnectionDetails(() => close(true), { useMethod: (id) => current.useMethod(id),
      reprobe: () => current.channel?.send({ t: Control.REPROBE }) });
    const methods = (received) => current.connection && details.updateMethods(current.connection.methodStatus(), current.connection.method.id, received);
    const off = [current.on('method', () => methods()), current.on('stats', ({ sample, received }) => {
      methods(received);
      details.update({ ...sample, current: { ...sample.current, rtt: current.status.rtt },
        reprobe: current.channel?.caps?.has(CAPS.REPROBE) && current.deskState === 'open' });
    })];
    unbind = () => { for (const stop of off) stop(); };
    methods();
    panel.append(details.el);
    // Under the workspace's bar, whatever its height: the title bar's style, or the portrait bar.
    const ground = panel.offsetParent, bars = ground ? [...ground.querySelectorAll(':scope > header')].map((bar) => bar.getBoundingClientRect()).filter(({ height }) => height) : [];
    panel.style.setProperty('--panels-above', bars.length ? `${Math.round(Math.max(...bars.map(({ bottom }) => bottom)) - ground.getBoundingClientRect().top)}px` : null);
    button.setAttribute('aria-expanded', 'true');
  }

  function close(focus) {
    if (!panel.childElementCount) return;
    unbind?.();
    panel.replaceChildren();
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus({ preventScroll: true });
  }

  document.addEventListener('pointerdown', (event) => { if (!panel.contains(event.target) && !button.contains(event.target)) close(); }, { capture: true, signal });
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close(true);
  });

  return { button, panel, close, get open() { return panel.childElementCount > 0; }, update(next) {
    const before = current;
    computer = next;
    current = next && link(next.id);
    if (before !== current) close();
    button.hidden = !current;
    if (!current) return;
    const { status } = current;
    const ready = status.state === 'ready';
    if (!ready) close();
    const round = ready ? latencyText(status) : '';
    setText(text, ready && status.route ? t(`route.${status.route}`) : computerState(status, computer));
    setText(latency, round);
    latency.hidden = !round;
    turning.hidden = !busy(status);
    dot.hidden = busy(status);
    setAttr(dot, 'class', `dot ${status.stale ? '' : ready ? 'ok' : ['failed', 'blocked', 'locked'].includes(status.state) ? 'warn' : ''}`);
    arrow.toggleAttribute('hidden', !ready);
    button.disabled = !ready && status.state !== 'failed';
  } };
}
