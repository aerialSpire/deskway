// Pieces every page shows (docs/design.md, Page structure): the top bar, the title, the way back,
// a notice line, a computer's status and thumbnail, the language switcher, and a setting's row.
import { isTypingPlace } from '../ui/focus.js';
import { computerUpdateText } from '../ui/version-note.js';
import { finishClient } from '../client.js';
import { appearanceOptions, browserAppearance } from '../appearance.js';
import { moveChild } from '../ui/dom-update.js';
import { pageHeading } from '../ui/page-bar.js';
import { captionDivider, dragSpace, fitRow, fold, followCaptionFocus, watchRows, windowTitle } from '../ui/window-title.js';
import { $app } from '../page-roots.js';
import { h, svg } from '../dom.js';
import { windowControlsOverlay } from '../env.js';
import { appMark, spinner, ICONS, notice } from '../ui/controls.js';
import { dropdown, languageChoices } from '../ui/menu.js';
import { scanOpenDialog } from './scan-open.js';
import { LANGS, currentLang, setLanguage, t, agoText } from '../i18n.js';
import { CAPS, PROTOCOL_VERSION } from '../proto.js';
import { state, backTo, render } from '../state.js';
import { aiNames, allAiNames } from '../ui/ai-names.js';
import { computerState, latency, statusFor, statusMark } from './computer-status.js';
import { pageComputers } from '../terminals/computers.js';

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
    const roundTrip = latency(status);
    line.replaceChildren(h('div', { class: 'status' },
      statusMark(status, d) ?? h('span', { class: `dot ${dot}`, 'aria-hidden': 'true' }),
      h('span', { class: 'presence', title: allAiNames(aiSessions(d)) }, text),
      roundTrip,
      d.app ? h('span', { class: 'ver' }, `v${d.app}`) : null));
    onLabel?.(text);
  });
};

