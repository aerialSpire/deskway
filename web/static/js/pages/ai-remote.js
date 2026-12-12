import { h, copyText } from '../core/dom.js';
import { copyableCode } from '../ui/controls.js';
import { t, dateText, timeText } from '../core/i18n.js';
import { api, signedOut } from '../core/net.js';
import { mcpErrorKey, remoteDiagnostics, remotePending, remoteStageKey } from '../core/mcp-approval.js';
import { state } from '../frames/app/state.js';
import { waitingCard } from '../ui/waiting.js';

export function openAiRemote(me, onRecent) {
  const address = me.remote_mcp;
  let progress;
  let target;
  let active = false;
  let discovering = false;
  let attempted = false;
  let pending = false;
  let failed = false;
  let timer;
  let notesOpen = false;
  let addressCopied;
  let showAddressFeedback;
  let closed = false;
  let listening = false;

  function close() {
    closed = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('focus', wake);
  }

  function wake() {
    clearTimeout(timer);
    if ((active || discovering) && !document.hidden) refresh();
  }

  function watch(show, discover) {
    if (!address) return;
    if (!listening) {
      listening = true;
      document.addEventListener('visibilitychange', wake);
      window.addEventListener('focus', wake);
    }
    const opened = show && !active;
    active = show;
    discovering = discover;
    if (!show) {
      target = null;
      clearTimeout(timer);
    }
    if (opened || (discover && !attempted)) refresh();
  }

  async function refresh() {
    if (pending || closed || state.view !== 'aiclient') return;
    attempted = pending = true;
    try {
      const res = await api('GET', '/api/ai/remote');
      if (!res.ok) throw new Error('remote progress');
      const result = (await res.json()).progress;
      if (closed || state.view !== 'aiclient') return;
      if (failed || JSON.stringify(progress) !== JSON.stringify(result)) {
        progress = result;
        failed = false;
        drawProgress();
      }
      if (discovering && remotePending(progress?.stage) && Date.now() / 1000 - progress.started < 600) onRecent();
    } catch (e) {
      if (closed || signedOut(e)) return;
      failed = true;
      drawProgress();
    } finally {
      pending = false;
      // Quickly while an attempt is under way, slowly otherwise: approval may happen elsewhere.
      if (!closed && state.view === 'aiclient' && active && !document.hidden) {
        timer = setTimeout(refresh, remotePending(progress?.stage) ? 3000 : 10000);
      }
    }
  }

  function card(select) {
    if (!address) {
      const reason = me.local_mode ? 'remote.disabledLan' : me.admin ? 'remote.disabledAdmin' : 'remote.disabledMember';
      return [h('p', { class: 'hint' }, t(reason))];
    }
    const error = h('div', { class: 'error', role: 'alert' });
    const button = h('button', { class: 'btn primary compact', type: 'button' });
    showAddressFeedback = () => {
      button.textContent = t(addressCopied ? 'aiclient.copied' : 'remote.copyAddress');
      error.textContent = addressCopied === false ? t('remote.copyAddressFailed') : '';
    };
    showAddressFeedback();
    button.addEventListener('click', async () => {
      const copied = copyText(address);
      select();
      addressCopied = await copied;
      if (!closed) showAddressFeedback();
    });
    // The button last: it sits at the card's foot, level with the other card's.
    return [copyableCode(address), error, button];
  }

  function drawProgress() {
    if (!target) return;
    const p = progress;
    target.replaceChildren(...[
      p ? h('dl', {},
        h('dt', {}, t('mcp.name')), h('dd', {}, h('bdi', {}, p.name)),
        h('dt', {}, t('mcp.redirect')), h('dd', {}, h('bdi', {}, p.callback)),
        h('dt', {}, t('remote.diag.updated')), h('dd', {}, `${dateText(p.updated)} · ${timeText(new Date(p.updated * 1000))}`)) : null,
      progress !== undefined ? h('p', {}, t(remoteStageKey(p?.stage), { name: p?.name })) : null,
      p?.error ? h('p', { class: 'hint' }, `${p.error} · ${t(mcpErrorKey(p.error))}`) : null,
      p?.loopback ? h('p', { class: 'hint' }, t('remote.loopback', { host: p.callback })) : null,
      failed ? h('p', { class: 'error' }, t('remote.refreshFailed'))
        : progress === undefined ? waitingCard() : null].filter(Boolean));
  }

  function detail() {
    const step = (key) => h('li', { class: 'ai-step' }, h('p', {}, t(key)));
    target = h('div', { class: 'ai-progress-status', role: 'status' });
    drawProgress();
    const error = h('div', { class: 'error', role: 'alert' });
    const copy = h('button', { class: 'btn compact', type: 'button' }, t('remote.copyDiagnostics'));
    copy.addEventListener('click', async () => {
      const ok = await copyText(remoteDiagnostics(progress, { origin: location.origin, address, browserAgent: navigator.userAgent, t }));
      copy.textContent = t(ok ? 'aiclient.copied' : 'remote.copyDiagnostics');
      error.textContent = ok ? '' : t('remote.copyDiagnosticsFailed');
    });
    return [
      h('ol', { class: 'ai-steps' }, step('remote.stepCopy'), step('remote.stepAdd'), step('remote.stepApprove')),
      h('details', { class: 'ai-manual', open: notesOpen, ontoggle: (e) => { notesOpen = e.target.open; } },
        h('summary', {}, t('remote.clientNotes')),
        h('h3', {}, 'Codex'),
        copyableCode(`codex mcp add deskway --url ${address}\ncodex mcp login deskway`),
        h('h3', {}, 'Claude Code'),
        copyableCode(`claude mcp add --transport http deskway ${address}`),
        h('h3', {}, 'ChatGPT'),
        h('p', { class: 'hint' }, t('remote.chatgpt'))),
      h('section', { class: 'card ai-progress' }, h('div', { class: 'card-body' },
        h('h2', {}, t('remote.progress')), target, copy, error)),
    ];
  }

  return { card, detail, watch, close };
}
