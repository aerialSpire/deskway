import { installAppFeel } from './js/ui/app-feel.js';
import { applyTexts as translatePage, currentLang, t as translate, useCatalog } from './js/i18n.js';

t = translate;
lang = currentLang;
applyTexts = translatePage;
setPageCatalog = useCatalog;
useCatalog(window.I18N ?? { lang: 'en', dict: {} });
installAppFeel();
