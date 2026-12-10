// Pieces every page shows (docs/design.md, Page structure): the top bar, the title, the way back,
// a notice line, a computer's status and thumbnail, the language switcher, and a setting's row.
import { isTypingPlace } from '../focus.js';
import { appearanceOptions, browserAppearance } from '../appearance.js';
import { $app, h, svg, spinner, ICONS } from '../dom.js';
import { dropdown, languageChoices } from './menu.js';
import { gotIt, scanOpenDialog } from '../dialogs.js';
import { LANGS, currentLang, setLanguage, t, agoText } from '../i18n.js';
import { CAPS, PROTOCOL_VERSION } from '../proto.js';
import { state, backTo, render } from '../state.js';
import { latency } from './vitals.js';

const needsComputerUpdate = (d) => d.version && d.version < PROTOCOL_VERSION;

export const statusOf = (d) => {
  const { text, dot } = presenceOf(d);
  return { text: needsComputerUpdate(d) ? `${text} · ${t('update.computerTitle')}` : text, dot };
};

const presenceOf = (d) => {
  if (d.key_status === 'sign_in_again') return { text: t('session.signInAgain'), dot: 'warn' };
  if (!d.online) return { text: d.last_seen ? t('status.offlineSince', { ago: agoText(d.last_seen) }) : t('status.offline'), dot: '' };
  // An AI client works beside whoever holds the computer: said too, never someone to take over from.
  const ai = aiUsing(d);
  const also = ai ? ` · ${ai}` : '';
  // Someone or something controlling the computer is the accent (docs/design.md, Status).
  if (d.controller) return { text: holderText(d.controller) + also, dot: 'accent' };
  return { text: ai ? `${t('status.online')} · ${ai}` : t('status.online'), dot: ai ? 'accent' : 'ok' };
};

// This computer: the computer this browser runs on (here.js); null for any other.
export const hereTag = (d) => (d.here ? h('span', { class: 'tag accent' }, t('here.tag')) : null);

// The live hello supplies the caps. Before it arrives, the desk seat is unknown.
export const noDesktop = (d) => d.online && Array.isArray(d.caps) && !d.caps.includes(CAPS.DESK);
export const showNoDesktop = () => gotIt(t('session.noDesktop'));

// Whether the computer takes AI control: it said which AI tools it carries out (an older
// Deskway says none). Known while it is offline too: the server keeps what it last said.
export const aiSupported = (d) => Array.isArray(d.tools) && d.tools.length > 0;

// The AI client using a computer now, in words; '' when none.
export const aiUsing = (d) => (d && d.ai && d.ai.name ? t('status.aiUsing', { name: d.ai.name }) : '');

// Who holds a computer, from the device list's `controller`: a device of the account, by its
// name; still connecting or in control.
const holderText = (c) => t(c.connecting ? 'status.connecting' : 'status.controlledBy', { name: c.name });

export const statusLine = (d) => {
  const { text, dot } = presenceOf(d);
  const roundTrip = latency(d);
  return h('div', { class: 'computer-status' },
    h('div', { class: 'status' },
      h('span', { class: `dot ${dot}`, 'aria-hidden': 'true' }),
      h('span', { class: 'presence' }, roundTrip ? `${text} ·` : text),
      roundTrip,
      d.app ? h('span', { class: 'ver' }, `v${d.app}`) : null));
};

// Signed-in pages let the browser choose an appearance.
export const topbar = (end, { redraw = render, signedIn = false, first = null } = {}) => h('header', { class: 'topbar' },
  h('div', { class: 'brand' }, svg(ICONS.mark), 'Deskway'),
  h('div', { class: 'topbar-end' },
    first,
    h('button', {
      class: 'btn icon', type: 'button', 'aria-label': t('scanOpen.title'), 'aria-haspopup': 'dialog',
      onclick: () => scanOpenDialog(state.me),
    }, svg(ICONS.qr)),
    signedIn ? appearancePicker() : null,
    languagePicker(redraw),
    end));

// The mark goes back in history, or to the given page (the list by default).
// `beside` follows the title and `end` sits at the far end of its row.
export const heading = (title, { back = false, beside = null, end = null } = {}) =>
  h('div', { class: 'heading' },
    h('div', { class: 'heading-row' },
      h('h1', {},
        back ? h('button', { class: 'title-back', type: 'button', 'aria-label': t('nav.back'), onclick: () => backTo(...(back === true ? ['list'] : back)) }, svg(ICONS.titleBack)) : null,
        h('span', { class: 'title-text' }, title)),
      beside,
      end ? h('div', { class: 'heading-end' }, end) : null));

let headMark;
let observedHead;
let headStuck;
let headSize;

// The signed-in page head sticks as one unit. A status line under the title scrolls with the body.
export function pageHead(menu, title, { redraw = render, sub = null, first = null, ...options } = {}) {
  const mark = h('div', { 'aria-hidden': 'true' });
  const compact = headMark?.isConnected && headMark.getBoundingClientRect().top < 0;
  const head = h('div', { class: compact ? 'page-head stuck' : 'page-head' }, topbar(menu, { redraw, signedIn: true, first }),
    title == null ? null : heading(title, options));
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
  const header = sticky ? pageHead(null, t(title), { redraw }) : [topbar(null, { redraw }), heading(t(title))];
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

// A newer Deskway is on the server: reloading takes it.
export const updateNote = () => (state.updateReady ? h('div', { class: 'notice', role: 'status' },
  h('span', { class: 'dot accent', 'aria-hidden': 'true' }), h('span', { class: 'text' }, t('update.ready')),
  h('button', { class: 'btn compact', onclick: () => location.reload() }, t('update.reload'))) : null);

// A line of state on a page that is still being brought up to date.
export const staleNote = (key) => h('div', { class: 'notice', role: 'status' }, spinner(), h('span', { class: 'text' }, t(key)));

// One setting: what it is, a line under it (text or an element), and its control at the end.
export const settingRow = (label, sub, control) => h('div', { class: 'setting-row' },
  h('div', {}, h('div', {}, label), sub === null || sub === undefined ? null : h('div', { class: 'sub' }, sub)),
  control);

export function thumbPlaceholder(d) {
  if (needsComputerUpdate(d)) return 'update.computerTitle';
  if (!d.online) return 'thumb.none';
  if (noDesktop(d)) return 'thumb.noDesktop';
  return null;
}

export function thumbFor(d, placeholder = thumbPlaceholder(d)) {
  const inner = h('div', { class: 'thumb-inner' });
  if (placeholder) {
    inner.append(t(placeholder));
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
  return dropdown('appearance', button, (item) => appearanceOptions(t).map(([mode, name]) =>
    item(name, () => appearance.set(mode), { checked: appearance.mode === mode }))).el;
}

// Each language is listed in its own name. Pages with local state supply their own redraw.
function languagePicker(redraw) {
  const now = currentLang();
  const button = h('button', { class: 'btn icon lang-btn', type: 'button', 'data-lang': now, 'aria-label': `${t('lang.label')}: ${t(`lang.${now}`)}` },
    svg(ICONS.globe));
  return dropdown('lang', button, (item) => languageChoices(item, LANGS, now, (code) => t(`lang.${code}`), async (code) => {
    const view = state.view;
    if (!await setLanguage(code, { save: true })) return;
    if (state.view === view) redraw();
    else render();
  })).el;
}
