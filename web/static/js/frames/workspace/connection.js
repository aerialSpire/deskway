// How the shown computer is reached: one button in the bar, the same in every tool, and the details under it. The button
// is the link's mark alone (ui/computer-status.js), one size in every state, so the bar around it never moves; its
// words are its name and tip.
import { h } from '../../core/dom.js';
import { CAPS, Control } from '../../core/proto.js';
import { setAttr } from '../../ui/dom-update.js';
import { linkMark } from '../../ui/computer-status.js';
import { ConnectionDetails } from '../../tools/desktop/connection-details.js';
import { belowBars } from './below-bars.js';

export function connectionStatus({ link, signal }) {
  const mark = linkMark();
  const button = h('button', { class: 'btn icon compact connection-status', type: 'button', 'data-keyboard-focus': true,
    'aria-expanded': 'false', 'aria-controls': 'connection-details', onclick: press }, mark.el);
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
    if (panel.offsetParent) panel.style.setProperty('--panels-above', `${belowBars(panel.offsetParent)}px`);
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
    const text = mark.update(status, computer);
    setAttr(button, 'aria-label', text);
    setAttr(button, 'data-tip', text);
    button.disabled = !ready && status.state !== 'failed';
  } };
}
