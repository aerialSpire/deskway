// The bar of a desktop leaf in portrait: the way back, the computer named with its system's mark, and how it is
// reached (the workspace's one connection button, placed in `slot`). The desktop takes the rest of the screen, its
// actions in its strip (desktop/bar.js).
import { h, svg } from '../../core/dom.js';
import { computerIcon, ICONS } from '../../ui/controls.js';
import { dropdown } from '../../ui/menu.js';
import { toolButton } from '../../ui/tool-button.js';
import { portraitMenu } from './list-filter.js';
import { setText } from '../../ui/dom-update.js';
import { barBack, pageBar } from '../../ui/page-bar.js';

export function portraitBar({ back, items }) {
  const more = dropdown('portrait-desktop', toolButton({ icon: ICONS.more, label: 'tb.more' }), items, portraitMenu);
  const os = h('span', { class: 'workspace-portrait-os', 'aria-hidden': 'true' }), slot = h('span', { class: 'connection-slot' });
  const name = h('bdi', { class: 'tip-text' });
  let shownOs;
  const el = pageBar({ class: 'workspace-portrait-bar', leading: barBack(back),
    title: h('h1', { class: 'page-bar-title workspace-portrait-title' }, os, h('span', {}, name)), trailing: [slot, more.el] });
  return { el, slot, update({ title, computer, named }) {
    setText(name, title);
    more.refresh();
    const system = named && computer ? computer.os ?? '' : null;
    if (system !== shownOs) {
      shownOs = system;
      os.replaceChildren(...system === null ? [] : [svg(computerIcon(computer))]);
    }
    os.hidden = system === null;
  } };
}
