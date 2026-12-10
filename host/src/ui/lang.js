// The host supplies the language codes and catalogs and persists the selected language.
import { h, svg } from './js/dom.js';
import { ICONS } from './js/ui/controls.js';
import { dropdown, languageChoices } from './js/ui/menu.js';

export function hostLanguage(holder) {
  const name = h('span', { class: 'lang-name' });
  const button = h('button', { type: 'button', class: 'btn text compact bar-btn lang-btn host-lang-btn' },
    svg(ICONS.globe), name, svg(ICONS.chevron));
  const { el, refresh } = dropdown('lang', button, (item) => languageChoices(item, LANGUAGES, lang(),
    (code) => t(`lang.${code}`), (code) => {
      if (code !== lang()) send({ cmd: 'lang', lang: code });
    }), { className: 'menu-scroll' });
  holder.append(el);
  return () => {
    name.textContent = t(`lang.${lang()}`);
    button.setAttribute('aria-label', `${t('common.language')}: ${name.textContent}`);
    refresh();
  };
}
