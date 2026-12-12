// What a tool says in place of a computer it cannot show: its state card (emptyState), over the tool's place.
import { t, agoText } from '../../core/i18n.js';
import { emptyState } from '../../ui/controls.js';
import { needsComputerUpdate } from '../../pages/common.js';
import { computerState } from '../../ui/computer-status.js';

export const toolNotice = ({ title, text, actions }) => emptyState(text, { title, actions, over: true });

// Why a computer's tool has nothing to show, or null while its link is up or on the way.
export function linkProblem(computer, device, retry) {
  if (!computer || !device) return null;
  const { status } = computer;
  // Said once: offline, and since when where it is known.
  if (!device.online) return { title: t('session.offlineTitle'), text: agoText(computer.last_seen) };
  if (needsComputerUpdate(device)) return { title: t('update.required'), text: t('update.computer', { name: device.name }) };
  if (status.state === 'blocked') return { title: computerState(status, computer) };
  if (status.state === 'failed') return { title: t('session.notConnected'), text: t('session.notConnectedText'),
    actions: [{ label: t('session.reconnect'), primary: true, run: retry }] };
  return null;
}
