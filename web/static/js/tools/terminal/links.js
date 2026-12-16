// Mouse and touch share the same destinations. Only a confirmed local URL opens directly.
import { resolvePathLink, terminalPathActions } from '../../ui/terminal/terminal-path.js';
import { copyToClipboard } from '../../ui/clipboard.js';
import { t } from '../../core/i18n.js';
import { CAPS, Control } from '../../core/proto.js';
import { dropdown } from '../../ui/menu.js';
import { linkPlace } from '../../models/link-place.js';
import { fileErrorText } from '../../models/file-error.js';

// How long the computer has to say it opened the link.
const ANSWER_MS = 15_000;
let seq = 0;

export function terminalLinks({ root, source, files, openedOn, note }) {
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
      else if (!link.device.here) openedOn(link.device);
    });
    const timer = setTimeout(() => { stop(); failed(); }, ANSWER_MS);
    function stop() { off(); clearTimeout(timer); }
  }

  // Where it can open, the usual place first.
  function choices({ url, text, path, resolved }, row, localFile = false) {
    const link = row && source.link(row.computer);
    if (path) return [
      ...terminalPathActions.filter(([action]) => {
        if (!resolved) return true;
        if (action === 'download' && localFile) return false;
        if (action === 'open') return !resolved.row || link?.device.here;
        return resolved.row && (action !== 'preview' || resolved.row.preview);
      })
        .map(([action, label]) => ({ label: t(localFile && action === 'reveal' ? 'files.revealLocal' : label),
          run: () => files.usePath(row, action, path, resolved) })),
      ...(resolved?.row?.open_default && link && !link.device.here
        ? [{ label: t('files.openOn', { name: link.device.name }),
          run: () => files.usePath(row, 'native', path, resolved) }] : []),
      { label: t('files.copyPath'), run: () => copyToClipboard(path) },
    ];
    const copy = { label: t('terminal.copyLink'), run: () => copyToClipboard(text) };
    const here = { ask: !link?.device.here, label: t('terminal.openHere'), run: () => window.open(url.href, '_blank', 'noopener,noreferrer') };
    if (link?.device.here) return [here, copy];
    if (!link?.channel?.caps?.has(CAPS.DESK) || !link.channel.caps.has(CAPS.INPUT) || row.wire === undefined) {
      return [here, copy];
    }
    // The host can identify this page while the menu is open or a reply is in flight.
    const there = { ask: true, label: t('terminal.openOnComputer', { name: link.device.name }),
      run: () => link.device.here ? here.run() : openThere(link, row.wire, url) };
    return linkPlace(url) === 'computer' ? [there, here, copy] : [here, there, copy];
  }

  return {
    choices,
    async open(link, { row, ask = false, at } = {}) {
      // Hover links already carry the host's answer. Taps and OSC 8 links may not.
      let localFile = false;
      if (link.path && at && row) {
        const view = files.access(row.computer)?.files;
        if (!link.resolved && (link.paths?.length > 1 || (!ask && view?.localFileBrowser))) {
          try {
            link = await resolvePathLink(link, path => files.resolvePath(row, path));
          } catch (error) {
            return note(fileErrorText(error));
          }
          if (!link.resolved || files.access(row.computer)?.files !== view) return note(t('files.disconnected'));
        }
        localFile = !ask && view?.localFileBrowser && link.resolved?.row?.open_default === true;
      }
      if (link.path && !ask && !localFile) return files.usePath(row, 'open', link.path, link.resolved);
      const list = choices(link, row, localFile);
      if (!ask && !localFile && !list[0].ask) {
        list[0].run();
        return;
      }
      target = list;
      sheet.open(at ?? { x: innerWidth / 2, y: innerHeight / 2 });
    },
  };
}
