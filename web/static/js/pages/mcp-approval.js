import { h, copyText } from '../core/dom.js';

import { t } from '../core/i18n.js';
import { currentRoots } from '../core/controller-login.js';
import { grantAI } from '../core/ai-grants.js';
import { state } from '../frames/app/state.js';
import { mcpRequest, mcpDecision, mcpErrorKey } from '../core/mcp-approval.js';
import { redrawSinglePage, translatedError } from './common.js';
import { busy, waitingCard } from '../ui/waiting.js';

const endpoint = '/api/mcp/approval';
const recovery = () => h('p', { class: 'hint' }, t('mcp.progressLocation'));
const canRetry = (code) => ['busy', 'server_error', 'network_error'].includes(code);

function answer(request, approve) {
  return mcpDecision(request, approve, (body) => fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), grantAI);
}

async function getApproval(request, bind) {
  const query = new URLSearchParams({ request });
  // A browser without its key can read the page and pass the link to a signed-in browser.
  if (!bind) query.set('bind', '0');
  const res = await fetch(endpoint + '?' + query)
    .catch(() => { throw new Error('network_error'); });
  const app = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(app.error || 'server_error');
  return app;
}

function copyPageLink() {
  const error = h('div', { class: 'error', role: 'alert' });
  const button = h('button', { class: 'btn compact copy-page-link', type: 'button' }, t('mcp.copyPageLink'));
  button.addEventListener('click', async () => {
    const ok = await copyText(location.href);
    button.textContent = t(ok ? 'aiclient.copied' : 'mcp.copyPageLink');
    error.textContent = ok ? '' : t('mcp.copyPageLinkFailed');
  });
  return [button, error];
}

const signInText = (name) => t('mcp.signIn', { name: name || t('mcp.anApp') });

export function mcpSignInNotice() {
  const request = mcpRequest(location);
  if (!request) return null;
  const text = h('p', { class: 'hint' }, signInText());
  const notice = h('div', {}, text, ...copyPageLink());
  getApproval(request).then((app) => {
    text.textContent = signInText(app.name);
  }).catch((err) => {
    if (err.message === 'request_expired' || err.message === 'other_browser') notice.replaceChildren(...problem(err.message));
  });
  return notice;
}

function problem(code) {
  return [h('p', { class: 'hint', role: 'alert' }, t(mcpErrorKey(code))),
    code === 'request_expired' || code === 'restart_required' ? recovery() : null].filter(Boolean);
}

let current;

export async function renderMcpApproval() {
  if (current?.page?.isConnected) return current.redraw();

  let drawBody = () => waitingCard();
  const visible = () => current === view && state.view === 'mcp-approval';
  const redraw = () => {
    if (!visible()) return;
    view.page = redrawSinglePage('mcp-approval', 'mcp.title', redraw, () => h('div', { class: 'form consent' }, drawBody()), { sticky: true });
  };
  const view = { redraw };
  current = view;
  redraw();
  try {
    const key = !!await currentRoots();
    const app = await getApproval(mcpRequest(location), key);
    if (!visible()) return;
    const { el: error, say, translate: translateError } = translatedError();
    let problemCode;
    const decide = (approve) => async () => {
      if (accept.disabled || cancel.disabled) return;
      // The button pressed is busy (ui/waiting.js); the other waits with it.
      const other = approve ? cancel : accept;
      other.disabled = true;
      say('');
      let redirect;
      try { redirect = await busy(approve ? accept : cancel, () => answer(mcpRequest(location), approve)); }
      catch (e) {
        other.disabled = false;
        if (!visible()) return;
        problemCode = e.message;
        if (problemCode !== 'nokey' && mcpErrorKey(problemCode) === 'mcp.serverError') problemCode = 'server_error';
        if (canRetry(problemCode)) say(mcpErrorKey(problemCode));
        else redraw();
        return;
      }
      accept.disabled = cancel.disabled = true;
      if (!visible()) return;
      if (approve) {
        drawBody = () => [h('p', { role: 'status' }, t('mcp.approved', { name: app.name, host: app.callback })),
          h('p', { class: 'hint' }, t('mcp.approvedHelp', { name: app.name }))];
        redraw();
      }
      location.assign(redirect);
    };

    const accept = h('button', { class: 'btn primary block', type: 'button', onclick: decide(true) });
    const cancel = h('button', { class: 'btn text', type: 'button', onclick: decide(false) });
    drawBody = () => {
      accept.textContent = t('common.approve');
      cancel.textContent = t('common.cancel');
      translateError();
      const blocked = !app.signedIn ? signInText(app.name)
        : !app.canApprove || problemCode === 'untrusted_browser' ? t('mcp.untrusted')
        : !key || problemCode === 'nokey' ? t('mcp.noDeviceKey') : null;
      return [h('p', { class: 'hint' }, t('mcp.supplied')),
        h('dl', {},
          h('dt', {}, t('mcp.name')), h('dd', {}, h('bdi', {}, app.name)),
          h('dt', {}, t('mcp.redirect')), h('dd', {}, h('bdi', {}, app.callback)),
          app.clientHost ? h('dt', {}, t('mcp.clientHost')) : null,
          app.clientHost ? h('dd', {}, h('bdi', {}, app.clientHost)) : null),
        h('p', {}, t('mcp.access')),
        app.loopback ? h('p', { class: 'hint' }, t('mcp.loopback', { name: app.name, host: app.callback })) : null,
        ...(blocked ? [h('p', { class: 'hint' }, blocked), ...copyPageLink()]
          : problemCode && !canRetry(problemCode) ? problem(problemCode) : [error, accept, cancel])];
    };
  } catch (e) {
    drawBody = () => problem(e.message);
  }
  redraw();
}
