// The shared clipboard in the browser (web/static/js/session/clipboard.js and clipboard-ui.js),
// through the test API: messages as if from the computer, what the page sends recorded, a
// simulated computer on the file channel, and this device's clipboard stubbed (it is never
// touched). The protocol
// against the real host and its real clipboard is the opt-in area `clipboard-host`.
import { sleep, clipboardStub, fakeFileChannel, imageFile, q, returnToPage } from './harness.mjs';
import { PROTOCOL_VERSION } from '../../web/static/js/proto.js';

export const area = {
  name: 'clipboard',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    await h.sessionOn(a);
    await a.metrics(1440, 900);
    await clipboardStub(a);
    await fakeFileChannel(a);
    await a.v(`(s.fromHost({ t: 'clipshare', on: false }), s.record())`);
    const sent = (t) => a.v(`s.recorded().filter((e) => e.t === '${t}')`);
    const host = (m) => a.v(`s.fromHost(${JSON.stringify(m)})`);
    const lastId = async (t) => (await sent(t)).at(-1)?.id;

    // The toolbar: one word and a dot for the state, also on a narrow screen.
    h.check('the toolbar says Clipboard with a dot that is not lit while sharing is off', await a.v(`s.el.clipBtn.textContent === ${q('clip.name')} && !!s.el.clipBtn.querySelector('.dot') && !s.el.clipBtn.querySelector('.dot.ok')`), await a.v(`s.el.clipBtn.textContent`));
    await a.metrics(390, 844, true);
    await a.v(`s.showToolbar(true)`);
    await sleep(350);
    h.check('on a narrow screen the clipboard button stays one line', await a.v(`(() => { const b = s.el.clipBtn, l = b.querySelector('.tool-clip-label'); return l.getBoundingClientRect().height < 24 && b.scrollWidth <= b.clientWidth + 1; })()`));
    await a.v(`s.hideToolbar()`);
    await a.metrics(1440, 900);

    // Sharing off: nothing of this device's clipboard is read or announced.
    await a.v(`(window.__clip.items = [['text/plain', 'hello']], s.checkClipboard())`);
    await sleep(100);
    h.check('sharing off: a copy here announces nothing and reads nothing', (await sent('cb')).length === 0 && await a.v(`window.__clip.reads === 0`));
    await a.v(`s.togglePanel('clip')`);
    await a.eval(`document.querySelector('.clip .switch').click()`);
    h.check('the switch in the panel asks the computer to share', (await sent('clipshare')).some((e) => e.on === true));
    await host({ t: 'clipshare', on: true });
    h.check('…and once it answers, the toolbar and the panel show sharing on', await a.v(`s.info().share && !!s.el.clipBtn.querySelector('.dot.ok') && document.querySelector('.clip .switch').getAttribute('aria-checked') === 'true'`));
    await a.v(`s.togglePanel('clip')`);

    // A copy here: the formats go, never the content.
    await a.until(`s.recorded().some((e) => e.t === 'cb')`, 'announce after sharing went on', 3000);
    const cb = (await sent('cb'))[0];
    h.check('a copy here announces its formats only: kind and size, no text', JSON.stringify(cb.formats) === JSON.stringify([{ kind: 'text', size: 5 }]) && !('text' in cb), JSON.stringify(cb));
    h.check('the paste card is absent before the computer acknowledges the copy', await a.v(`!s.el.clipNote`));
    // Suppress focus-based polling so the checks and paste below account for every read.
    await a.v(`(document.hasFocus = () => false, s.checkClipboard())`);
    await sleep(100);
    h.check('the same clipboard is not announced again', (await sent('cb')).length === 1);
    await a.v(`window.__clip.items = [['text/plain', 'hello'], ['text/html', '<b>hullo</b>']]`);
    await host({ t: 'cberr', gen: 2, id: cb.id, why: 'io' });
    await a.until(`s.recorded().filter((e) => e.t === 'cb').length === 2`, 'announce the newer copy after a refusal', 3000);
    h.check('cberr is followed by a check for a newer copy', (await sent('cb'))[1].formats.some((f) => f.kind === 'html'));
    const notPlaced = `[...document.querySelectorAll('.notice.dark')].filter((e) => e.textContent.includes(${q('clip.notPlaced')})).length`;
    h.check('…and the person is told it did not get there, not left guessing', await a.eval(notPlaced) === 1);
    await host({ t: 'cberr', gen: 2, id: (await sent('cb'))[1].id, why: 'io' });
    await sleep(100);
    h.check('a second refusal adds no notice and the rejected copy is not announced again', await a.eval(notPlaced) === 1 && (await sent('cb')).length === 2);
    await a.v(`(window.__clip.items = [['text/plain', 'hello'], ['text/html', '<b>hello</b>']], s.checkClipboard())`);
    await a.until(`s.recorded().filter((e) => e.t === 'cb').length === 3`, 'second announce', 3000);
    h.check('changed HTML is announced even when its size and plain text match the last copy', JSON.stringify((await sent('cb'))[2].formats) === JSON.stringify((await sent('cb'))[1].formats));

    // A paste on the computer asks for one format of the browser's latest generation.
    await host({ t: 'cb', gen: 3, owner: 'browser', formats: [{ kind: 'text', size: 5 }, { kind: 'html', size: 12 }] });
    await a.until(`s.el.clipNote?.querySelector('.x-name').textContent === ${q('clip.preview', { text: 'h••••o' })}`, 'masked preview after the acknowledgement');
    await a.v(`s.el.stage.click()`);
    h.check('clicking the remote picture leaves the clipboard offer visible', await a.v(`!!s.el.clipNote`));
    await host({ t: 'cbreq', gen: 2, format: 'text', id: 'old' });
    await a.until(`s.recorded().some((e) => e.t === 'cberr')`, 'refusal of an old generation', 3000);
    h.check('a request for an older generation is refused: gone', (await sent('cberr'))[0].why === 'gone');
    const os = (await h.computer(a)).os;
    await a.v(`s.el.clipNote.querySelector('.x-btn.accent').click()`);
    const mod = os === 'macos' ? 'MetaLeft' : 'ControlLeft';
    h.check('Paste sends the computer’s shortcut once', JSON.stringify((await sent('k')).map(({ c, d }) => [c, d])) === JSON.stringify([[mod, true], ['KeyV', true], ['KeyV', false], [mod, false]]));
    const beforePaste = await a.v(`(() => {
      window.__clip.items = [['text/plain', 'other'], ['text/html', '<b>other</b>']];
      const reads = window.__clip.reads;
      s.fromHost({ t: 'cbreq', gen: 3, format: 'html', id: 'p1' });
      return reads;
    })()`);
    await a.until(`s.recorded().some((e) => e.t === 'cbdata')`, 'answer to a paste', 3000);
    const data = (await sent('cbdata'))[0];
    h.check('a paste gets the requested format from the saved copy without a clipboard read', await a.v(`window.__clip.reads`) === beforePaste && data.gen === 3 && data.id === 'p1' && data.html === '<b>hello</b>' && !('text' in data), JSON.stringify(data));
    h.check('a quick paste closes the card', await a.v(`!s.el.clipNote`));

    // Large data goes on the file channel as a transfer under the request, with progress.
    await a.v(`(window.__files.delay = 900, window.__clip.items = [['image/png', await ${imageFile()}]], s.checkClipboard())`);
    await a.eval(`delete document.hasFocus`);
    await a.until(`s.recorded().filter((e) => e.t === 'cb').length === 4`, 'image announce', 3000);
    const picture = (await sent('cb')).at(-1).formats[0];
    await host({ t: 'cb', gen: 4, owner: 'browser', formats: [picture] });
    await a.until(`s.el.clipNote?.querySelector('.x-thumb')?.naturalWidth > 0`, 'image thumbnail');
    h.check('the image offer shows a 28 px thumbnail and the dimensions', await a.v(`s.el.clipNote.querySelector('.x-thumb').clientWidth === 28 && s.el.clipNote.querySelector('.x-name').textContent === ${q('clip.image', { size: '32×32' })}`));
    await host({ t: 'cbreq', gen: 4, format: 'image', id: 'p2' });
    await a.until(`!!s.el.clipNote && s.el.clipNote.textContent.includes(${q('clip.pasting')})`, 'paste note', 3000);
    h.check('a slow paste shows "Pasting on the remote computer…" with ✕ at the top right', await a.v(`!!s.el.clipNote.querySelector('.x-btn') && s.el.stack.contains(s.el.clipNote)`));
    await a.until(`!s.info().clip.serving`, 'image paste done', 5000);
    const put = await a.v(`window.__files.sent.find((m) => m.t === 'put')`);
    h.check('the picture went as a put of kind image with the request id and generation', put.id === 'p2' && put.gen === 4 && put.kind === 'image' && (await sent('cbdata')).at(-1).size === picture.size, JSON.stringify(put));
    h.check('…and the note goes away', await a.v(`!s.el.clipNote`));
    await a.v(`window.__files.delay = 0`);

    // ✕: the paste gets nothing.
    await a.v(`window.__files.delay = 900`);
    await host({ t: 'cbreq', gen: 4, format: 'image', id: 'p3' });
    await a.until(`s.el.clipNote?.textContent.includes(${q('clip.pasting')})`, 'note of a slow paste transfer', 3000);
    await a.v(`s.el.clipNote.querySelector('.x-btn').click()`);
    const cancelled = (await sent('cberr')).find((e) => e.id === 'p3');
    h.check('✕ cancels the paste: cberr cancelled, and the note goes', cancelled?.why === 'cancelled' && await a.v(`!s.el.clipNote && !s.info().clip.serving`), JSON.stringify(cancelled));
    await a.v(`window.__files.delay = 0`);

    // Copied on the computer: text comes onto this device's clipboard at once.
    await host({ t: 'cb', gen: 5, owner: 'host', formats: [{ kind: 'text', size: 11 }], text: 'from remote' });
    await a.until(`window.__clip.writes.some((w) => w[1] === 'from remote')`, 'remote text written here', 3000);
    h.check('text copied there is on this device’s clipboard at once', true);
    await a.v(`(window.__clip.items = [['text/plain', 'from remote']], s.clearRecorded(), s.checkClipboard())`);
    await sleep(150);
    h.check('…and is not announced back or offered for paste', (await sent('cb')).length === 0 && await a.v(`!s.el.clipNote`));
    await host({ t: 'cb', gen: 4, owner: 'host', formats: [{ kind: 'text' }], text: 'stale' });
    h.check('an older generation changes nothing', await a.v(`s.info().clip.gen === 5 && !window.__clip.writes.some((w) => w[1] === 'stale')`));

    // A browser that refuses background writes offers the inline text in the panel instead.
    const inline = '  From the computer\n文字  ';
    const textLabel = (size) => q('clip.text', { size });
    const hasTake = (size) => a.eval(`document.querySelector('.clip-desc')?.textContent === ${textLabel(size)} && document.querySelector('.clip-item button')?.textContent === ${q('clip.take')}`);
    await a.v(`(s.clearRecorded(), window.__clip.writeDeny = true)`);
    const backgroundWrites = await a.v(`window.__clip.writeTextCalls`);
    await host({ t: 'cb', gen: 6, owner: 'host', formats: [{ kind: 'text', size: Buffer.byteLength(inline) }], text: inline });
    await a.until(`!!s.el.clipBtn.querySelector('.tool-badge')`, 'badge for text the browser refused to write');
    await a.v(`s.togglePanel('clip')`);
    h.check('refused background write: the panel offers text with Get it here and the badge counts it', await hasTake('1 KB') && await a.v(`s.el.clipBtn.querySelector('.tool-badge').textContent === '1'`));
    await a.eval(`window.dispatchEvent(new Event('focus'))`);
    await a.eval(`window.dispatchEvent(new Event('focus'))`);
    h.check('focus does not retry the refused background write', await a.v(`window.__clip.writeTextCalls === ${backgroundWrites + 1}`));
    await a.eval(`document.querySelector('.clip-item button').click()`);
    await a.until(`[...document.querySelectorAll('.notice.dark')].some((n) => n.textContent === ${q('clip.taken')})`, 'clipboard write success note');
    h.check('Get it here writes exactly the inline text once with ClipboardItem, without fetching', await a.v(`JSON.stringify(window.__clip.writeCalls) === '[["text/plain"]]' && window.__clip.writes.at(-1)[1] === ${JSON.stringify(inline)}`) && (await sent('cbreq')).length === 0);
    await a.v(`s.checkClipboard()`);
    h.check('text taken from the computer is not announced back as a local copy', (await sent('cb')).length === 0);
    await a.v(`s.togglePanel('clip')`);

    // Text too long for the announcement waits in the panel and fills the write started in the tap.
    await host({ t: 'cb', gen: 7, owner: 'host', formats: [{ kind: 'text', size: 60000 }] });
    await sleep(500);
    h.check('long text copied there: nothing is transferred, the button counts it', (await sent('cbreq')).length === 0 && await a.v(`s.info().offered && !!s.el.clipBtn.querySelector('.tool-badge')`));
    await a.v(`s.togglePanel('clip')`);
    h.check('…the panel describes it with Get it here', await hasTake('59 KB'), await a.eval(`document.querySelector('.clip').textContent`));
    const startedInTap = await a.eval(`(() => {
      document.querySelector('.clip-item button').click();
      return JSON.stringify(window.__clip.writeCalls) === '[["text/plain"],["text/plain"]]'
        && window.__clip.writes.at(-1)[1] === ${JSON.stringify(inline)};
    })()`);
    await a.v(`s.togglePanel('clip')`);
    await a.until(`s.recorded().some((e) => e.t === 'cbreq' && e.gen === 7 && e.format === 'text')`, 'request for long text after Get it here', 3000);
    h.check('the tap starts a text/plain clipboard write before the fetch completes', startedInTap);
    const big = 'x'.repeat(60000);
    let id = await lastId('cbreq');
    await host({ t: 'cbdata', gen: 7, format: 'text', id, size: 60000 });
    await a.v(`(() => { const id = ${JSON.stringify(id)}; s.fromFiles(JSON.stringify({ t: 'meta', id, name: 'clipboard.txt', size: 60000, mime: 'text/plain', gen: 7 })); const b = new TextEncoder().encode('x'.repeat(60000)); for (let o = 0; o < b.length; o += 16384) s.fromFiles(b.slice(o, o + 16384).buffer); s.fromFiles(JSON.stringify({ t: 'fin', id })); })()`);
    await a.until(`window.__clip.writes.some((w) => w[1] && w[1].length === 60000)`, 'large text written', 3000);
    h.check('…Get it here writes the fetched text through the tap with no background retry', await a.v(`window.__clip.writes.at(-1)[1]`) === big && await a.v(`window.__clip.writeTextCalls === ${backgroundWrites + 1}`));

    await a.v(`(window.__clip.itemWriteDeny = true, s.clearRecorded(), s.takeFromRemote())`);
    id = await lastId('cbreq');
    await host({ t: 'cbdata', gen: 7, format: 'text', id, text: 'refused in the tap' });
    await a.until(`[...document.querySelectorAll('.notice.dark')].some((n) => n.textContent === ${q('xfer.failed')})`, 'clipboard write failure note');
    h.check('a refused text write reports failure without downloading the text', await a.v(`!window.__blobs.length && window.__clip.writes.at(-1)[1].length === 60000`));
    await a.v(`(window.__clip.itemWriteDeny = false, window.__clip.writeDeny = false)`);

    // A picture copied there: a description and "Get it here", nothing transferred before that.
    await a.v(`s.clearRecorded()`);
    await host({ t: 'cb', gen: 8, owner: 'host', formats: [{ kind: 'image', w: 1920, h: 1080, size: 300 }] });
    h.check('a picture copied there waits in Clipboard: the button counts it, nothing over the screen, nothing asked for', await a.v(`s.info().offered && !!s.el.clipBtn.querySelector('.tool-badge') && ![...s.el.stack.children].some((n) => !n.hidden && n.textContent.includes(${q('clip.take')}))`) && (await sent('cbreq')).length === 0);
    await a.v(`s.togglePanel('clip')`);
    h.check('the panel describes it with one button: Get it here', await a.eval(`document.querySelector('.clip-desc').textContent.includes('1920×1080') && [...document.querySelectorAll('.clip-item button')].map((b) => b.textContent).join() === ${q('clip.take')}`), await a.eval(`document.querySelector('.clip').textContent`));
    await a.shot('clipboard-panel', 1440, 900);
    await a.metrics(1440, 900);
    await a.eval(`document.querySelector('.clip-item button').click()`);
    const req = (await sent('cbreq'))[0];
    h.check('Get it here asks for the picture of that generation', req.gen === 8 && req.format === 'image', JSON.stringify(req));
    await host({ t: 'cbdata', gen: 8, format: 'image', id: req.id, size: 300 });
    await a.v(`(() => { const id = ${JSON.stringify(req.id)}; s.fromFiles(JSON.stringify({ t: 'meta', id, name: 'image.png', size: 300, mime: 'image/png', gen: 8 })); s.fromFiles(new Uint8Array(300).buffer); s.fromFiles(JSON.stringify({ t: 'fin', id })); })()`);
    await a.until(`window.__clip.writes.some((w) => w[0] === 'image' && w[1] === 300)`, 'picture on this device’s clipboard', 3000);
    h.check('…and puts it on this device’s clipboard', await a.v(`!s.el.clipBtn.querySelector('.tool-badge')`));
    await a.v(`s.togglePanel('clip')`);

    // Files copied there: each one into this device's downloads.
    await a.v(`s.clearRecorded()`);
    await host({ t: 'cb', gen: 9, owner: 'host', formats: [{ kind: 'files', items: [{ n: 'r.bin', s: 4000 }, { n: 'b.txt', s: 10 }] }, { kind: 'text', size: 20 }], text: 'C:\\\\r.bin\\r\\nC:\\\\b.txt' });
    h.check('files copied there: their paths are on this device’s clipboard as text, the files wait', await a.v(`window.__clip.writes.at(-1)[1].includes('r.bin') && s.info().offered`) && (await sent('cbreq')).length === 0);
    await a.v(`s.takeFromRemote()`);
    const reqs = await sent('cbreq');
    h.check('Get it here on files asks for each of them', reqs.length === 2 && reqs.map((r) => r.i).join() === '0,1' && reqs.every((r) => r.format === 'files' && r.gen === 9), JSON.stringify(reqs));
    for (const [r, n] of [[reqs[0], 4000], [reqs[1], 10]]) {
      await a.v(`(() => { const id = ${JSON.stringify(r.id)}; s.fromFiles(JSON.stringify({ t: 'meta', id, name: 'f', size: ${n}, gen: 9 })); s.fromFiles(new Uint8Array(${n}).buffer); s.fromFiles(JSON.stringify({ t: 'fin', id })); })()`);
    }
    await a.until(`window.__blobs.includes(4000) && window.__blobs.includes(10)`, 'both files downloaded', 3000);
    h.check('…and saves each into the downloads', true);

    // Taking can be cancelled: the computer is told on both channels.
    await a.v(`(s.clearRecorded(), window.__files.sent.length = 0, s.takeFromRemote())`);
    await a.until(`!!s.el.clipNote && s.el.clipNote.textContent.includes('r.bin')`, 'note while taking', 3000);
    await a.v(`s.el.clipNote.querySelector('.x-btn').click()`);
    const gaveUp = (await sent('cberr'))[0];
    h.check('✕ while taking: cberr cancelled and the file channel cancel', gaveUp?.why === 'cancelled' && await a.v(`window.__files.sent.some((m) => m.t === 'cancel' && m.id === ${JSON.stringify(gaveUp?.id)})`), JSON.stringify(gaveUp));
    await a.v(`(() => { while (s.el.clipNote) s.el.clipNote.querySelector('.x-btn').click(); })()`);

    // Sharing off: what was offered goes.
    await host({ t: 'clipshare', on: false });
    h.check('sharing off forgets what the computer copied', await a.v(`!s.info().offered && !s.info().clip.gen && !s.el.clipBtn.querySelector('.dot.ok')`));

    // Dismissing an offer leaves the copy available and the same copy stays dismissed.
    await a.v(`(s.clearRecorded(), window.__clip.items = [['text/plain', 'same copy']])`);
    await host({ t: 'clipshare', on: true });
    await a.until(`s.recorded().some((e) => e.t === 'cb')`, 'announce a fresh copy');
    const formats = (await sent('cb'))[0].formats;
    await host({ t: 'cb', gen: 9, owner: 'browser', formats });
    await a.until(`!!s.el.clipNote`, 'offer for the fresh copy');
    await a.v(`s.el.clipNote.querySelector('button[aria-label]').click()`);
    await a.v(`s.checkClipboard()`);
    h.check('✕ hides the offer and checking the same copy does not bring it back', (await sent('cb')).length === 1 && await a.v(`!s.el.clipNote`));
    await host({ t: 'cbreq', gen: 9, format: 'text', id: 'dismissed-paste' });
    await a.until(`s.recorded().some((e) => e.t === 'cbdata' && e.id === 'dismissed-paste')`, 'copy remains available');
    h.check('✕ leaves the copy on the computer’s clipboard', (await sent('cbdata')).at(-1)?.text === 'same copy');

    const caps = await a.v(`s.info().caps`);
    await host({ t: 'hello', version: PROTOCOL_VERSION, caps: caps.filter((cap) => cap !== 'input') });
    await a.v(`(s.clearRecorded(), window.__clip.items = [['text/plain', 'view-only copy']], s.checkClipboard())`);
    await a.until(`s.recorded().some((e) => e.t === 'cb')`, 'view-only clipboard announcement');
    await host({ t: 'cb', gen: 10, owner: 'browser', formats: (await sent('cb'))[0].formats });
    h.check('view-only sessions announce clipboard formats without showing an offer', await a.v(`!s.el.clipNote`));
    await host({ t: 'hello', version: PROTOCOL_VERSION, caps });

    // Disable the polling fallback so only the checks driven here can announce a copy.
    await a.v(`(document.hasFocus = () => false, window.__clip.items = [['text/plain', 'pending copy']], s.checkClipboard())`);
    await a.until(`s.recorded().filter((e) => e.t === 'cb').length === 2`, 'copy pending acknowledgement');
    const pending = (await sent('cb'))[1];
    await a.v(`(window.__clip.items = [['text/plain', 'copy made meanwhile']], s.checkClipboard())`);
    h.check('a new copy waits while an announcement is in flight', (await sent('cb')).length === 2);
    await host({ t: 'cbreq', gen: 10, format: 'text', id: 'paste-while-pending' });
    await a.until(`s.recorded().some((e) => e.id === 'paste-while-pending' && (e.t === 'cbdata' || e.t === 'cberr'))`, 'paste while a copy is pending');
    h.check('the acknowledged snapshot can still answer while a newer copy is pending', (await sent('cbdata')).at(-1)?.text === 'view-only copy');
    await host({ t: 'cb', gen: 11, owner: 'browser', formats: pending.formats });
    await a.until(`s.recorded().filter((e) => e.t === 'cb').length === 3`, 'announce the copy made while waiting');
    h.check('the acknowledgement triggers an announcement of the intervening copy', (await sent('cb'))[2].formats[0].size === 'copy made meanwhile'.length);
    await host({ t: 'cb', gen: 12, owner: 'browser', formats: (await sent('cb'))[2].formats });
    await a.until(`!!s.el.clipNote`, 'offer for the intervening copy');
    await host({ t: 'cb', gen: 13, owner: 'host', formats: [] });
    h.check('a host copy dismisses an ordinary offer', await a.v(`!s.el.clipNote`));

    await a.v(`(() => {
      const read = navigator.clipboard.read;
      navigator.clipboard.read = async () => {
        navigator.clipboard.read = read;
        const items = await read();
        await new Promise((resolve) => { window.__clip.releaseRead = resolve; });
        return items;
      };
      s.checkClipboard();
    })()`);
    await a.until(`!!window.__clip.releaseRead`, 'clipboard read held in progress');
    const beforeQueued = await a.v(`(() => {
      window.__clip.items = [['text/plain', 'copy during a check']];
      s.checkClipboard();
      s.checkClipboard();
      window.__clip.releaseRead();
      return window.__clip.reads;
    })()`);
    await a.until(`s.recorded().filter((e) => e.t === 'cb').length === 4`, 'queued check announces the copy');
    h.check('checks requested during a read coalesce into one follow-up read', await a.v(`window.__clip.reads`) === beforeQueued + 1);
    await host({ t: 'cb', gen: 14, owner: 'browser', formats: (await sent('cb'))[3].formats });
    await a.v(`(delete document.hasFocus, s.el.clipNote.querySelector('button[aria-label]').click())`);

    // A browser that requires a user gesture offers its clipboard on a real return.
    await a.send('Page.bringToFront');
    const beforeFocus = await a.v(`window.__clip.reads`);
    await a.v(`(s.clearRecorded(), window.__clip.deny = true, window.dispatchEvent(new Event('focus')))`);
    await a.until(`window.__clip.reads > ${beforeFocus}`, 'focus checked the clipboard');
    h.check('focus without a hidden-to-visible transition shows no offer', await a.v(`!s.el.clipNote`));
    const background = await h.newPage('en', { url: 'about:blank' });
    const generic = `s.el.clipNote?.querySelector('.x-name').textContent === ${q('clip.content')}`;
    await returnToPage(a, background);
    h.check('hidden to visible shows a generic offer with no preview', await a.v(`${generic} && !s.el.clipNote.querySelector('.x-thumb')`));
    await a.v(`(s.el.clipNote.querySelector('button[aria-label]').click(), window.dispatchEvent(new Event('focus')))`);
    h.check('✕ then focus leaves the offer dismissed', await a.v(`!s.el.clipNote`));
    await a.v(`document.dispatchEvent(new Event('visibilitychange'))`);
    h.check('a repeated visible event leaves the offer dismissed', await a.v(`!s.el.clipNote`));
    await host({ t: 'clipshare', on: false });
    await host({ t: 'clipshare', on: true });
    h.check('turning sharing on mid-session shows the gesture-only offer immediately', await a.v(generic));
    await a.v(`s.el.clipNote.querySelector('button[aria-label]').click()`);
    await host({ t: 'clipshare', on: true });
    h.check('repeating sharing on leaves the gesture-only offer dismissed', await a.v(`!s.el.clipNote`));
    await returnToPage(a, background);
    await h.closePage(background);
    await a.until(generic, 'generic offer on the next return');
    const reads = await a.v(`window.__clip.reads`);
    await a.v(`s.el.clipNote.querySelector('.x-btn.accent').click()`);
    await a.until(`s.el.clipNote?.classList.contains('bad') && s.el.clipNote.textContent.includes(${q('clip.notRead')}) && s.el.clipNote.textContent.includes(${q('common.retry')})`, 'retry offer after dismissing the browser prompt');
    h.check('a refused Paste reads once and sends neither an announcement nor keys', await a.v(`window.__clip.reads`) === reads + 1 && (await sent('cb')).length === 0 && (await sent('k')).length === 0);
    await a.v(`(window.__clip.deny = false, window.__clip.items = [['text/plain', 'tap copy']], s.el.clipNote.querySelector('.x-btn.accent').click())`);
    await a.until(`s.recorded().some((e) => e.t === 'cb')`, 'gesture read announced');
    const tapped = (await sent('cb'))[0];
    h.check('Try again reads once and waits for the computer before pasting', await a.v(`window.__clip.reads`) === reads + 2 && (await sent('k')).length === 0);
    await host({ t: 'cb', gen: 15, owner: 'host', formats: [{ kind: 'text', size: 9 }], text: 'host copy' });
    h.check('a host copy leaves the gesture offer waiting for its own acknowledgement', await a.v(generic) && (await sent('k')).length === 0);
    await host({ t: 'cb', gen: 16, owner: 'browser', formats: tapped.formats });
    h.check('the gesture copy’s acknowledgement triggers one paste shortcut', JSON.stringify((await sent('k')).map(({ c, d }) => [c, d])) === JSON.stringify([[mod, true], ['KeyV', true], ['KeyV', false], [mod, false]]));
    await host({ t: 'cbreq', gen: 16, format: 'text', id: 'gesture-paste' });
    await a.until(`!s.el.clipNote && s.recorded().some((e) => e.t === 'cbdata' && e.id === 'gesture-paste')`, 'gesture paste finished');
    await a.v(`window.dispatchEvent(new Event('focus'))`);
    h.check('focus after a finished gesture paste shows no offer', await a.v(`!s.el.clipNote`));
    // Connected again as a new session: the computer counts its generations afresh.
    await a.v(`s.readmitted()`);
    await host({ t: 'cb', gen: 1, owner: 'host', formats: [{ kind: 'text', size: 5 }], text: 'fresh' });
    h.check('after connecting again the computer’s first clipboard generation is taken', await a.v(`s.info().clip.gen === 1 && s.info().clip.owner === 'host'`));
    await host({ t: 'clipshare', on: false });
    await a.v(`(window.dispatchEvent(new Event('focus')), s.checkClipboard())`);
    h.check('sharing off removes the offer and reads nothing on focus', await a.v(`!s.el.clipNote && window.__clip.reads === ${reads + 2}`));

    await a.v(`(s.useFileChannel(null), s.stopRecording())`);
    await sleep(100);
  },
};
