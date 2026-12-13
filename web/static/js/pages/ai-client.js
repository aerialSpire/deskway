// The connection choice and the local sign-in window. ai-remote.js owns remote progress.
import { $app } from '../core/page-roots.js';
import { h, copyText } from '../core/dom.js';
import { ICONS, copyableCode, emptyState, listRow } from '../ui/controls.js';
import { t } from '../core/i18n.js';
import { api, signedOut } from '../core/net.js';
import { state, navigate, render } from '../frames/app/state.js';
import { pageHead, aiSupported } from './common.js';
import { inlineApproval, isAIRequest } from './approvals.js';
import { openAiRemote } from './ai-remote.js';
import { waitingCard } from '../ui/waiting.js';

// Where the program goes on the AI's computer: its user folder, no administrator rights.
const PATH = { windows: '%LOCALAPPDATA%\\Deskway\\bin\\deskway.exe', unix: '~/.deskway/bin/deskway' };
let page;
let timer = 0;
let remote;

function startPage(from = ['devices']) {
  page = { from, mode: null, files: null, until: 0, copied: null, windowFailed: false, open: false, manual: false };
  remote = openAiRemote(state.me, () => {
    if (page.mode === null) choose(pendingRequest() ? 'local' : 'remote');
  });
  load(remote);
}

export function closeAiClient() {
  clearInterval(timer);
  remote?.close();
  remote = undefined;
}

// Opened from My devices or the AI tool; the way back returns there.
function openAiClient() {
  startPage(state.view === 'terminals' ? ['terminals'] : undefined);
  navigate('aiclient');
}

export const addAiClientRow = (sub, className) =>
  listRow({ icon: ICONS.plus, name: t('devices.addAI'), sub: t(sub), onclick: openAiClient, link: true, className });

async function load(watcher) {
  try {
    const [programs, win] = await Promise.all([api('GET', '/api/ai/clients'), api('GET', '/api/ai/window')]);
    const files = programs.ok ? await programs.json() : [];
    const signInWindow = win.ok ? await win.json() : null;
    if (watcher !== remote) return;
    page.files = files;
    if (signInWindow) page.until = signInWindow.until;
  } catch (e) {
    if (watcher !== remote || signedOut(e)) return;
    page.files = [];
  }
  if (state.view === 'aiclient') render();
}

const now = () => Math.floor(Date.now() / 1000);
const label = (f) => `${t(`aiclient.os.${f.os}`)} ${f.os === 'macos' ? t(`aiclient.mac.${f.arch}`) : f.arch === 'x64' ? 'x64' : 'ARM64'}`;
const url = (f) => `${location.origin}/download/${f.file}`;
const serverAddress = () => state.me.local_mode ? `${location.origin}#ca=${state.me.local_ca_fingerprint}` : location.origin;

// The prompt, in the page's language: the server, the account, and each program with its hash.
function prompt() {
  const files = page.files.map((f) => t('aiclient.promptFile', { label: label(f), url: url(f), sha: f.sha256 })).join('\n');
  return t('aiclient.prompt', { server: serverAddress(), user: state.me.user, files, windows: PATH.windows, unix: PATH.unix });
}

async function copy() {
  const current = page;
  const copied = await copyText(prompt());
  if (current !== page || !remote) return;
  page.copied = copied;
  if (!copied) page.open = true;
  // The prompt can also be copied by hand. Only the server knows when sign-in closes.
  try {
    const res = await api('POST', '/api/ai/window');
    if (!res.ok) throw new Error(res.statusText);
    current.until = (await res.json()).until;
    current.windowFailed = false;
  } catch (e) {
    if (signedOut(e)) return;
    current.windowFailed = true;
  }
  if (current === page && remote) render();
}

function choose(mode) {
  if (page.mode === mode) return;
  page.mode = mode;
  render();
}

function stepPrompt() {
  if (!page.files) return waitingCard();
  if (!page.files.length) return [
    h('p', { class: 'hint ai-note' }, t('aiclient.noFiles')),
    h('p', { class: 'hint ai-note' }, t('aiclient.noFilesLocal')),
  ];
  return h('div', { class: `ai-prompt ${page.open ? 'open' : ''}` },
    h('pre', { class: 'ai-prompt-text' }, prompt()),
    h('div', { class: 'ai-prompt-bar' },
      h('button', { class: 'btn text compact', type: 'button', 'aria-expanded': String(page.open), onclick: () => { page.open = !page.open; render(); } }, t(page.open ? 'aiclient.less' : 'aiclient.more')),
      h('button', { class: 'btn primary compact', type: 'button', onclick: copy }, t(page.copied ? 'aiclient.copied' : 'aiclient.copy'))),
    page.windowFailed ? h('div', { class: 'error', role: 'alert' }, t('aiclient.windowFailed')) : null,
    page.copied === false ? h('div', { class: 'error', role: 'alert' }, t('aiclient.copyFailed')) : null);
}

const pendingRequest = () => state.approvals.findLast(isAIRequest);

