// A computer's live connection: one panel for every signal pressed while the computer has a WebRTC connection
// (ui/computer-status.js latency), on a page or in the workspace alike. It opens beside the signal pressed, says how
// the computer is reached, its methods and its readings, and closes on a press elsewhere, Esc, its close button, or
// when the connection ends.
import { h } from '../../core/dom.js';
import { CAPS, Control } from '../../core/proto.js';
import { liveLink } from '../../ui/computer-status.js';
import { onEscape } from '../../ui/menu.js';
import { placeTip, watchAnchor } from '../../ui/tip.js';
import { pageComputers } from '../../session/computers.js';
import { ConnectionDetails } from '../../tools/desktop/connection-details.js';

let shown;

function close(focus) {
  if (!shown) return;
  const { panel, anchor, stop } = shown;
  shown = undefined;
  stop();
  if (panel.matches(':popover-open')) panel.hidePopover();
  panel.remove();
  anchor.setAttribute?.('aria-expanded', 'false');
  if (focus && anchor.isConnected) anchor.focus({ preventScroll: true });
}

export function showConnection(computer, anchor) {
  const again = shown?.anchor === anchor;
  close();
  if (again) return;
  const link = pageComputers?.link(computer);
  if (!link || !liveLink(link.status)) return;
  const details = new ConnectionDetails(() => close(true), { useMethod: (id) => link.useMethod(id),
    reprobe: () => link.channel?.send({ t: Control.REPROBE }) });
  const panel = h('div', { class: 'connection-panel', popover: 'manual', role: 'dialog', 'aria-labelledby': 'connection-details-title' }, details.el);
  // Under the signal; a signal in a bar opens it under the whole bar, which it never covers.
  const bar = anchor.closest('.app-bar, .workspace-portrait-bar, .terminal-portrait-title, .layer-bar, .page-bar');
  const under = { getBoundingClientRect: () => {
    const at = anchor.getBoundingClientRect(), edge = bar?.getBoundingClientRect();
    return edge ? { left: at.left, right: at.right, width: at.width, top: edge.top, bottom: edge.bottom } : at;
  } };
  // Inside the window below the app bar: it never covers the bar, whatever room the signal leaves.
  const area = () => {
    const view = window.visualViewport, top = document.getElementById('app-bar-root')?.getBoundingClientRect().bottom ?? 0;
    return { offsetLeft: view?.offsetLeft ?? 0, offsetTop: Math.max(top, view?.offsetTop ?? 0), width: view?.width ?? innerWidth,
      height: (view?.height ?? innerHeight) - Math.max(0, top - (view?.offsetTop ?? 0)) };
  };
  const place = () => placeTip(under, panel, area(), 'below');
  const methods = (received) => link.connection && details.updateMethods(link.connection.methodStatus(), link.connection.method.id, received);
  const outside = (event) => { if (!panel.contains(event.target) && !anchor.contains(event.target)) close(); };
  const choice = anchor.closest('.menu-choice')?.querySelector('.menu-item');
  const trigger = anchor.closest('.dropdown')?.querySelector(':scope > button');
  const lost = () => {
    const active = document.activeElement;
    const restore = active === document.body || anchor.contains(active) || panel.contains(active);
    close();
    if (restore) (choice?.getClientRects().length ? choice : trigger)?.focus({ preventScroll: true });
  };
  const off = [
    watchAnchor(anchor, lost),
    onEscape(panel, () => close(true)),
    link.on('method', () => methods()),
    link.on('stats', ({ sample, received }) => {
      methods(received);
      details.update({ ...sample, current: { ...sample.current, rtt: link.status.rtt },
        reprobe: link.channel?.caps?.has(CAPS.REPROBE) && link.deskState === 'open' });
    }),
    pageComputers.onChange(() => { if (!liveLink(link.status)) lost(); }),
  ];
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('resize', place);
  const resize = new ResizeObserver(place);
  resize.observe(panel);
  shown = { panel, anchor, stop: () => {
    for (const stop of off) stop();
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('resize', place);
    resize.disconnect();
  } };
  document.body.append(panel);
  panel.showPopover();
  methods();
  place();
  anchor.setAttribute?.('aria-expanded', 'true');
}

// Closes the panel, or only the one opened from `anchor` when one is named (a bar's button showing another computer).
export const closeConnection = (anchor) => { if (!anchor || shown?.anchor === anchor) close(); };
