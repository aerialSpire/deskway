// The supported languages, in menu order, each with the locale its dates and numbers are
// formatted in. Traditional Chinese follows Taiwan.
export const LOCALES = { en: 'en', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', ja: 'ja', de: 'de', es: 'es', 'pt-BR': 'pt-BR' };
export const LANGS = Object.keys(LOCALES);

// The first of the browser's languages that Deskway has: the same tag, Chinese by script or
// region (Taiwan, Hong Kong and Macau write Traditional), else the same base language (de-AT is
// de, pt-PT is pt-BR). English if none.
export function browserLanguage(wanted = navigator.languages?.length ? navigator.languages : [navigator.language]) {
  for (const l of wanted) {
    const x = String(l || '').toLowerCase().replace(/_/g, '-');
    const [base] = x.split('-');
    if (!base) continue;
    if (base === 'zh') return /^zh-(tw|hk|mo)(-|$)|^zh-hant(-|$)/.test(x) ? 'zh-Hant' : 'zh-Hans';
    const code = LANGS.find((c) => c.toLowerCase() === x) ?? LANGS.find((c) => c.split('-')[0] === base);
    if (code) return code;
  }
  return 'en';
}

export function pickLanguage() {
  let saved;
  try { saved = localStorage.getItem('deskway.lang'); } catch { /* Storage can be blocked. */ }
  return LANGS.includes(saved) ? saved : browserLanguage();
}
