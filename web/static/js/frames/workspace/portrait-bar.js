// The bar of a desktop leaf in portrait: the way back, the computer named with its system's mark, and how it is
// reached (the workspace's one connection button, placed in `slot`). The desktop takes the rest of the screen, its
// actions in its strip (desktop/bar.js).
import { h, svg } from '../../core/dom.js';
import { computerIcon } from '../../ui/controls.js';
import { setText } from '../../ui/dom-update.js';
import { barBack, pageBar } from '../../ui/page-bar.js';

export function portraitBar({ back }) {
  const os = h('span', { class: 'workspace-portrait-os', 'aria-hidden': 'true' }), slot = h('span', { class: 'connection-slot' });
  const name = h('bdi', { class: 'tip-text' });
  let shownOs;
  const el = pageBar({ class: 'workspace-portrait-bar', leading: barBack(back),
    title: h('h1', { class: 'page-bar-title workspace-portrait-title' }, os, h('span', {}, name)), trailing: [slot] });
  return { el, slot, update({ title, computer, named }) {
    setText(name, title);
    const system = named && computer ? computer.os ?? '' : null;
    if (system !== shownOs) {
      shownOs = system;
      os.replaceChildren(...system === null ? [] : [svg(computerIcon(computer))]);
    }
    os.hidden = system === null;
  } };
}