// The same controls stay mounted when the system caption is turned on or off.
export function topbar(account, { redraw = render, signedIn = false, lead, title, back, actions } = {}) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const active = document.activeElement;
  const previous = pageTitle;
  const focused = previous?.el.contains(active) && previous.controls.findIndex((control) => control?.contains(active));
  previous?.lifetime.abort();

  // With the workspace's lead the word is its brand's: it goes first when the bar has no room.
  const word = lead?.querySelector('.shell-brand > span') ?? h('span', {}, 'Deskway');
  const brand = lead ?? h('div', { class: 'brand', 'aria-label': 'Deskway' }, appMark('controller'), word);
  const name = title == null ? null : h('span', { class: 'caption-page-name', 'aria-hidden': 'true' }, title);
  const parent = back && (back[0] === 'detail' ? state.devices.find(({ id }) => id === back[1])?.name
    : t(back[0] === 'devices' ? 'devices.title' : 'nav.myComputers'));
  const backButton = back ? h('button', { class: 'btn text compact caption-back', type: 'button',
    'aria-label': parent ? t('nav.back') + ' · ' + parent : t('nav.back'), onclick: () => backTo(...back) },
    svg(ICONS.titleBack), h('span', {}, parent)) : null;
  const scan = () => scanOpenDialog(state.me);
  const qr = h('button', {
    class: 'btn icon caption-qr', type: 'button', 'aria-label': t('scanOpen.title'), 'aria-haspopup': 'dialog', onclick: scan,
  }, svg(ICONS.qr));
  const appearance = signedIn ? appearancePicker() : null;
  const language = languagePicker(redraw);
  const actionSlot = actions && h('div', { class: 'caption-action-slot' });
  const controls = [...(lead?.querySelectorAll('button') ?? []), backButton, qr, appearance?.el, language.el, account?.el, actions?.el];
  const row = h('div', { class: 'title-row' }, brand, captionDivider(), backButton, name, actionSlot, dragSpace(),
    h('div', { class: 'topbar-end' }, qr, appearance?.el, language.el, account?.el));
  const el = windowTitle(row, 'topbar');
  const accountName = account?.button.querySelector('.bar-name');
  const tools = lead?.querySelector('.tool-switch');
  const switchMenu = (item, submenu) => [
    ...(tools?.hasAttribute('data-no-room') ? [...tools.children].map((button) => item(button.getAttribute('aria-label'), () => button.click())) : []),
    language.el.hasAttribute('data-no-room') && submenu(t('lang.label'), language.items),
    appearance?.el.hasAttribute('data-no-room') && submenu(t('appearance.label'), appearance.items),
    qr.hasAttribute('data-no-room') && item(t('scanOpen.title'), scan),
  ].filter(Boolean);
  account?.setExtras(switchMenu);

  function fit() {
    if (!el.isConnected) return;
    if (!el.classList.contains('window-caption') && !lead) {
      account?.button.removeAttribute('data-icon-only');
      if (accountName) account.button.toggleAttribute('data-icon-only', !accountName.clientWidth);
      return;
    }
    const focused = document.activeElement;
    const before = [language.el, appearance?.el, qr, tools].filter((node) => node?.hasAttribute('data-no-room'));
    fitRow(row, [
      ...(account ? [
        (hide) => fold(language.el, hide),
        (hide) => fold(appearance?.el, hide),
        (hide) => fold(qr, hide),
      ] : []),
      ...(actions ? [(outside) => {
        const slot = outside ? actions.fallback : actionSlot;
        if (actions.el.parentElement !== slot) moveChild(slot, actions.el);
      }] : []),
      (hide) => fold(name, hide),
      (hide) => account?.button.toggleAttribute('data-icon-only', hide),
      (hide) => fold(word, hide),
      (hide) => backButton?.toggleAttribute('data-short-name', hide),
      // Last of all the four tools go into the account's menu.
      (hide) => fold(tools, hide),
    ]);
    const after = [language.el, appearance?.el, qr, tools].filter((node) => node?.hasAttribute('data-no-room'));
    if (before.length !== after.length) account?.refresh();
    for (const menu of [language, appearance]) {
      if (menu?.el.hasAttribute('data-no-room')) menu.close();
    }
    if (after.some((node) => node.contains(focused))) account?.button.focus({ preventScroll: true });
  }
  function sync() {
    const installed = windowControlsOverlay.matches;
    const was = el.classList.contains('window-caption');
    const backFocused = document.activeElement === backButton;
    const page = el.closest('.page');
    const scroll = was ? page?.scrollTop : window.scrollY;
    el.classList.toggle('window-caption', installed);
    el.classList.toggle('caption-drag', installed);
    for (const control of controls) {
      const button = control?.querySelector('button') ?? control;
      button?.toggleAttribute('data-keyboard-focus', installed);
    }
    if (installed || lead) fit();
    else {
      if (actions && actions.el.parentElement !== actions.home) moveChild(actions.home, actions.el);
      for (const node of [language.el, appearance?.el, qr, name, word, tools]) fold(node, false);
      account?.button.removeAttribute('data-icon-only');
      account?.refresh();
      if (backFocused) page?.querySelector('h1')?.focus({ preventScroll: true });
      fit();
    }
    if (page && installed !== was) {
      if (installed) page.scrollTop = scroll;
      else window.scrollTo(0, scroll);
    }
  }
  pageTitle = { el, lifetime, controls };
  const pageChanges = new MutationObserver(() => {
    if (el.isConnected) return;
    lifetime.abort();
    if (pageTitle?.el === el) pageTitle = undefined;
  });
  pageChanges.observe($app, { childList: true });
  signal.addEventListener('abort', () => pageChanges.disconnect(), { once: true });
  followCaptionFocus(el, signal);
  windowControlsOverlay.addEventListener('change', sync, { signal });
  watchRows([row, account?.el].filter(Boolean), fit, signal);
  sync();
  if (Number.isInteger(focused) && focused >= 0) {
    queueMicrotask(() => {
      if (!el.isConnected || document.activeElement !== document.body) return;
      const button = controls[focused]?.querySelector('button') ?? controls[focused];
      if (button?.getClientRects().length) button.focus({ preventScroll: true });
      else account?.button.focus({ preventScroll: true });
    });
  }
  return el;
}

