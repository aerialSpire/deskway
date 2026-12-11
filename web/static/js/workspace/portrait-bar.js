// The bar of a tool in portrait, other than the terminals': the way back, what is shown and where, the four tools, and ⋯
// with what the tool keeps out of sight.
import { h } from '../dom.js';
import { ICONS } from '../ui/controls.js';
import { t } from '../i18n.js';
import { setText } from '../ui/dom-update.js';
import { dropdown } from '../ui/menu.js';
import { barBack, pageBar } from '../ui/page-bar.js';
import { button } from '../ui/terminal/portrait/controls.js';
import { toolMenu } from './tool-menu.js';

export function portraitBar({ back, select }) {
  const name = h('bdi', { class: 'tip-text' }), detail = h('small', { class: 'tip-text' });
  const tools = toolMenu({ select });
  let items = () => [];
  const more = dropdown('portrait-tool-more', button(ICONS.more, t('tb.more')), (item, submenu) => items(item, submenu),
    { floating: 'top-layer', className: 'menu-scroll', keyboard: true });
  const el = pageBar({ class: 'workspace-portrait-bar', leading: barBack(back),
    title: h('h1', { class: 'page-bar-title workspace-portrait-title' }, name, detail), trailing: [tools.el, more.el] });
  return { el, tools, update({ title, sub, menu }) {
    setText(name, title);
    setText(detail, sub ?? '');
    detail.hidden = !sub;
    items = menu ?? (() => []);
    more.el.hidden = !menu;
    more.refresh();
  } };
}
