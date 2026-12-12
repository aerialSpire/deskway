// Language and texts (docs/i18n.md). Fetch the web and shared texts in the chosen language
// and English. The choice is kept in this browser only.
import { store } from './env.js';
import { LANGS } from './language.js';

export { LANGS, pickLanguage } from './language.js';
// For dates and times; Traditional Chinese follows Taiwan.
const LOCALES = { en: 'en', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW' };
let lang = 'en';
let catalog = {};
let fallback = {};
const catalogs = {};
let plurals = null;
let latestRequest = 0;

export const currentLang = () => lang;

async function loadCatalog(l) {
  if (!catalogs[l]) {
    const res = await fetch(new URL(`../../i18n/${l}.json`, import.meta.url));
    if (!res.ok) throw new Error(String(res.status));
    catalogs[l] = await res.json();
  }
  return catalogs[l];
}

// Returns true for the latest choice. A failed change keeps the working language
// and its saved preference so the caller can explain the failure in that language.
export async function setLanguage(l, { save = false } = {}) {
  const request = ++latestRequest;
  if (!LANGS.includes(l)) l = 'en';
  const [en, cur] = await Promise.all([loadCatalog('en').catch(() => null), loadCatalog(l).catch(() => null)]);
  if (request !== latestRequest) return false;
  if (save && !cur) return true;
  useCatalog({ lang: cur ? l : 'en', dict: cur || en || {} }, en || {});
  if (save) store.set('deskway.lang', lang);
  return true;
}

// Native pages receive their catalog with the document and again when the host language changes.
function useCatalog(message, english = {}) {
  lang = message.lang;
  catalog = message.dict;
  fallback = english;
  plurals = null;
  document.documentElement.lang = lang;
}

// For mounted controls whose words depend on more than a catalog key.
// The element owns the binding, so removing a row releases its formatter too.
const labels = new WeakMap();
export function bindTexts(el, draw) {
  labels.set(el, draw);
  el.setAttribute('data-i18n-live', '');
  draw();
}

export function applyTexts(root = document) {
  for (const el of root.querySelectorAll('[data-i18n-live]')) labels.get(el)?.();
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-attr]')) {
    for (const pair of el.dataset.i18nAttr.split(',')) {
      const [attr, key] = pair.split('=');
      el.setAttribute(attr.trim(), t(key.trim()));
    }
  }
}

// The text for `key`, with {name} placeholders filled from `params`. A numeric `n` picks the
// plural form (`key.one`, `key.other`) when the catalog has them. Missing: English, then the key.
export function t(key, params) {
  let s;
  if (params && typeof params.n === 'number') {
    plurals ||= new Intl.PluralRules(LOCALES[lang]);
    const form = plurals.select(params.n);
    s = catalog[`${key}.${form}`] ?? catalog[`${key}.other`] ?? fallback[`${key}.${form}`] ?? fallback[`${key}.other`];
  }
  s ??= catalog[key] ?? fallback[key] ?? key;
  return params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : s;
}

export const timeText = (date) => date.toLocaleTimeString(LOCALES[lang], { hour: '2-digit', minute: '2-digit' });

// A day, from unix seconds.
export const dateText = (unix) => new Date(unix * 1000).toLocaleDateString(LOCALES[lang], { year: 'numeric', month: 'short', day: 'numeric' });

export function agoText(unix, { seen = true, language = lang, now } = {}) {
  if (!unix) return '';
  const mins = Math.max(0, Math.floor((Date.now() / 1000 - unix) / 60));
  if (mins < 1) return now ?? t(seen ? 'time.justNow' : 'time.now');
  const [n, unit] = mins < 60 ? [mins, 'minute']
    : mins < 1440 ? [Math.floor(mins / 60), 'hour']
      : [Math.floor(mins / 1440), 'day'];
  if (seen) return t(`time.${unit}s`, { n });
  return new Intl.RelativeTimeFormat(LOCALES[language]).format(-n, unit);
}

// A size in bytes, KB, MB, GB or TB.
// Sizes as file managers say them: whole kilobytes, then three significant digits (9.53 MB, 20.0 GB, 476 GB).
export function fmtSize(n) {
  if (n < 1024) return t('size.bytes', { size: numberText(Math.max(0, Math.round(n))) });
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = 0;
  for (n /= 1024; n >= 999.5 && i < units.length - 1; i++) n /= 1024;
  const digits = i === 0 || n >= 99.95 ? 0 : n >= 9.995 ? 1 : 2;
  return `${n.toLocaleString(LOCALES[lang], { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${units[i]}`;
}

export const numberText = (n) => n.toLocaleString(LOCALES[lang]);

// A moment, from milliseconds.
export const dateTimeText = (ms) => new Date(ms).toLocaleString(LOCALES[lang], { dateStyle: 'medium', timeStyle: 'short' });

// One file by its name; several by the first name and how many.
export const filesText = (names) => (names.length > 1 ? t('xfer.files', { n: names.length, name: names[0] }) : names[0]);
