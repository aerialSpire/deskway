export function showGuide(language, catalogs) {
  const text = (key) => catalogs[language]?.[key] ?? catalogs.en[key];
  document.documentElement.lang = language;
  document.title = text('guide.title');
  for (const el of document.querySelectorAll('[data-text]')) el.textContent = text(el.dataset.text);

  const agent = navigator.userAgent;
  // iPadOS can use the desktop Safari user agent.
  const ios = /iPhone|iPad|iPod/.test(agent) || /Macintosh/.test(agent) && navigator.maxTouchPoints > 1;
  const platform = ios ? 'ios' : /Android/.test(agent) ? 'android' : 'other';
  document.getElementById('download').href = ios ? '/local/ca.mobileconfig' : '/local/ca.crt';
  const install = text(`guide.${platform}.install`);
  document.getElementById('install').textContent = ios
    ? install.replace('{name}', () => document.body.dataset.certificateName)
    : install;
  document.getElementById('trust').hidden = !ios;

  if (/^(?:\d+\.){3}\d+$|^\[/.test(location.hostname)) {
    const link = document.getElementById('continue');
    const https = new URL(link.href);
    https.hostname = location.hostname;
    link.href = https.href;
  }
  document.querySelector('main').hidden = false;
}
