// One computer's desktop in one place: its picture, or what stands in for it (offline, no desktop, asked first, open in
// another window, taken, ended). The desktop tool has one place and the layer may have another; a computer's desktop is
// live in one of them at a time.
//
// Public surface: desktopPlace({ source, root, slot, changed, linkProblem, layered, shot, end }) → { show(computer), hide(),
// refresh(), drop(), destroy(), get computer, get remote, problem(), blocked(computer) }.
import { toast } from '../../ui/toast.js';
import { t } from '../../core/i18n.js';
import { state } from '../../frames/app/state.js';
import { noDesktop } from '../../pages/common.js';
import { offerMessage } from '../../models/offer-message.js';
import { toolNotice } from '../../frames/workspace/notice.js';
import { RemoteDesktop } from './remote.js';
import { canOpenWindows, closeComputerWindow, onWindows, openComputerWindow, windowOpen } from '../../frames/app/windows.js';

const device = (id) => state.devices.find((d) => d.id === id);
// The computer's desktop is in a window of its own: this place stands in for it.
const elsewhere = (id) => canOpenWindows() && windowOpen(id);

// `shot(computer)` → { label, run } or nothing: the bar's screenshot for the terminal in sight there.
// `dropFiles(computer, dropped)`: files dropped on its picture. `end()`: the bar's Disconnect, what its owner goes back to.
export function desktopPlace({ source, root, slot, changed, linkProblem, layered = false, shot, end, dropFiles }) {
  let computer, remote, said, asked, blocked, visible = false;
  const unwatch = onWindows(() => { if (visible) refresh(); changed(); });

  function drop() {
    remote?.destroy();
    remote = undefined;
  }

  // The bar's button: the desktop moves to its window, and gives the desk up here at once.
  function moveOut() {
    const d = device(computer);
    if (!d || !openComputerWindow(d, { refused: () => remote?.note(t('windows.blocked'), 5000) })) return;
    toast(t('tb.saidOwnWindow'));
    drop();
    refresh();
    changed();
  }

  // Why there is no picture, in its place. The link says the rest: connecting and the like stand in the bar.
  function problem() {
    const d = device(computer);
    const trouble = linkProblem(computer);
    if (trouble || !d) return trouble;
    if (noDesktop(d)) return { title: t('thumb.noDesktop') };
    if (elsewhere(computer)) return { title: t('windows.elsewhere'), actions: [
      { label: t('windows.goTo'), primary: true, run: () => openComputerWindow(d, { refused: () => toast(t('windows.blocked')) }) },
      { label: t('windows.moveBack'), run: () => closeComputerWindow(computer) }] };
    // Its own picture in itself: asked once.
    if (d.here && !remote && asked !== computer) return { title: t('here.confirmTitle'), text: t('here.confirmText'), actions: [{ label: t('here.confirmGo'), primary: true, run: () => { asked = computer; refresh(); } }] };
    if (!said) return null;
    const again = (force) => () => { said = undefined; void remote?.open({ force }); refresh(); };
    switch (said.kind) {
      case 'taken': return { title: t('session.takenTitle', { name: said.name }), actions: [{ label: t('session.takeBack'), primary: true, run: again(true) }] };
      case 'ended': return { title: t('session.endedTitle'), text: t('session.endedText'), actions: [{ label: t('session.reconnect'), primary: true, run: again() }] };
      case 'typing': return { title: t('terminal.in_use', { device: said.name ?? d.name }), text: t('terminal.typing'),
        actions: [{ label: t('terminal.use_here'), primary: true, run: again(true) }] };
      default: {
        const { title, text } = offerMessage({ reason: said.reason }, { view: 'desktop', t }) ?? { title: t('session.cantConnect') };
        return { title: title ?? text, text: title ? text : null, actions: [{ label: t('common.retry'), run: again() }] };
      }
    }
  }

  function refresh() {
    if (!visible || !computer) return;
    const link = source.link(computer);
    if (remote && (remote.link !== link || elsewhere(computer))) drop();
    const trouble = problem();
    if (!trouble && link && !remote) {
      remote = new RemoteDesktop({ link, root, area: slot, use: (id) => source.use(id), changed, layered,
        moveOut: canOpenWindows() && !layered ? moveOut : undefined,
        shot: shot && (() => shot(computer)), end,
        dropFiles: dropFiles && ((files) => dropFiles(computer, files)),
        notice: (next) => { said = next ?? undefined; refresh(); changed(); } });
      remote.show();
      changed();
      // Each computer in its own window, and the browser would not open it: it stays here, and says why.
      if (blocked === computer) remote.note(t('windows.blocked'), 5000);
    }
    blocked = undefined;
    if (remote) remote.el.hidden = !!trouble;
    slot.querySelector('.empty[data-over]')?.remove();
    if (trouble) slot.append(toolNotice(trouble));
  }

  return {
    get computer() { return computer; },
    get remote() { return remote; },
    problem,
    refresh,
    drop,
    show(next) {
      visible = true;
      if (next !== computer) {
        drop();
        said = undefined;
        computer = next;
      }
      refresh();
      remote?.show();
    },
    hide() {
      visible = false;
      remote?.hide();
    },
    // The browser refused the computer's own window: the desktop opens here and says so.
    blocked(id) { blocked = id; },
    destroy() {
      unwatch();
      drop();
      slot.querySelector('.empty[data-over]')?.remove();
    },
  };
}
