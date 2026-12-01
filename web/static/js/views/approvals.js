import { $dialogs, h } from '../dom.js';
import { t } from '../i18n.js';
import { api, signedOut } from '../net.js';
import { grantAI } from '../ai-grants.js';
import { keyCode } from '../auth-messages.js';
import { state } from '../state.js';
import { dialog, gotIt, closeDialogs, dialogOpen } from '../dialogs.js';
import { codeBox } from './common.js';

// The waiting device's key, once it has given one; null before.
export function deviceOf(a) {
  try {
    const device = typeof a.device === 'string' ? JSON.parse(a.device) : a.device;
    return device?.role === 'ai' ? device : null;
  } catch {
    return null;
  }
}

// Shown on its own page instead of in a dialog.
const submitting = new Set();
const onItsPage = (a) => state.view === 'aiclient' && deviceOf(a)?.role === 'ai';

export function showNextApproval() {
  // Full screen hides the dialog layer, so a request waits until the viewer leaves it.
  if (!state.me || document.fullscreenElement) return;
  const open = $dialogs.querySelector('[data-approval]');
  if (open) {
    const same = state.approvals.find((a) => a.id === open.dataset.approval);
    // The AI client's key was pending, which has now arrived: show its code.
    if (same && !onItsPage(same) && !(open.dataset.nokey && same.device)) return;
    closeDialogs(); // answered on another device, ready to show its code, or now on its page
  }
  if (dialogOpen()) return;
  const a = state.approvals.find((x) => !submitting.has(x.id) && !onItsPage(x));
  if (!a) return;
  showDeviceRequest(a, () => answerDevice(a, null, false));
}

export async function answerDevice(a, dev, allow, previous) {
  if (submitting.has(a.id)) return;
  submitting.add(a.id);
  let approval = previous;
  try {
    const grants = allow && dev ? await grantAI(dev, approval) : {};
    approval = grants.approval;
    const res = await api('POST', '/api/approvals', { id: a.id, allow, ...grants });
    if (!res.ok) throw new Error('approve');
    state.approvals = state.approvals.filter((x) => x.id !== a.id);
    if (allow) gotIt(t('approve.addedTitle'), t('approve.aiAddedText', { name: dev.name }));
  } catch (e) {
    if (!signedOut(e) && state.me) {
      dialog(t('approve.failedTitle'), t('approve.failedText'), [
        { label: t('common.close') },
        { label: t('common.retry'), primary: true, run: () => answerDevice(a, dev, allow, approval) },
      ]);
    }
  } finally {
    submitting.delete(a.id);
    showNextApproval();
  }
}

async function showDeviceRequest(a, deny) {
  const dev = deviceOf(a);
  if (!dev) {
    const d = dialog(t('approve.signingInTitle'), t('approve.signingInText', { label: a.label, ip: a.ip }), [
      { label: t('common.deny'), run: deny },
    ]);
    d.dataset.approval = a.id;
    d.dataset.nokey = '1';
    return;
  }
  const code = await keyCode(dev.key, dev.role);
  if (!state.approvals.some((x) => x.id === a.id) || dialogOpen()) return;
  dialog(t('approve.aiTitle', { name: dev.name }), h('div', {},
    h('p', {}, t('approve.aiFrom', { ip: a.ip })),
    codeBox(code),
    h('p', {}, t('approve.aiWarn'))), [
    { label: t('common.deny'), run: deny },
    { label: t('common.approve'), primary: true, run: () => answerDevice(a, dev, true) },
  ]).dataset.approval = a.id;
}
