// Pieces every page shows (docs/design.md, Page structure): the title area, the way back, a computer's status and
// thumbnail, and the language choice.
import { isTypingPlace } from '../ui/focus.js';
import { finishClient } from '../client.js';
import { pageHeading } from '../ui/page-bar.js';
import { frameBar, framePage } from '../frames/app/frame.js';
import { $app } from '../core/page-roots.js';
import { h } from '../core/dom.js';
import { setLanguage, t } from '../core/i18n.js';
import { CAPS, PROTOCOL_VERSION } from '../core/proto.js';
import { state, backTo, render } from '../frames/app/state.js';
import { aiNames, allAiNames } from '../ui/ai-names.js';
import { computerState, latency, stateMark, statusFor } from '../ui/computer-status.js';
import { pageComputers } from '../session/computers.js';
import { pendingPicture } from '../ui/waiting.js';

export const needsComputerUpdate = (d) => d.version && d.version < PROTOCOL_VERSION;

// Online is what matters about a computer; whether this page holds a link to it shows by the latency.
const isOnline = ({ state }) => state === 'ready' || state === 'idle';

export const statusOf = (d, status = statusFor(pageComputers, d)) => {
  const online = isOnline(status);
  const warn = ['failed', 'locked', 'blocked'].includes(status.state);
  const ai = aiUsing(d);
  const holder = holderText(d);
  const text = [online ? t('status.online') : computerState(status, d), holder, ai].filter(Boolean).join(' · ');
  return { text, dot: warn ? 'warn' : online ? (ai || holder ? 'accent' : 'ok') : '' };
};

// This computer: the computer this browser runs on (here.js); null for any other.
export const hereTag = (d) => (d.here ? h('span', { class: 'tag accent' }, t('here.tag')) : null);

// The live hello supplies the caps. Before it arrives, the desk seat is unknown.
export const noDesktop = (d) => d.online && Array.isArray(d.caps) && !d.caps.includes(CAPS.DESK);

// Whether the computer takes AI control: it said which AI tools it carries out (an older
// Deskway says none). Known while it is offline too: the server keeps what it last said.
export const aiSupported = (d) => Array.isArray(d.tools) && d.tools.length > 0;

export const aiSessions = (d) => d?.ai?.sessions ?? [];
export const aiUsing = (d) => {
  const sessions = aiSessions(d);
  const name = aiNames(sessions, t);
  return name ? t(sessions.length === 1 ? 'status.aiUsing' : 'status.aiUsingMany', { name }) : '';
};

// Who holds a computer, from the device list's `controller`: a device of the account, by its
// name; still connecting or in control.
export const holderText = ({ controller: c }) => c && t(c.connecting ? 'status.connecting' : 'status.controlledBy', { name: c.name });

const statusUpdates = new WeakMap();

export function refreshComputerStatuses() {
  for (const label of $app.querySelectorAll('[data-computer-status]')) statusUpdates.get(label)?.();
}

export function bindComputerStatus(label, device, draw) {
  label.setAttribute('data-computer-status', '');
  let previous;
  const update = () => {
    const status = statusFor(pageComputers, device);
    if (previous === status) return;
    previous = status;
    draw(status, statusOf(device, status));
  };
  statusUpdates.set(label, update);
  update();
  return label;
}

export const statusLine = (d, onLabel) => {
  const line = h('div', { class: 'computer-status' });
  return bindComputerStatus(line, d, (status, { text, dot }) => {
    const roundTrip = latency(status, d.id);
    line.replaceChildren(h('div', { class: 'status' },
      stateMark(status, d, dot),
      // Its whole text in the shared tip when it is cut short; with AI clients, every one of their names too.
      h('span', { class: 'presence tip-text', 'data-tip': allAiNames(aiSessions(d)) ? `${text} · ${allAiNames(aiSessions(d))}` : null }, text),
      roundTrip,
      d.app ? h('span', { class: 'ver tip-text', 'data-tip': `v${d.app}` }, `v${d.app}`) : null));
    onLabel?.(text);
  });
};

// A page's title area under the app bar (frames/app): the way back, the title, what goes beside it and at its end, and
// the line under it. The page tells the frame it is shown and how it redraws itself for a language change.
export function pageHead(title, { redraw = render, sub = null, back: parent, beside, end } = {}) {
  framePage({ redraw });
  const back = parent === true ? ['list'] : parent;
  const heading = title == null ? null : pageHeading(title, { onBack: back ? () => backTo(...back) : null, beside, end });
  return [heading, sub].filter(Boolean);
}

export function redrawSinglePage(name, title, redraw, drawBody, { fallbackFocus } = {}) {
  const active = document.activeElement;
  const body = drawBody();
  const page = h('div', { class: 'page single', 'data-page': name }, pageHead(t(title), { redraw }), body);
  $app.replaceChildren(page);
  if (isTypingPlace(active) && body.contains(active)) active.focus();
  else if (fallbackFocus) fallbackFocus.focus();
  return page;
}

export function translatedError() {
  const el = h('div', { class: 'error', role: 'alert' });
  let key = '';
  const translate = () => { el.textContent = key ? t(key) : ''; };
  const say = (message) => {
    key = message;
    translate();
  };
  return { el, say, translate };
}

// A line of state on a page that is still being brought up to date.

export function thumbPlaceholder(d) {
  if (needsComputerUpdate(d)) return 'update';
  if (!d.online) return 'thumb.none';
  if (noDesktop(d)) return 'thumb.noDesktop';
  return null;
}

export function thumbFor(d, placeholder = thumbPlaceholder(d)) {
  const inner = h('div', { class: 'thumb-inner' });
  if (placeholder) {
    inner.append(t(placeholder === 'update' ? 'update.required' : placeholder));
    return inner;
  }
  const src = state.thumbs[d.id];
  const img = h('img', { alt: '', 'data-thumb': d.id, hidden: !src });
  if (src) img.src = src;
  inner.append(img);
  if (!src) inner.append(pendingPicture(undefined, d.id));
  return inner;
}

// The language this browser shows, saved; the page is drawn again in it, by its own `redraw` while it is still shown.
export async function chooseLanguage(code, redraw) {
  const view = state.view;
  await finishClient().catch(() => {});
  if (!await setLanguage(code, { save: true })) return;
  frameBar().relabel();
  if (state.view === view) redraw();
  else render();
}