let pageTitle;

let headMark;
let observedHead;
let headStuck;
let headSize;

// The signed-in page head sticks as one unit. A status line under the title scrolls with the body.
export function pageHead(menu, title, { redraw = render, sub = null, lead, back: parent, beside, end } = {}) {
  const mark = h('div', { 'aria-hidden': 'true' });
  const compact = headMark?.isConnected && headMark.getBoundingClientRect().top < 0;
  const back = parent === true ? ['list'] : parent;
  const heading = title == null ? null : pageHeading(title, { onBack: back ? () => backTo(...back) : null, beside, end });
  const headingRow = heading?.firstElementChild;
  const companions = headingRow && [...headingRow.children].slice(1);
  const actions = companions?.length ? {
    el: h('div', { class: 'page-heading-actions' }, companions), home: headingRow, fallback: sub ?? headingRow,
  } : null;
  if (actions) headingRow.append(actions.el);
  const head = h('div', { class: compact ? 'page-head stuck' : 'page-head' },
    topbar(menu, { redraw, signedIn: true, lead, title: title ?? t('nav.myComputers'), back, actions }), heading);
  headStuck ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      entry.target.nextElementSibling?.classList.toggle('stuck', !entry.isIntersecting && entry.boundingClientRect.top < 0);
    }
  });
  headSize ??= new ResizeObserver((entries) => {
    for (const { target } of entries) {
      target.parentElement?.style.setProperty('--page-head-height', `${target.offsetHeight}px`);
    }
  });
  if (headMark) headStuck.unobserve(headMark);
  if (observedHead) headSize.unobserve(observedHead);
  headStuck.observe(mark);
  headSize.observe(head, { box: 'border-box' });
  headMark = mark;
  observedHead = head;
  return [mark, head, sub];
}

export function redrawSinglePage(name, title, redraw, drawBody, { fallbackFocus, sticky = false } = {}) {
  const active = document.activeElement;
  const body = drawBody();
  const header = sticky ? pageHead(null, t(title), { redraw }) : [topbar(null, { redraw, title: t(title) }), pageHeading(t(title))];
  const page = h('div', { class: 'page single', 'data-page': name }, header, body);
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
export const staleNote = (key) => notice([spinner(), h('span', { class: 'text' }, t(key))]);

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
  if (!src) inner.append(h('span', { 'data-placeholder': d.id }, t('thumb.loading')));
  return inner;
}

function appearancePicker() {
  const appearance = browserAppearance();
  const button = h('button', { class: 'btn icon theme-btn', type: 'button', 'aria-label': t('appearance.label') },
    svg(ICONS.sun), svg(ICONS.moon));
  const items = (item) => appearanceOptions(t).map(([mode, name]) =>
    item(name, () => appearance.set(mode), { checked: appearance.mode === mode }));
  return { ...dropdown('appearance', button, items), items };
}

// The language this browser shows, saved; the page is drawn again in it, by its own `redraw` while it is still shown.
export async function chooseLanguage(code, redraw) {
  const view = state.view;
  await finishClient().catch(() => {});
  if (!await setLanguage(code, { save: true })) return;
  if (state.view === view) redraw();
  else render();
}

// Each language is listed in its own name. Pages with local state supply their own redraw.
function languagePicker(redraw) {
  const now = currentLang();
  const button = h('button', { class: 'btn icon lang-btn', type: 'button', 'data-lang': now, 'aria-label': `${t('lang.label')}: ${t(`lang.${now}`)}` },
    svg(ICONS.globe));
  const items = (item) => languageChoices(item, LANGS, now, (code) => t(`lang.${code}`), (code) => chooseLanguage(code, redraw));
  return { ...dropdown('lang', button, items), items };
}
