// What every page of the host's windows shares (the panel, setup, the on-screen bar). ui::designed
// puts it into each page at its page marker (ui::PAGE_MARK), after `LANGUAGES`, the host's
// language codes. The language and its texts come from the host (window.I18N, set before any
// page script runs). Pages build their content from text, never from markup: `h` makes elements,
// and strings always become text.
const $ = (id) => document.getElementById(id);
const send = (m) => window.ipc.postMessage(JSON.stringify(m));

// A pointer can activate a control without taking focus from the input in use.
document.documentElement.setAttribute('data-host-window', '');
document.addEventListener('pointerdown', (event) => {
  if (event.isPrimary && event.button === 0 && event.target.closest('button, [role="button"], [role="tab"]')) {
    event.preventDefault();
  }
}, true);

// Dialogs built without showModal() save and restore focus themselves.
const focusTemporarily = (control) => {
  const previous = document.activeElement;
  control.focus();
  return () => previous?.focus();
};

const lang = () => (window.I18N && window.I18N.lang) || 'en';
const t = (key, args) => {
  const s = (window.I18N && window.I18N.dict[key]) ?? key;
  return args ? s.replace(/\{(\w+)\}/g, (m, n) => (n in args ? String(args[n]) : m)) : s;
};

// h('p', { class: 'note', id: 'x' }, 'text', child, …): attributes that are false or null are
// left out; children that are strings become text.
const h = (tag, attrs, ...children) => {
  const e = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs || {})) {
    if (value === false || value == null) continue;
    if (name === 'class') e.className = value;
    else e.setAttribute(name, value === true ? '' : String(value));
  }
  e.append(...children.flat().filter((c) => c != null && c !== false));
  return e;
};

// The page's texts in the current language: elements with data-i18n, attributes named in
// data-i18n-attr ("attr=key,attr=key"), and the document's language.
const applyTexts = () => {
  document.documentElement.lang = lang();
  for (const e of document.querySelectorAll('[data-i18n]')) e.textContent = t(e.dataset.i18n);
  for (const e of document.querySelectorAll('[data-i18n-attr]')) {
    for (const pair of e.dataset.i18nAttr.split(',')) { const [attr, key] = pair.split('='); e.setAttribute(attr.trim(), t(key.trim())); }
  }
};

// The host supplies new texts through window.setLang before the page redraws.
const followLanguage = (redraw, updateMenu) => {
  const apply = () => {
    applyTexts();
    updateMenu?.();
  };
  window.setLang = (data) => {
    window.I18N = data;
    apply();
    redraw();
  };
  apply();
};
