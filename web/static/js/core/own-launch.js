// The cover shown while a computer's own window opens its session.
import { $app, $dialogs } from './page-roots.js';
import { h } from './dom.js';
import { t } from './i18n.js';

const LAUNCH_MESSAGE_DELAY_MS = 300;
const LAUNCH_MESSAGE_MIN_MS = 500;
const LAUNCH_FADE_MS = 180;

export function launchTiming(now, startedAt, shownAt, reduceMotion) {
  return {
    showIn: Math.max(0, startedAt + LAUNCH_MESSAGE_DELAY_MS - now),
    revealIn: shownAt === undefined ? 0 : Math.max(0, shownAt + LAUNCH_MESSAGE_MIN_MS - now),
    fade: reduceMotion ? 0 : LAUNCH_FADE_MS,
  };
}

let cover, showTimer, shownAt, name, nameLine, finishing, afterReveal;

export const ownLaunchActive = () => !!cover && !finishing;

function timing() {
  return launchTiming(performance.now(), Number(document.documentElement.dataset.ownLaunch),
    shownAt, matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function placeCover() {
  const full = document.fullscreenElement;
  const parent = full?.isConnected ? full : document.body;
  if (cover.parentElement !== parent) parent.append(cover);
}

function fadeIn(el) {
  const { fade } = timing();
  if (fade) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fade, easing: 'ease' });
}

export function startOwnLaunch(texts) {
  if (!document.documentElement.hasAttribute('data-own-launch')) return;
  cover = document.getElementById('own-launch');
  $app.inert = $dialogs.inert = true;
  document.addEventListener('fullscreenchange', placeCover);
  texts.then(() => {
    if (!ownLaunchActive()) return;
    showTimer = setTimeout(() => {
      nameLine = h('bdi', { class: 'own-launch-name' }, name);
      const message = h('div', { class: 'own-launch-message', role: 'status' },
        h('img', { src: new URL('../../icons/icon-192.png', import.meta.url), alt: '' }), nameLine,
        h('span', { class: 'own-launch-status' }, `${t('route.connecting')}…`));
      cover.append(message);
      shownAt = performance.now();
      fadeIn(message);
    }, Math.ceil(timing().showIn));
  }, () => {});
}

export function nameOwnLaunch(value) {
  name = value;
  if (nameLine && !finishing) {
    nameLine.textContent = name;
    fadeIn(nameLine);
  }
}

export function finishOwnLaunch(then) {
  if (!cover) { then?.(); return; }
  afterReveal = then;
  placeCover();
  if (finishing) return;
  finishing = true;
  clearTimeout(showTimer);
  const finish = () => {
    document.removeEventListener('fullscreenchange', placeCover);
    document.documentElement.removeAttribute('data-own-launch');
    document.documentElement.removeAttribute('data-own-revealing');
    cover.replaceChildren();
    cover = nameLine = null;
    $app.inert = $dialogs.inert = false;
    afterReveal?.();
    afterReveal = null;
  };
  const reveal = () => {
    document.documentElement.setAttribute('data-own-revealing', '');
    const { fade } = timing();
    if (fade) cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fade, easing: 'ease', fill: 'forwards' }).finished.then(finish);
    else finish();
  };
  const { revealIn } = timing();
  if (revealIn) setTimeout(reveal, Math.ceil(revealIn));
  else reveal();
}
