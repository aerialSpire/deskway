// What every page of the host's windows shares (the panel, setup, the on-screen bar). ui::designed
// puts it into each page at its page marker (ui::PAGE_MARK), after `LANGUAGES`, the host's
// language codes. The language and its texts come from the host (window.I18N, set before any
// page script runs). Pages build their content from text, never from markup: `h` makes elements,
// and strings always become text.
const $ = (id) => document.getElementById(id);
const send = (m) => window.ipc.postMessage(JSON.stringify(m));

let t, lang, applyTexts, setPageCatalog;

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

// The host supplies new texts through window.setLang before the page redraws.
const followLanguage = (redraw, updateMenu) => {
  const apply = () => {
    applyTexts();
    updateMenu?.();
  };
  window.setLang = (data) => {
    setPageCatalog(data);
    apply();
    redraw();
  };
  apply();
};
