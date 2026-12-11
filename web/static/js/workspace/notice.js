// What a tool says in place of its content: a line, a sentence more, and at most two things to do about it.
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { noteButton } from '../ui/progress.js';
import { needsComputerUpdate } from '../views/common.js';
import { computerState } from '../views/computer-status.js';

export function toolNotice({ title, text, actions = [] }) {
  return h('div', { class: 'tool-notice', role: 'status' }, h('p', { class: 'tool-notice-title' }, title), text && h('p', {}, text),
    actions.length ? h('div', { class: 'tool-notice-actions' }, actions.map(({ label, run, primary }) =>
      noteButton({ class: primary ? 'primary' : '', onclick: run }, label))) : null);
}

// Why a computer's tool has nothing to show, or null while its link is up or on the way.
export function linkProblem(computer, device, retry) {
  if (!computer || !device) return null;
  const { status } = computer;
  if (!device.online) return { title: t('session.offlineTitle'), text: computerState(status, computer) };
  if (needsComputerUpdate(device)) return { title: t('update.required'), text: t('update.computer', { name: device.name }) };
  if (status.state === 'blocked') return { title: computerState(status, computer) };
  if (status.state === 'failed') return { title: t('session.notConnected'), text: t('session.notConnectedText'),
    actions: [{ label: t('session.reconnect'), primary: true, run: retry }] };
  return null;
}
