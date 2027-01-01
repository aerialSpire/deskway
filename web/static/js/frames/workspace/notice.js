// What a tool says in place of a computer it cannot show: its state card (emptyState), over the tool's place.
import { t, agoText } from '../../core/i18n.js';
import { emptyState } from '../../ui/controls.js';
import { needsComputerUpdate } from '../../pages/common.js';
import { computerState } from '../../ui/computer-status.js';
import { isComputer } from '../../models/device-kind.js';
import { failedMessage, offerMessage } from '../../models/offer-message.js';
import { ACCESS_OFF, accessOff } from '../../models/device-access.js';
import { allowBrowsers } from '../../pages/ai-control.js';

// A link or window report can arrive between down and up. Keep the buttons for
// the same notice and let them act on the latest report.
export function toolNotice(slot) {
  let card, key, current;
  return (problem, computer) => {
    current = problem;
    const next = problem && JSON.stringify([computer, problem]);
    if (next === key) return;
    key = next;
    card?.remove();
    card = undefined;
    if (!problem) return;
    const { text, title, actions } = problem;
    card = emptyState(text, { title, over: true, actions: actions?.map((action, i) =>
      ({ ...action, run: () => current.actions[i].run() })) });
    slot.append(card);
  };
}

// Why a computer's tool has nothing to show, or null while its link is up or on the way.
export function linkProblem(computer, device, retry) {
  if (!computer || !device) return null;
  const { status } = computer;
  // Said once: offline, and since when where it is known.
  if (!device.online) return { title: t(isComputer(device) ? 'session.offlineTitle' : 'session.deviceOffline'), text: agoText(computer.last_seen) };
  if (needsComputerUpdate(device)) return { title: t('update.required'), text: t('update.computer', { name: device.name }) };
  if (status.state === 'blocked' && ACCESS_OFF[status.reason]) {
    const off = accessOff(device);
    // Refused although the list says it is open (the host has not taken that in yet): worth another try.
    const action = !off ? { label: t('common.retry'), run: retry }
      : off === 'browser_off' ? { label: t('devices.allow'), run: () => allowBrowsers(device) } : null;
    return { ...offerMessage({ reason: status.reason }, { view: 'desktop', t }), actions: action ? [{ ...action, primary: true }] : [] };
  }
  if (status.state === 'blocked') return { title: computerState(status, computer) };
  if (status.state === 'failed') {
    const { title, text } = failedMessage(status, { view: 'desktop', t });
    return { title, text, actions: [{ label: t('session.reconnect'), primary: true, run: retry }] };
  }
  return null;
}
