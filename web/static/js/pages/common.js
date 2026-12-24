// Pieces every page shows (docs/design.md, Page structure): the title area, the way back, a computer's status and
// thumbnail, and the language choice.
import { syncChildren } from '../ui/dom-update.js';
import { isTypingPlace } from '../ui/focus.js';
import { finishClient } from '../client.js';
import { frameBar, framePage } from '../frames/app/frame.js';
import { $app } from '../core/page-roots.js';
import { h, svg } from '../core/dom.js';
import { ICONS } from '../ui/controls.js';
import { headingAction, pageHeading } from '../ui/page-bar.js';
import { toast } from '../ui/toast.js';
import { currentLang, setLanguage, t } from '../core/i18n.js';
import { CAPS, PROTOCOL_VERSION } from '../core/proto.js';
import { state, backTo, render } from '../frames/app/state.js';
import { aiNames, allAiNames } from '../ui/ai-names.js';
import { computerState, latency, stateMark, statusDot, statusFor } from '../ui/computer-status.js';
import { pageComputers } from '../session/computers.js';
import { pendingPicture } from '../ui/waiting.js';
import { isProxied, screenRatio } from '../models/device-kind.js';
import { linkedTo } from '../models/device-link.js';

export const needsComputerUpdate = (d) => d.version && d.version < PROTOCOL_VERSION;

export const statusOf = (d, status = statusFor(pageComputers, d)) => {
  const ai = aiUsing(d);
  const holder = holderText(d);
  const text = [computerState(status, d), holder, ai].filter(Boolean).join(' · ');
  return { text, dot: statusDot(status, ai || holder) };
};

// A proxied device's computer, by its name (null for a device running Deskway, or while its computer is not listed).
export const hostName = (d) => !isProxied(d) ? null : state.devices.find(({ id }) => id === d.host)?.name ?? null;
export const viaText = (d) => { const name = hostName(d); return name ? t('device.via', { name }) : ''; };

// Why a proxied device cannot be reached, in the words the computers' states use: said once, on its picture.
const PROBLEMS = { unauthorized: 'status.permissions', offline: 'status.offline', needs_setup: 'status.needsSetup', failed: 'session.cantConnect', indistinct: 'status.indistinct' };
export const problemText = (d) => PROBLEMS[d.problem] ? t(PROBLEMS[d.problem]) : '';

// The mark of a linked device beside its name; `open(other)`: a press on it goes to the other entry.
export function linkTag(d, { open } = {}) {
  const other = linkedTo(d, state.devices);
  if (!other) return null;
  const label = t('device.linkedTo', { name: other.name });
  return open ? headingAction(ICONS.link, label, { title: label, onclick: () => open(other) })
    : h('span', { class: 'tag link-tag', role: 'img', title: label, 'aria-label': label }, svg(ICONS.link));
}

// This computer: the computer this browser runs on (here.js); null for any other.
export const hereTag = (d) => (d.here ? h('span', { class: 'tag accent' }, t('here.tag')) : null);

// The live hello supplies the caps. Before it arrives, the desk seat is unknown.
export const noDesktop = (d) => d.online && Array.isArray(d.caps) && !d.caps.includes(CAPS.DESK);
// It can show a desktop but has no screen now (a Linux computer's virtual desktop is stopped): opening it starts one.
export const noScreen = (d) => Array.isArray(d.displays) && !d.displays.length;
// A phone or tablet has its desktop only: no terminals or files.
export const noWorkspace = (d) => Array.isArray(d.caps) && !d.caps.includes(CAPS.WORKSPACE);

// Whether the computer takes AI control: it said which AI tools it carries out (an older
// Deskway says none). Known while it is offline too: the server keeps what it last said. A
// proxied device names its tools only while its computer reaches it, and a computer that has one is new enough.
export const aiSupported = (d) => isProxied(d) || (Array.isArray(d.tools) && d.tools.length > 0);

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
  const content = h('div', { class: 'status' });
  const line = h('div', { class: 'computer-status' }, content);
  return bindComputerStatus(line, d, (status, { text, dot }) => {
    const roundTrip = latency(status, d.id, content.querySelector('.lat'));
    const presence = onLabel ? computerState(status, d) : text;
    syncChildren(content, [
      stateMark(status, d, dot),
      // Its whole text in the shared tip when it is cut short; with AI clients, every one of their names too.
      h('span', { class: 'presence tip-text', 'data-tip': allAiNames(aiSessions(d)) ? `${text} · ${allAiNames(aiSessions(d))}` : null }, presence),
      roundTrip,
      // At the line's end: the installed version, or the computer a proxied device is reached through.
      d.app ? h('span', { class: 'ver tip-text', 'data-tip': `v${d.app}` }, `v${d.app}`)
        : viaText(d) ? h('span', { class: 'ver via tip-text', 'data-tip': viaText(d) }, viaText(d)) : null]);
    onLabel?.(text);
  });
};

// A page's title area under the app bar (frames/app): the way back, the title, what goes beside it and at its end, and
// the line under it. The page tells the frame it is shown and how it redraws itself for a language change.
export function pageHead(title, { redraw = render, sub = null, back: parent, beside, end } = {}) {
  framePage({ redraw });
  const back = parent === true ? ['list'] : parent;
  const heading = title == null ? null : pageHeading(title, { onBack: back ? () => backTo(...back) : null, beside, end });
  if (sub) heading.append(sub);
  return heading ? [heading] : [];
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

export function thumbPlaceholder(d) {
  if (needsComputerUpdate(d)) return 'update';
  if (PROBLEMS[d.problem]) return PROBLEMS[d.problem];
  if (!d.online) return 'thumb.none';
  if (noDesktop(d)) return 'thumb.noDesktop';
  return null;
}

export function thumbFor(d, placeholder = thumbPlaceholder(d)) {
  const ratio = placeholder ? null : screenRatio(d);
  const inner = h('div', { class: 'thumb-inner', 'data-ratio': ratio ? '' : null, style: ratio ? `--screen-ratio: ${ratio}` : null });
  if (placeholder) {
    inner.append(t(placeholder === 'update' ? 'thumb.none' : placeholder));
    return inner;
  }
  const src = state.thumbs[d.id];
  const img = h('img', { alt: '', 'data-thumb': d.id, hidden: !src });
  if (src) img.src = src;
  inner.append(img);
  if (!src) inner.append(noScreen(d) ? h('span', { 'data-placeholder': d.id }, t('thumb.none')) : pendingPicture(undefined, d.id));
  return inner;
}

// The language this browser shows, saved; the page is drawn again in it, by its own `redraw` while it is still shown.
export async function chooseLanguage(code, redraw = render) {
  const view = state.view;
  if (await finishClient().catch(() => {}) === false) return;
  if (!await setLanguage(code, { save: true })) return;
  if (currentLang() !== code) toast(t('lang.loadFailed'));
  frameBar().relabel();
  if (state.view === view) redraw();
  else render();
}
