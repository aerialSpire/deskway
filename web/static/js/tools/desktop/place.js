// One computer's desktop in one place: its picture, or what stands in for it (offline, no desktop, asked first,
// taken, ended). The desktop tool has one place and the layer may have another; a computer's desktop is
// live in one of them at a time.
//
// Public surface: desktopPlace({ source, slot, changed, linkProblem, layered, end, instead }) → { show(computer), hide(),
// refresh(), drop(), destroy(), get computer, get remote, problem() }.
import { t } from '../../core/i18n.js';
import { state } from '../../frames/app/state.js';
import { frameBar } from '../../frames/app/frame.js';
import { noDesktop } from '../../pages/common.js';
import { offerMessage } from '../../models/offer-message.js';
import { toolNotice } from '../../frames/workspace/notice.js';
import { toast } from '../../ui/toast.js';
import { linkedTo, standIn } from '../../models/device-link.js';
import { RemoteDesktop } from './remote.js';

const device = (id) => state.devices.find((d) => d.id === id);

// `instead(computer)`: goes to the other entry of the same device while this one is offline; without it nothing stands in.
// `dropFiles(computer, dropped)`: files dropped on its picture. `end()`: the bar's Disconnect, what its owner goes back to.
export function desktopPlace({ source, slot, changed, linkProblem, layered = false, end, instead, dropFiles }) {
  let computer, remote, said, asked, visible = false, leaving = false;
  const notice = toolNotice(slot);

  function drop() {
    remote?.destroy();
    remote = undefined;
  }

  // Why there is no picture, in its place. The link says the rest: connecting and the like stand in the bar.
  function problem() {
    const d = device(computer);
    const trouble = linkProblem(computer);
    const other = instead && standIn(d, state.devices)?.device;
    if (trouble && other) return { ...trouble, actions: [{ label: t('device.useOther', { name: other.name }), primary: true, run: () => instead(other.id) }] };
    if (trouble || !d) return trouble;
    if (noDesktop(d)) return { title: t('thumb.noDesktop') };
    // Its own picture in itself: asked once.
    if (d.here && !remote && asked !== computer) return { title: t('here.confirmTitle'), text: t('here.confirmText'), actions: [{ label: t('here.confirmGo'), primary: true, run: () => { asked = computer; refresh(); } }] };
    if (!said) return null;
    const again = (force) => () => { said = undefined; void remote?.open({ force }); refresh(); };
    switch (said.kind) {
      case 'taken': return { title: t('session.takenTitle', { name: said.name }), actions: [{ label: t('session.takeBack'), primary: true, run: again(true) }] };
      case 'ended': return { title: t('session.endedTitle'), text: t('session.endedText'), actions: [{ label: t('session.reconnect'), primary: true, run: again() }] };
      // Without a holder here it is used through the device's other entry.
      case 'typing': return { title: t('terminal.in_use', { device: said.name ?? linkedTo(d, state.devices)?.name ?? d.name }), text: t('terminal.typing'),
        actions: [{ label: t('terminal.use_here'), primary: true, run: again(true) }] };
      default: {
        const { title, text } = offerMessage({ reason: said.reason }, { view: 'desktop', t }) ?? { title: t('session.cantConnect') };
        return { title: title ?? text, text: title ? text : null, actions: [{ label: t('common.retry'), run: again() }] };
      }
    }
  }

  // A new session with the other entry, by its own switch; nothing goes back by itself.
  function goInstead() {
    leaving = false;
    const d = device(computer), other = visible && standIn(d, state.devices);
    if (!other?.auto) return;
    toast(t('device.switched', { from: d.name, to: other.device.name }), 5000);
    instead(other.device.id);
  }

  function refresh() {
    if (!visible || !computer) return;
    if (instead && !leaving && standIn(device(computer), state.devices)?.auto) {
      // Once the page has drawn what this change of the list brought.
      leaving = true;
      queueMicrotask(goInstead);
    }
    const link = source.link(computer);
    if (remote && remote.link !== link) drop();
    const trouble = problem();
    if (!trouble && link && !remote) {
      remote = new RemoteDesktop({ link, area: slot, use: (id) => source.use(id), layered, transferCenter: frameBar().transfers,
        end,
        dropFiles: dropFiles && ((files) => dropFiles(computer, files)),
        notice: (next) => { said = next ?? undefined; refresh(); changed?.(); } });
      remote.show();
      changed?.();
    }
    if (remote) remote.el.hidden = !!trouble;
    notice(trouble, computer);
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
    destroy() {
      drop();
      notice();
    },
  };
}
