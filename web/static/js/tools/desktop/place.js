// One computer's desktop in one place: its picture, or what stands in for it (offline, no desktop, asked first,
// taken, ended). The desktop tool has one place and the layer may have another; a computer's desktop is
// live in one of them at a time.
//
// Public surface: desktopPlace({ source, slot, changed, linkProblem, layered, end }) → { show(computer), hide(),
// refresh(), drop(), destroy(), get computer, get remote, problem() }.
import { t } from '../../core/i18n.js';
import { state } from '../../frames/app/state.js';
import { frameBar } from '../../frames/app/frame.js';
import { noDesktop } from '../../pages/common.js';
import { offerMessage } from '../../models/offer-message.js';
import { toolNotice } from '../../frames/workspace/notice.js';
import { RemoteDesktop } from './remote.js';

const device = (id) => state.devices.find((d) => d.id === id);

// `dropFiles(computer, dropped)`: files dropped on its picture. `end()`: the bar's Disconnect, what its owner goes back to.
export function desktopPlace({ source, slot, changed, linkProblem, layered = false, end, dropFiles }) {
  let computer, remote, said, asked, visible = false;
  const notice = toolNotice(slot);

  function drop() {
    remote?.destroy();
    remote = undefined;
  }

  // Why there is no picture, in its place. The link says the rest: connecting and the like stand in the bar.
  function problem() {
    const d = device(computer);
    const trouble = linkProblem(computer);
    if (trouble || !d) return trouble;
    if (noDesktop(d)) return { title: t('thumb.noDesktop') };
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
