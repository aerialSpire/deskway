// The host grants and revokes the desktop independently of the workspace connection.
import { sleep, atStart, SCREEN_SELECTOR, SCREENS, TAKE_OVER, click, centre, t, q, fixed, lit } from './harness.mjs';

// What the desktop says in place of its picture, and its buttons: its state card over the tool's place
// (frames/workspace/notice.js), in the workspace or in the computer's own window.
const noticeTitle = `document.querySelector('.empty[data-over] h2')?.textContent || ''`;
const hasButton = (label) => `[...document.querySelectorAll('.empty[data-over] .empty-actions button')].some((x) => x.textContent === ${lit(label)})`;
const pressNotice = (p, label) => p.clickText('.empty[data-over] .empty-actions button', label, { exact: true });
const coverVisible = `document.querySelector('#own-launch')?.getClientRects().length > 0`;

async function checkOwnLaunch(h, url, { offline = false } = {}) {
  const page = await h.newPage(null, {
    url,
    beforeNavigate: (p) => (offline
      ? atStart(p, `d.interceptSignals((m) => m.type === 'devices'
          ? { ...m, devices: m.devices.map((x) => ({ ...x, online: false })) } : m)`)
      : p.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
          // Record even a page inserted and replaced during startup.
          const pages = window.__launchPages = [];
          new MutationObserver((records) => {
            for (const record of records) for (const node of record.addedNodes) {
              if (node.nodeType !== 1) continue;
              const page = node.matches('.page') ? node : node.querySelector('.page');
              if (page) pages.push(page.dataset.page || page.className);
            }
          }).observe(document, { childList: true, subtree: true });
        }` })),
  });
  try {
    if (offline) {
      await page.until(`(${noticeTitle}) === ${q('session.offlineTitle')} && !(${coverVisible})`, 'the offline notice in the desktop');
      h.check('an offline own window says so in place of the picture', await page.v(`!s && d.view() === 'terminals'`));
      return;
    }
    await page.until(`!!s && s.info().w > 0 && !(${coverVisible}) && !document.querySelector('#app').inert`, 'visible desktop session', 30000);
    h.check('the own window shows the desktop, with its launch cover gone', true);
    const pages = await page.eval('window.__launchPages');
    h.check('the own window draws no list or detail during startup', !pages.some((x) => /list|detail/.test(x)), JSON.stringify(pages));
  } finally {
    await h.closePage(page);
  }
  await h.b.until(`!d.devices()[0].controller`, 'the closed window leaves the computer free', 35000);
}

export const area = {
  name: 'takeover',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    await h.sessionOn(a);
    const b = await h.secondPage();
    await b.v(`d.show('list')`);
    await b.until(`document.querySelector('.card .thumb-line')?.textContent.includes(${lit(fixed('status.controlledBy'))})`, 'card shows the controller');
    h.check('another tab sees who is controlling', true, await b.eval(`document.querySelector('.card .thumb-line').textContent`));
    await b.eval(`document.querySelector('.card-open').click()`);
    await b.until(SCREENS, 'second detail page');

    const firstPeer = await a.v('s.info().peer');
    await a.v('s.deskInput()');
    await b.eval(TAKE_OVER);
    await b.until(hasButton(t('terminal.use_here')), 'recent input asks for confirmation');
    h.check('the host names the recent desktop holder', (await b.eval(noticeTitle)).startsWith(fixed('terminal.in_use')));
    await b.shot('takeover-wide', 1440, 900);
    await b.shot('takeover-portrait', 390, 844);
    await b.metrics(1440, 900);
    const secondPeer = await b.v('s.info().peer');
    await pressNotice(b, t('terminal.use_here'));
    await b.until("s?.info().desk === 'open' && s.info().w > 0", 'second tab picture');
    await a.until("s?.info().desk === 'closed' && s.info().state === 'active'", 'first tab keeps its workspace');
    h.check('handoff leaves both peers connected', firstPeer === await a.v('s.info().peer') && secondPeer === await b.v('s.info().peer'));
    await b.eval('history.back()');
    await b.until("!s && d.view() !== 'terminals'", 'Back leaves Desktop');
    await a.v('s.openDesk()');
    await a.until("s?.info().desk === 'open'", 'idle desk can be taken on the same peer');
    h.check('the first page reopens Desktop without readmission', firstPeer === await a.v('s.info().peer'));
    await a.v('s.leave()');
    await b.v(`d.show('detail', d.devices()[0].id)`);
    await b.until(SCREENS, 'its page again');

    // A2: pressed while the server is out of reach, the desktop opens and connects once it is back.
    await b.v(`d.dropSignaling()`);
    await b.eval(TAKE_OVER);
    await b.until(`d.view() === 'terminals'`, 'the desktop opened');
    await b.until(`d.socketOpen() && !!s && s.info().connection === 'connected'`, 'connected once the server is back', 30000);
    h.check('A2 pressed while the server is out of reach, the desktop connects once it is back', true);
    await b.v('s.leave()');
    await b.until(`!s && d.view() !== 'terminals'`, 'back from the desktop');

    // The computer this browser runs on, which the test computer is, as the page finds by itself
    // once it says where it runs (here.js): the list and its page say "This computer", and pressing it asks
    // first; confirmed, it connects as always. A page that has shown the desktop is not asked, so it starts afresh.
    await b.send('Page.navigate', { url: h.opts.url });
    await b.until(`d.socketOpen() && d.devices().length > 0`, 'the page afresh');
    await b.v(`d.locating(true)`);
    await b.until(`d.devices()[0]?.here === true`, 'the computer this browser runs on', 15000);
    await b.v(`d.show('list')`);
    await b.until(`document.querySelector('.card .card-name .tag')?.textContent === ${q('here.tag')}`, 'the list says This computer');
    h.check('the list marks the computer this browser runs on: This computer', true);
    await b.v(`d.show('detail', d.devices()[0].id)`);
    await b.until(SCREENS, 'its page');
    h.check('its page says This computer too', await b.eval(`document.querySelector('.heading .tag')?.textContent === ${q('here.tag')}`));
    await b.eval(TAKE_OVER);
    await b.until(`(${noticeTitle}) === ${q('here.confirmTitle')}`, 'asked first');
    h.check('pressing the computer this browser runs on asks first, in place of its picture', await b.eval(hasButton(t('here.confirmGo'))) && await b.v(`!s`), await b.eval(noticeTitle));
    await b.shot('here-confirm', 390, 844);
    await b.metrics(1440, 900);
    await pressNotice(b, t('here.confirmGo'));
    await b.until(`s?.info().desk === 'open'`, 'the desktop once confirmed', 30000);
    h.check('confirmed, it connects as always', true);
    await b.v(`d.locating(false)`);
    await b.v('s.leave()');
    await b.v(`d.show('detail', d.devices()[0].id)`);
    const held = `document.querySelector('.status').textContent.includes(${lit(fixed('status.controlledBy'))})`;
    await b.until(held, 'the computer page still says who is in control');
    await b.until(`!${held}`, 'held desk expires', 35000);
    h.check('a desktop left stays in control until its hold expires', true);

    // "Each computer in its own window": a press (a real one: opening a window needs it) opens the
    // computer's own window and leaves this page as it is; pressing again brings that window
    // back instead of opening another.
    const windows = async () => (await (await fetch(`${h.devtools}/json/list`)).json()).filter((x) => x.type === 'page' && x.url.includes('?computer='));
    const id = await b.v(`d.devices()[0].id`);
    await b.eval(`localStorage.setItem('deskway.windows', '1')`);
    await click(b, await centre(b, SCREEN_SELECTOR));
    for (let i = 0; i < 30 && !(await windows()).length; i++) await sleep(200);
    const opened = await windows();
    h.check('with each computer in its own window, pressing it opens its window, and this page stays', opened.length === 1 && opened[0].url.endsWith(`?computer=${id}`) && await b.v(`!s && d.view() === 'detail'`), JSON.stringify(opened.map((x) => x.url)));
    await click(b, await centre(b, SCREEN_SELECTOR));
    await sleep(1000);
    h.check('pressing it again brings that window back instead of opening another', (await windows()).length === 1 && await b.v(`!s`));
    for (const w of await windows()) await fetch(`${h.devtools}/json/close/${w.id}`);
    await b.eval(`localStorage.removeItem('deskway.windows')`);
    await b.until(`!d.devices()[0].controller`, 'the computer is free again', 35000);

    const ownUrl = new URL(h.opts.url);
    ownUrl.searchParams.set('computer', id);
    await checkOwnLaunch(h, ownUrl.href);
    await checkOwnLaunch(h, ownUrl.href, { offline: true });
  },
};
