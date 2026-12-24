// The menu of the AI clients using a device now, one group each: paused and resumed, or ended. Its button is the label
// that names them: in the desktop's bar and on the device's page.
//
// Public surface: aiSessionsMenu(key, button, { device, sessions() }) → the dropdown. `device` is its id; the sessions are read when it opens.
import { svg } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { socket } from '../core/net.js';
import { Signal } from '../core/proto.js';
import { ICONS } from './controls.js';
import { dropdown } from './menu.js';
import { toast } from './toast.js';

export function aiSessionsMenu(key, button, { device, sessions }) {
  const send = (session, action) => () => {
    if (socket.isOpen()) socket.sendNow({ type: Signal.AI_CONTROL, device, session, action });
    else toast(t('err.noServer'));
  };
  return dropdown(key, button, (_item, heading) => sessions().filter(({ id }) => id).map(({ id, name, paused }) => heading(name, (item) => [
    item(t(paused ? 'ai.session.resume' : 'ai.session.pause'), send(id, paused ? 'resume' : 'pause'), { key: `${id}:pause`, leading: svg(ICONS[paused ? 'resume' : 'pause']) }),
    item(t('ai.session.end'), send(id, 'end'), { key: `${id}:end`, leading: svg(ICONS.close), danger: true }),
  ])), { keyboard: true, align: 'start', className: 'menu-scroll' });
}
