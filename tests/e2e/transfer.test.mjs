// Files and pictures to the computer: the real file channel first, then a simulated computer
// answering on it; quick and slow transfers, dropping, cancelling, stalled transfers. (What
// the shared clipboard does with the file channel is in clipboard.test.mjs.)
import { sleep, fakeFileChannel, imageFile, lit, q } from './harness.mjs';
import { PROTOCOL_VERSION } from '../../web/static/js/core/proto.js';

export const area = {
  name: 'transfer',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    await h.sessionOn(a);
    await a.metrics(1440, 900);
    // The real host either refuses the offer or asks for bytes. Hold the read until we cancel.
    const computer = await h.computer(a);
    const refusal = computer.workspace_access === 'view_only' || !computer.caps?.includes('files') ? 'unsupported'
      : ['locked', 'no_user_session'].includes(computer.workspace_access) ? 'locked' : null;
    await a.until(`s.info().files === 'open'`, 'file channel open');
    await a.v(`(() => {
      const file = new File(['hello'], 'deskway-e2e-offer.txt');
      file.slice = (...args) => ({ arrayBuffer: () => new Promise((resolve) => {
        window.releaseOfferRead = () => resolve(Blob.prototype.slice.apply(file, args).arrayBuffer());
      }) });
      s.sendFiles([file]);
    })()`);
    try {
      if (refusal) {
        await a.until(`s.el.xferCard?.textContent.includes(${q(`xfer.why.${refusal}`)})`, `file offer refused as ${refusal}`, 8000);
        h.check(`files: the host refuses an upload as ${refusal}`, true);
      } else {
        await a.until(`!!window.releaseOfferRead`, 'host accepts the file offer and asks for bytes', 8000);
        h.check('files: the host accepts an upload from the desktop', true);
      }
    } finally {
      await a.v(`(s.cancelTransfer(), window.releaseOfferRead?.(), delete window.releaseOfferRead)`);
    }
    await a.v(`s.dismissTransfer()`);
    await a.v(`s.sendFiles([new File([new Uint8Array(26 << 20)], 'big.bin')])`);
    h.check('files: more than 25 MB is refused at once, nothing sent', await a.v(`s.el.xferCard.textContent.includes(${q('xfer.tooBig')}) && !s.info().transferring`));
    await a.v(`s.dismissTransfer()`);

    // From here a simulated computer answers, and input is recorded instead of sent.
    await fakeFileChannel(a);
    await a.v(`s.record()`);
    const fake = (expr) => a.eval(`(() => { const f = window.__files; return ${expr}; })()`);
    // A quick transfer shows its result, skipping the in-progress card.
    await a.v(`s.sendFiles([new File([new Uint8Array(3000)], 'quick.bin')])`);
    await a.until(`!s.info().transferring && window.__files.bin === 3000`, 'quick transfer done', 4000);
    h.check('a quick transfer goes straight to a sent card with Paste', await a.v(`s.el.xferCard?.matches('.ok') && s.el.xferCard.textContent.includes(${q('xfer.filesSent', { n: 1 })}) && s.el.xferCard.querySelector('.btn.primary')?.textContent === ${q('clip.paste')}`));
    await sleep(2700);
    h.check('the sent card with Paste is still there after 2.5 seconds', await a.v(`!!s.el.xferCard?.querySelector('.btn.primary')`));
    await a.v(`s.el.xferCard.querySelector('.btn.primary').click()`);
    const mod = computer.os === 'macos' ? 'MetaLeft' : 'ControlLeft';
    const combo = JSON.stringify([[mod, true], ['KeyV', true], ['KeyV', false], [mod, false]]);
    h.check('Paste sends the shortcut and closes the sent card', await a.v(`!s.el.xferCard && JSON.stringify(s.recorded().filter((m) => m.t === 'k').map(({ c, d }) => [c, d])) === ${lit(combo)}`));
    await a.v(`s.clearRecorded()`);

    const caps = await a.v(`s.info().caps`);
    const hello = (values) => a.v(`s.fromHost(${JSON.stringify({ t: 'hello', version: PROTOCOL_VERSION, caps: values })})`);
    await hello(caps.filter((cap) => cap !== 'input'));
    try {
      await a.v(`s.sendFiles([new File(['view-only'], 'view-only.txt')])`);
      await a.until(`s.el.xferCard?.matches('.ok')`, 'view-only transfer done', 4000);
      h.check('a sent card without input access has no Paste action', await a.v(`!s.el.xferCard.querySelector('.btn.primary')`));
      await a.until(`!s.el.xferCard`, 'view-only sent card timed out', 4000);
      h.check('the sent card without Paste still times out', true);
    } finally {
      await hello(caps);
    }

    for (const [type, kind] of [['image/png', 'image'], ['image/jpeg', 'image'], ['broken', 'files']]) {
      const file = type === 'broken' ? `new File(['broken'], 'picture.png', { type: 'image/png' })` : `await ${imageFile(type)}`;
      await a.v(`s.sendFiles([${file}])`);
      await a.until(`!s.info().transferring && s.el.xferCard?.matches('.ok')`, 'picture send completed', 4000);
      const label = kind === 'image' ? q('xfer.imagePlaced') : q('xfer.filesSent', { n: 1 });
      h.check(`${type}: sends as ${kind} with a Paste action`, await a.v(`window.__files.put.kind === '${kind}' && window.__files.put.items[0].n === 'picture.png' && !('gen' in window.__files.put) && s.el.xferCard.querySelector('.x-name').textContent === ${label} && s.el.xferCard.querySelector('.btn.primary')?.textContent === ${q('clip.paste')} && !s.recorded().some((e) => e.t === 'k')`));
      if (type === 'image/jpeg') {
        const bytes = await fake('f.firstBytes');
        h.check('JPEG is sent with the PNG signature', bytes.join() === '137,80,78,71,13,10,26,10', bytes.join());
      }
      await a.v(`s.dismissTransfer()`);
    }

    // A slower one: one small line with what goes, how far, and ✕. The computer's desktop is the
    // unlocked one here (the test computer may be locked: its note would sit above the line).
    await a.v(`s.fromHost({ t: 'desk', v: 'default' })`);
    await a.eval(`window.__files.delay = 1500`);
    await a.v(`s.sendFiles([new File(['report'], '报告.pdf'), new File(['data'], 'data.xlsx')])`);
    await a.until(`s.el.xferCard && s.el.xferCard.textContent.includes(${q('xfer.files', { n: 2, name: '报告.pdf' })})`, 'card for a slower transfer', 3000);
    h.check('a transfer that takes a moment shows one small line: what, progress and ✕', await a.v(`(() => { const c = s.el.xferCard, r = c.getBoundingClientRect(), st = s.el.stage.getBoundingClientRect(), t = c.textContent; return r.height <= 30 && r.width <= 360 && r.top - st.top <= 32 && st.right - r.right <= 12 && t.includes(${q('xfer.files', { n: 2, name: '报告.pdf' })}) && t.includes('%') && !!c.querySelector('.btn') && !t.includes('null'); })()`), await a.v(`(() => { const c = s.el.xferCard, r = c.getBoundingClientRect(), st = s.el.stage.getBoundingClientRect(); return c.textContent + ' ' + JSON.stringify({ h: r.height, w: r.width, top: r.top - st.top, right: st.right - r.right, above: [...c.parentElement.children].filter((e) => e !== c && e.getClientRects().length).map((e) => e.className + ':' + e.textContent.slice(0, 40)) }); })()`));
    await a.shot('transfer-card', 1440, 900);
    await a.metrics(1440, 900);
    await a.until(`!s.info().transferring`, 'slower transfer done', 6000);

    // Dropped on the screen: sent, never pasted by itself.
    await a.eval(`window.__files.delay = 0`);
    await a.v(`(s.clearRecorded(), s.dismissTransfer())`);
    await a.v(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'dropped.txt')); s.el.stage.querySelector('.desktop-surface').dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`);
    h.check('dragging files over the screen says to let go', await a.v(`s.el.stage.querySelector('.desktop-surface').classList.contains('dropping')`));
    await a.v(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'dropped.txt')); s.el.stage.querySelector('.desktop-surface').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`);
    // It takes the Files upload to Downloads, which has no size limit.
    await a.until("!!document.querySelector('.transfer-trigger:not([hidden])')", 'transfer center visible');
    await a.eval("document.querySelector('.transfer-trigger').click()");
    await a.until("Array.from(document.querySelectorAll('.transfer-panel .transfer-row bdi')).some(row => row.textContent === 'dropped.txt')", 'dropped file uploaded', 10000);
    await a.eval("document.querySelector('.transfer-panel').hidePopover()");
    h.check('a dropped file goes to Downloads through Files and is not pasted by itself', await a.v(`!s.recorded().some((e) => e.t === 'k') && !s.el.stage.querySelector('.desktop-surface').classList.contains('dropping')`));
    await a.v(`s.dismissTransfer()`);

    // Cancel: the host is told, the card goes away.
    await a.eval(`window.__files.delay = 5000`);
    await a.v(`s.sendFiles([new File(['slow'], 'slow.txt')])`);
    await a.until(`!!s.el.xferCard`, 'card before cancelling', 2000);
    await a.v(`s.el.xferCard.querySelector('.btn').click()`);
    h.check('cancelling tells the host and removes the card', await fake(`f.sent.some((m) => m.t === 'cancel' && m.id === f.put.id)`) && await a.v(`!s.el.xferCard && !s.info().transferring`));

    // A transfer that stops moving ends with a message, and the next one goes.
    await a.v(`(s.setStall(1500), window.__files.delay = 0, window.__files.silent = true, window.__files.sent.length = 0, s.dismissTransfer())`);
    await a.v(`s.sendFiles([new File(['stuck'], 'stuck.txt')])`);
    await a.until(`s.el.xferCard && s.el.xferCard.textContent.includes(${q('xfer.why.timeout')})`, 'stalled transfer ended', 8000);
    h.check('a stalled transfer ends by itself, tells the computer to stop, and says so', await fake(`f.sent.some((m) => m.t === 'cancel')`) && await a.v(`!s.info().transferring`));
    await a.v(`(window.__files.silent = false, s.setStall(20000), s.dismissTransfer())`);
    await a.v(`s.sendFiles([new File(['next'], 'next.txt')])`);
    await a.until(`window.__files.put.items[0].n === 'next.txt' && !s.info().transferring`, 'next transfer after a stalled one', 5000);
    h.check('…and the next transfer goes through', true);

    // Back to the real channel and input.
    await a.v(`(s.useFileChannel(null), s.stopRecording(), s.dismissTransfer())`);
    await sleep(100);
  },
};
