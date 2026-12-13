// A web link pressed in a terminal. A plain press opens it where it belongs (models/link-place.js); a modifier, the
// right button or a held touch asks: in the browser on the computer (its desktop then shows in the layer), on this
// device, or copied.
//
// Public surface: terminalLinks({ root, source, showDesktop, note }) → { choices(url, row), open(url, { row, ask, at }) }.
// A touch terminal shows the choices in its own menu (terminal-interaction.js).
import { copyToClipboard } from '../../ui/clipboard.js';
import { t } from '../../core/i18n.js';
import { CAPS, Control } from '../../core/proto.js';
import { dropdown } from '../../ui/menu.js';
import { linkPlace } from '../../models/link-place.js';

// How long the computer has to say it opened the link.
const ANSWER_MS = 15_000;
let seq = 0;

export function terminalLinks({ root, source, showDesktop, note }) {
  let target;
  const sheet = dropdown('terminal-link', null, (item) => target ? [
    ...target.choices.map(({ label, run }) => item(label, run)),
    item(t('terminal.copyLink'), () => copyToClipboard(target.url.href)),
  ] : []);
  root.append(sheet.el);

  function openThere(link, id, url) {
    const mine = ++seq;
    const failed = () => note(t('terminal.openLinkFailed'));
    if (!link.channel?.send({ t: Control.OPEN_TERMINAL_URL, seq: mine, id, url: url.href })) { failed(); return; }
    const off = link.on('workspace', ({ event, value }) => {
      if (event !== Control.OPEN_TERMINAL_URL_RESULT || value.seq !== mine) return;
      stop();
      if (value.ok) showDesktop(link.device.id);
      else failed();
    });
    const timer = setTimeout(() => { stop(); failed(); }, ANSWER_MS);
    function stop() { off(); clearTimeout(timer); }
  }

  // Where it can open, the usual place first.
  function choices(url, row) {
    const here = { label: t('terminal.openHere'), run: () => window.open(url.href, '_blank', 'noopener,noreferrer') };
    const link = row && source.link(row.computer);
    if (link?.device.here || !link?.channel?.caps?.has(CAPS.DESK) || row.wire === undefined) return [here];
    const there = { label: t('terminal.openOnComputer', { name: link.device.name }), run: () => openThere(link, row.wire, url) };
    return linkPlace(url) === 'computer' ? [there, here] : [here, there];
  }

  return {
    choices,
    open(url, { row, ask = false, at } = {}) {
      const list = choices(url, row);
      if (!ask || !at) {
        list[0].run();
        return;
      }
      target = { url, choices: list };
      sheet.open(at);
    },
  };
}
