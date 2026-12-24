// A device's own menu under its ⋯ (on its card in the list, beside its name on its page): rename it and how it is
// connected. Taking a computer off the account, or turning a phone or tablet off, a step not to take by chance, is only
// on its own page (reached from My devices), also when it is offline for good. Holding its card opens the same menu.
import { svg } from '../core/dom.js';
import { iconButton, ICONS } from '../ui/controls.js';
import { t } from '../core/i18n.js';
import { api, signedOut } from '../core/net.js';
import { AiSignInRequired, turnOff } from '../core/ai-grants.js';
import { state, setView, render } from '../frames/app/state.js';
import { dialog, gotIt, nameDialog } from '../ui/page-dialogs.js';
import { dropdown, menuSeparator } from '../ui/menu.js';
import { headingAction } from '../ui/page-bar.js';
import { pageComputers } from '../session/computers.js';
import { supportsLink } from '../session/workspace-link.js';
import { isProxied } from '../models/device-kind.js';

// Returns the ⋯ to place and `open`. `removable`: the computer's own page, where the ⋯ is its title area's action.
export function computerMenu(d, { removable = false } = {}) {
  const label = t('computer.menu', { name: d.name });
  const button = removable ? headingAction(ICONS.more, label) : iconButton(ICONS.more, { 'aria-label': label });
  return dropdown(`computer:${d.id}`, button, (item) => [...computerItems(d, item),
    removable && menuSeparator(), removable && item(t(isProxied(d) ? 'device.turnOff' : 'computer.removeFromAccount'), () => confirmRemove(d),
      { danger: true, leading: svg(ICONS.remove) })]);
}

// What every menu of a computer offers, on its card and in the workspace's sidebar.
export function computerItems(d, item) {
  return [
    item(t('common.rename'), () => renameComputer(d), { leading: svg(ICONS.rename) }),
    // Kept connected or connected when used: one switch, its check saying which.
    pageComputers && supportsLink(d) && item(t('workspace.keepConnected'), () => pageComputers.setKept(d.id, !pageComputers.link(d.id)?.kept),
      { leading: svg(ICONS.link), pressed: !!pageComputers.link(d.id)?.kept }),
  ];
}

function renameComputer(d) {
  nameDialog(t('computer.renameTitle'), t('computer.nameLabel'), d.name, async (name) => {
    const res = await api('PATCH', `/api/devices/${encodeURIComponent(d.id)}`, { name });
    if (res.ok) render();
    return res.ok;
  });
}

// A device running Deskway leaves the account; a proxied one is turned off (its switch, link and record go).
function confirmRemove(d) {
  const proxied = isProxied(d);
  dialog(t(proxied ? 'device.turnOffTitle' : 'computer.removeTitle', { name: d.name }), t(proxied ? 'device.turnOffText' : 'computer.removeText'), [
    { label: t('common.cancel') },
    { label: t(proxied ? 'device.turnOff' : 'common.remove'), primary: true, run: async () => {
      try {
        if (proxied) await turnOff(d);
        else if (!(await api('DELETE', `/api/devices/${encodeURIComponent(d.id)}`)).ok) throw new Error('refused');
      } catch (e) {
        if (!signedOut(e)) gotIt(t('devices.notRemoved'), t(e instanceof AiSignInRequired ? 'session.signInAgain' : 'err.checkNetwork'));
        return;
      }
      if (state.view === 'devices') render();
      else setView('list');
    } },
  ]);
}