const left = () => {
  const s = Math.max(0, page.until - now());
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function stepApprove(pending) {
  const asked = inlineApproval(pending);
  if (asked) return asked;
  if (page.until > now()) {
    return h('div', {},
      h('div', { class: 'ai-wait', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { class: 'ai-left' }, t('aiclient.waiting', { time: left() }))),
      h('p', { class: 'hint' }, t('aiclient.waitNote')));
  }
  if (page.windowFailed) return null;
  return h('p', { class: 'hint' }, t(page.until ? 'aiclient.ended' : 'aiclient.idle'));
}

// Each computer: whether AI may control it, and the way to its page to change that.
function stepComputers() {
  if (!state.devices.length) return emptyState(t('aiclient.none'));
  return h('div', { class: 'list ai-computers' }, state.devices.map((d) => {
    const turnOn = () => h('button', { class: 'btn text compact', type: 'button', onclick: () => navigate('detail', d.id) }, t('aiclient.turnOn'));
    const ai = d.ai && d.ai.state;
    const status = !aiSupported(d) ? h('span', { class: 'ai-state' }, t('aiclient.old'))
      : ai === 'on' ? h('span', { class: 'ai-state ok' }, t('aiclient.on'))
      : h('span', { class: 'ai-state' }, t(ai === 'stopped' ? 'aiclient.stopped' : 'aiclient.off'), ' · ', turnOn());
    return listRow({ name: d.name, end: status, dense: true });
  }));
}

function manual() {
  if (!page.files || !page.files.length) return null;
  const path = `<${t('aiclient.path')}>`;
  const executable = page.files.some((f) => f.os !== 'windows') ? [
    h('p', { class: 'hint' }, t('aiclient.mExecutable')),
    copyableCode(`chmod +x "${path}"`),
  ] : [];
  return h('details', { class: 'ai-manual', open: page.manual, ontoggle: (e) => { page.manual = e.target.open; } },
    h('summary', {}, t('aiclient.manual')),
    h('div', { class: 'ai-manual-body' },
      h('h3', {}, t('aiclient.mDownload')),
      ...page.files.map((f) => copyableCode(`${label(f)}\n${url(f)}\nSHA-256 ${f.sha256}`)),
      ...executable,
      h('h3', {}, t('aiclient.mLogin')),
      copyableCode(`${path} login --server ${serverAddress()} --user ${state.me.user} --name "Claude Code"`),
      h('h3', {}, t('aiclient.mClaude')),
      copyableCode(`claude mcp add deskway -- ${path} mcp`),
      h('h3', {}, t('aiclient.mOther')),
      copyableCode(JSON.stringify({ mcpServers: { deskway: { command: path, args: ['mcp'] } } }, null, 2))));
}

function localDetail(pending) {
  const step = (title, sub, body) => h('li', { class: 'ai-step' }, h('h2', {}, title), h('p', { class: 'hint' }, sub), body);
  return [h('ol', { class: 'ai-steps' },
    step(t('aiclient.s1'), t('aiclient.s1Sub'), stepPrompt()),
    step(t('aiclient.s2'), t('aiclient.s2Sub'), stepApprove(pending)),
    step(t('aiclient.s3'), t('aiclient.s3Sub'), stepComputers())), manual()];
}

function modeCard(mode, title, tag, hint, enabled, ...content) {
  const active = page.mode === mode;
  return h('section', { class: `card ai-choice${active ? ' selected' : ''}`, 'data-ai-mode': mode },
    h('div', { class: 'card-body' },
      h('h2', {}, enabled ? h('button', { class: 'card-open', type: 'button', 'aria-expanded': String(active),
        onclick: () => choose(mode) }, t(title)) : t(title)),
      h('span', { class: 'tag' }, t(tag)),
      h('p', { class: 'hint' }, t(hint)),
      ...content));
}

export function renderAiClient() {
  if (!state.me) return;
  if (!remote) startPage();
  clearInterval(timer);
  const pending = pendingRequest();
  // A local AI client waiting for approval can be answered only in the local steps.
  if (pending) page.mode = 'local';
  const local = page.mode === 'local';
  const online = page.mode === 'remote';
  const canCopy = !!page.files?.length;
  const active = document.activeElement;
  const codeInput = active?.matches('.ai-request input') && active;
  $app.replaceChildren(h('div', { class: 'page', 'data-page': 'aiclient' },
    pageHead(t('aiclient.title'), { back: page.from }),
    h('div', { class: 'callout ai-scope' }, h('b', {}, t('aiclient.scopeTitle')), t('aiclient.scopeText')),
    h('div', { class: 'ai-choices' },
      modeCard('local', 'aiclient.local', 'aiclient.localTag', 'aiclient.localIntro', true,
        h('p', { class: 'hint' }, t('aiclient.idle')),
        h('button', { class: 'btn primary compact', type: 'button', disabled: !canCopy,
          onclick: () => { choose('local'); copy(); } }, t(page.copied ? 'aiclient.copied' : 'aiclient.copy'))),
      modeCard('remote', 'remote.title', 'remote.tag', 'remote.intro', !!state.me.remote_mcp, ...remote.card(() => choose('remote')))),
    h('p', { class: 'hint ai-note' }, t('aiclient.codex')),
    local ? localDetail(pending) : online ? remote.detail() : null));
  if (codeInput?.isConnected) codeInput.focus({ preventScroll: true });
  remote.watch(online, page.mode === null);
  // The time left, each second; at its end the step says the window has closed.
  if (local && page.until > now()) {
    timer = setInterval(() => {
      if (page.until <= now()) { render(); return; }
      const el = $app.querySelector('.ai-left');
      if (el) el.textContent = t('aiclient.waiting', { time: left() });
    }, 1000);
  }
}
