// The host supplies the language codes and catalogs and persists the selected language.
import { languageMenu } from './js/views/menu.js';

export function hostLanguage(holder) {
  const { el, update } = languageMenu(LANGUAGES, (code) => send({ cmd: 'lang', lang: code }));
  holder.append(el);
  return () => update(lang(), t('common.language'), Object.fromEntries(LANGUAGES.map((code) => [code, t(`lang.${code}`)])));
}
