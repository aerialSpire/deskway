import { h, loading } from '../dom.js';
import { t } from '../i18n.js';
import { hasDeviceKey, signWith } from '../auth.js';
import { endorseChallenge } from '../auth-messages.js';
import { state } from '../state.js';
import { mcpRequest, mcpDecision } from '../mcp-approval.js';
import { redrawSinglePage, translatedError } from './common.js';

const endpoint = '/api/mcp/approval';

function answer(request, approve) {
  return mcpDecision(request, approve, (body) => fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), (device, least) => signWith((ts) => endorseChallenge(device, ts), least));
}

export function mcpSignInNotice() {
  return mcpRequest(location) ? h('p', { class: 'hint' }, t('mcp.trusted')) : null;
}

let current;

export async function renderMcpApproval() {
  const request = mcpRequest(location);
  if (current?.request === request && current.page?.isConnected) return current.redraw();

  let drawBody = () => loading(t('common.loading'));
  const visible = () => current === view && state.view === 'mcp-approval';
  const redraw = () => {
    if (!visible()) return;
    view.page = redrawSinglePage('mcp-approval', 'mcp.title', redraw, () => h('div', { class: 'form' }, drawBody()));
  };
  const view = { request, redraw };
  current = view;
  redraw();
  try {
    const [res, key] = await Promise.all([fetch(endpoint + '?' + new URLSearchParams({ request })), hasDeviceKey()]);
    if (!res.ok) throw new Error('authorization request');
    const app = await res.json();
    if (!visible()) return;
    // Keep the controls across redraws so a pending decision and its error stay with the form.
    const { el: error, say, translate: translateError } = translatedError();
    const decide = (approve) => async () => {
      if (accept.disabled) return;
      accept.disabled = cancel.disabled = true;
      say('');
      try { location.assign(await answer(request, approve)); }
      catch (e) {
        const message = {
          restart_required: 'mcp.expired', grant_limit: 'mcp.grantLimit', family_limit: 'mcp.familyLimit',
        }[e.message];
        say(message || 'mcp.failed');
        accept.disabled = cancel.disabled = !!message;
      }
    };
    const canApprove = app.canApprove && key;
    const accept = h('button', { class: 'btn primary block', type: 'button', disabled: !canApprove, onclick: decide(true) });
    const cancel = h('button', { class: 'btn text', type: 'button', disabled: !canApprove, onclick: decide(false) });
    drawBody = () => {
      accept.textContent = t('common.approve');
      cancel.textContent = t('common.cancel');
      translateError();
      return [h('p', { class: 'hint' }, t('mcp.supplied')),
        h('dl', {},
          h('dt', {}, t('mcp.name')), h('dd', {}, h('bdi', {}, app.name)),
          h('dt', {}, t('mcp.redirect')), h('dd', {}, h('bdi', {}, app.redirectHost)),
          app.clientHost ? h('dt', {}, t('mcp.clientHost')) : null,
          app.clientHost ? h('dd', {}, h('bdi', {}, app.clientHost)) : null),
        h('p', {}, t('mcp.access')),
        app.loopback ? h('p', { class: 'hint' }, t('mcp.loopback')) : null,
        canApprove ? null : h('p', { class: 'hint' }, t('mcp.trusted')),
        error, accept, cancel];
    };
  } catch {
    drawBody = () => h('p', { class: 'hint' }, t('mcp.expired'));
  }
  redraw();
}
