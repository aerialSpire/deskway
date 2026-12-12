import { $dialogs } from '../core/page-roots.js';
import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api, signedOut } from '../core/net.js';
import { grantAI } from '../core/ai-grants.js';
import { keyCode } from '../core/auth-messages.js';
import { state, render } from '../frames/app/state.js';
import { dialog, gotIt, closeDialogs, dialogOpen } from '../ui/page-dialogs.js';


function deviceOf(a) {
  try {
    const device = typeof a.device === 'string' ? JSON.parse(a.device) : a.device;
    return device?.role === 'ai' ? device : null;
  } catch {
    return null;
  }
}

const captured = new Map();
const submitting = new Set();
const normalize = (code) => code.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
export const isAIRequest = (a) => captured.has(a.id) || !!deviceOf(a);
const onItsPage = (a) => state.view === 'aiclient' && isAIRequest(a);

function checkRequest(request, latest) {
  const device = latest && deviceOf(latest);
  if (!device || device.key !== request.device.key || device.cred !== request.device.cred) {
    request.changed = true;
    request.showChanged();
  }
}

export function showNextApproval() {
  for (const [id, request] of captured) {
    const latest = state.me?.user === request.account && state.approvals.find((a) => a.id === id);
    if (latest) checkRequest(request, latest);
    else captured.delete(id);
  }
  // Full screen hides the dialog layer, so a request waits until the viewer leaves it.
  if (!state.me || document.fullscreenElement) return;
  const open = $dialogs.querySelector('[data-approval]');
  if (open) {
    const same = state.approvals.find((a) => a.id === open.dataset.approval);
    if (same && !onItsPage(same) && !(open.dataset.nokey && isAIRequest(same))) return;
    closeDialogs();
  }
  if (dialogOpen()) return;
  const a = state.approvals.find((x) => !submitting.has(x.id) && !onItsPage(x));
  if (!a) return;
  const request = capture(a);
  if (request) {
    dialog(t('approve.aiTitle', { name: request.device.name }), request.element, []).dataset.approval = a.id;
  } else {
    const d = dialog(t('approve.signingInTitle'), t('approve.signingInText', { label: a.label, ip: a.ip }), [
      { label: t('common.deny'), run: () => answerDevice(a, null, false) },
    ], { mustAnswer: true });
    d.dataset.approval = a.id;
    d.dataset.nokey = '1';
  }
}

function canApprove(id, request) {
  checkRequest(request, state.me?.user === request.account && state.approvals.find((a) => a.id === id));
  return !request.changed;
}

async function answerDevice(a, request, allow, previous) {
  if (submitting.has(a.id) || (allow && !canApprove(a.id, request))) return;
  submitting.add(a.id);
  let approval = previous;
  try {
    const grants = allow ? await grantAI(request.device, approval) : {};
    approval = grants.approval;
    if (allow && !canApprove(a.id, request)) return;
    const res = await api('POST', '/api/approvals', { id: a.id, allow, ...grants });
    if (!res.ok) throw new Error('approve');
    state.approvals = state.approvals.filter((x) => x.id !== a.id);
    if (allow) gotIt(t('approve.addedTitle'), t('approve.aiAddedText', { name: request.device.name }));
  } catch (e) {
    if (!signedOut(e) && state.me && (!allow || canApprove(a.id, request))) {
      dialog(t('approve.failedTitle'), t('approve.failedText'), [
        { label: t('common.close') },
        { label: t('common.retry'), primary: true, run: () => answerDevice(a, request, allow, approval) },
      ]);
    }
  } finally {
    submitting.delete(a.id);
    if (state.view === 'aiclient') render();
    showNextApproval();
  }
}

// The page and the dialog use the same controls and the same captured device.
function capture(a) {
  const previous = captured.get(a.id);
  if (previous && previous.account === state.me?.user) {
    checkRequest(previous, a);
    return previous;
  }
  const device = deviceOf(a);
  if (!device) return null;

  const request = { device: { ...device }, account: state.me.user, changed: false };
  let code;
  const input = h('input', { class: 'input', type: 'text', autocomplete: 'off', spellcheck: 'false', oninput: refresh });
  const field = h('label', { class: 'field-label' }, t('approve.aiCode'), input);
  const warning = h('p', { class: 'hint' }, t('approve.aiWarn'));
  const changed = h('p', { class: 'hint', role: 'status', hidden: true }, t('approve.aiChanged'));
  const deny = h('button', { class: 'btn compact', type: 'button', onclick: () => answerDevice(a, request, false) }, t('common.deny'));
  const approve = h('button', {
    class: 'btn primary compact', type: 'button', disabled: true,
    onclick: () => {
      if (matches()) answerDevice(a, request, true);
    },
  }, t('common.approve'));
  const matches = () => !request.changed && code === normalize(input.value);
  function refresh() { approve.disabled = !matches(); }

  request.showChanged = () => {
    field.remove();
    warning.remove();
    approve.remove();
    changed.hidden = false;
  };
  request.element = h('div', {},
    h('p', { class: 'hint' }, t('approve.aiFrom', { ip: a.ip })),
    field, warning, changed,
    h('div', { class: 'ai-request-bar' }, deny, approve));
  captured.set(a.id, request);
  keyCode(request.device.key).then((expected) => { code = normalize(expected); refresh(); });
  return request;
}

export function inlineApproval(a) {
  if (!a) return null;
  const request = capture(a);
  return h('div', { class: 'callout outlined ai-request', 'data-approval': a.id },
    h('div', {}, t('aiclient.request', { name: request.device.name })),
    request.element);
}
