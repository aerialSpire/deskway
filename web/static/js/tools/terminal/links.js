// A web link pressed in a terminal. A plain press opens it where it belongs (models/link-place.js); a modifier, the
// right button or a held touch asks: in the browser on the computer (its desktop then shows in the layer), on this
// device, or copied.
//
// Public surface: terminalLinks({ root, source, showDesktop, note }) → { choices(link, row), open(link, { row, ask, at }) }.
// A touch terminal shows the choices in its own menu (terminal-interaction.js).
import { terminalPathActions } from '../../ui/terminal/terminal-path.js';
import { copyToClipboard } from '../../ui/clipboard.js';
import { t } from '../../core/i18n.js';
import { CAPS, Control } from '../../core/proto.js';
import { dropdown } from '../../ui/menu.js';
import { linkPlace } from '../../models/link-place.js';

// How long the computer has to say it opened the link.
const ANSWER_MS = 15_000;
let seq = 0;

export function terminalLinks({ root, source, files, showDesktop, note }) {
  let target = [];
  const sheet = dropdown('terminal-link', null, item => target.map(({ label, run }) => item(label, run)));
  root.append(sheet.el);

  function openThere(link, id, url) {
    const mine = ++seq;
    const failed = () => note(t('terminal.openLinkFailed'));
    if (!link.channel?.send({ t: Control.OPEN_TERMINAL_URL, seq: mine, id, url: url.href })) { failed(); return; }
    const off = link.on('workspace', ({ event, value }) => {
      if (event !== Control.OPEN_TERMINAL_URL_RESULT || value.seq !== mine) return;
      stop();
      if (!value.ok) failed();
      else if (!link.device.here) showDesktop(link.device.id);
    });
    const timer = setTimeout(() => { stop(); failed(); }, ANSWER_MS);
    function stop() { off(); clearTimeout(timer); }
  }

  // Where it can open, the usual place first.
  function choices({ url, text, path, resolved }, row) {
    const link = row && source.link(row.computer);
    if (path) return [
      ...terminalPathActions.filter(([action]) => !resolved || action === 'open' ||
        (resolved.row && (action !== 'preview' || resolved.row.preview)))
        .map(([action, label]) => ({ label: t(label), run: () => files.usePath(row, action, path, resolved) })),
      ...(resolved?.row?.open_default && link && !link.device.here
        ? [{ label: t('files.openOn', { name: link.device.name }),
          run: () => files.usePath(row, 'native', path, resolved) }] : []),
      { label: t('files.copyPath'), run: () => copyToClipboard(path) },
    ];
    const copy = { label: t('terminal.copyLink'), run: () => copyToClipboard(text) };
    const here = { label: t('terminal.openHere'), run: () => window.open(url.href, '_blank', 'noopener,noreferrer') };
    if (link?.device.here) return [here, copy];
    if (!link?.channel?.caps?.has(CAPS.DESK) || !link.channel.caps.has(CAPS.INPUT) || row.wire === undefined) {
      if (link && linkPlace(url) === 'computer') return [{ ...here, ask: true }, copy];
      return [here, copy];
    }
    // The host can identify this page while the menu is open or a reply is in flight.
    const there = { label: t('terminal.openOnComputer', { name: link.device.name }),
      run: () => link.device.here ? here.run() : openThere(link, row.wire, url) };
    return linkPlace(url) === 'computer' ? [there, here, copy] : [here, there, copy];
  }

  return {
    choices,
    open(link, { row, ask = false, at } = {}) {
      const list = choices(link, row);
      if ((!ask && !list[0].ask) || !at) {
        list[0].run();
        return;
      }
      target = list;
      sheet.open(at);
    },
  };
}
