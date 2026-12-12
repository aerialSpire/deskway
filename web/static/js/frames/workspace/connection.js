// How the shown computer is reached, where no list beside it shows its signal: one button in the bar (portrait's leaf
// and layer bars, or landscape with the sidebar folded). The button is the link's mark alone (ui/computer-status.js),
// one size in every state, so the bar around it never moves; its words are its name and tip. Pressed it does what
// every signal does: live, the live connection panel (frames/app/connection-panel.js); failed, it tries again.
import { h } from '../../core/dom.js';
import { setAttr } from '../../ui/dom-update.js';
import { linkMark, liveLink, pressSignal } from '../../ui/computer-status.js';
import { closeConnection } from '../app/connection-panel.js';

export function connectionStatus({ link }) {
  const mark = linkMark();
  const button = h('button', { class: 'btn icon compact connection-status', type: 'button', 'data-keyboard-focus': true,
    'aria-expanded': 'false', onclick: press }, mark.el);
  let current, computer;

  function press() {
    if (current?.status.state === 'failed') current.retry();
    else if (current?.status.state === 'ready') pressSignal(current.status, computer.id, button);
  }

  return { button, update(next) {
    const before = current;
    computer = next;
    current = next && link(next.id);
    if (before !== current) closeConnection(button);
    button.hidden = !current;
    if (!current) return;
    const { status } = current;
    const text = mark.update(status, computer);
    setAttr(button, 'aria-label', text);
    setAttr(button, 'data-tip', text);
    setAttr(button, 'aria-haspopup', liveLink(status) ? 'dialog' : null);
    button.disabled = status.state !== 'ready' && status.state !== 'failed';
  } };
}
