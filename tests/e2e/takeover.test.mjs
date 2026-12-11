// The host grants and revokes the desktop independently of the workspace connection.
import { sleep, SCREEN_SELECTOR, SCREENS, TAKE_OVER, click, centre, t, q, fixed, lit } from './harness.mjs';
import { MIN_VERSION } from '../../web/static/js/proto.js';

const dialogTitle = `document.querySelector('.dialog h2')?.textContent || ''`;
const hasButton = (label) => `[...document.querySelectorAll('.dialog button')].some((x) => x.textContent === ${lit(label)})`;
const coverVisible = `document.querySelector('#own-launch')?.getClientRects().length > 0`;

async function checkOwnLaunch(h, url, { offline = false } = {}) {
  const page = await h.newPage(null, {
    url,
    beforeNavigate: (p) => p.send('Page.addScriptToEvaluateOnNewDocument', { source: offline ? `{
      Object.defineProperty(window, '__deskway', { configurable: true, set(api) {
        Object.defineProperty(window, '__deskway', { value: api });
        api.interceptSignals((m) => m.type === 'devices'
          ? { ...m, devices: m.devices.map((d) => ({ ...d, online: false })) } : m);
      } });
    }` : `{
      const nativeFrame = HTMLVideoElement.prototype.requestVideoFrameCallback;
      HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
        return nativeFrame.call(this, (...args) => { window.__releaseFirstFrame = () => callback(...args); });
      };
      // Record even a page inserted and replaced during startup.
      const pages = window.__launchPages = [];
      new MutationObserver((records) => {
        for (const record of records) for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          const page = node.matches('.page') ? node : node.querySelector('.page');
          if (page) pages.push(page.dataset.page || page.className);
        }
      }).observe(document, { childList: true, subtree: true });
    }` }),
  });
  try {
    if (offline) {
      await page.until(`document.querySelector('[data-page="detail"]') && (${dialogTitle}) === ${q('session.offlineTitle')} && !(${coverVisible})`, 'detail page and offline notice');
      h.check('an offline own window shows the computer detail page and notice', true);
      await page.clickText('.dialog button', t('common.back'));
      h.check('cancelling the offline notice leaves the detail page', await page.v(`!s && !document.querySelector('.dialog') && d.view() === 'detail'`));
      return;
    }
    await page.until(`typeof window.__releaseFirstFrame === 'function'`, 'first desktop frame behind launch', 30000);
    h.check('the own window is covered while its first desktop frame is held', await page.eval(`${coverVisible} && document.querySelector('#app').inert`));
    await page.eval('window.__releaseFirstFrame()');
    await page.until(`!!s && s.info().w > 0 && !(${coverVisible}) && !document.querySelector('#app').inert`, 'visible desktop session');
    h.check('the own window shows the desktop session after its first frame is released', true);
    const pages = await page.eval('window.__launchPages');
    h.check('the own window draws no list or detail during startup', pages.length === 0, JSON.stringify(pages));
    await page.v('s.leave()');
    await h.b.until(`!d.devices()[0].controller`, 'the own window leaves the computer free', 35000);
  } finally {
    await h.closePage(page);
  }
}

export const area = {
  name: 'takeover',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    await h.sessionOn(a);
    const b = await h.secondPage();
    await b.v(`d.show('list')`);
    await b.until(`document.querySelector('.card .status')?.textContent.includes(${lit(fixed('status.controlledBy'))})`, 'card shows the controller');
    h.check('another tab sees who is controlling', true, await b.eval(`document.querySelector('.card .status').textContent`));
    await b.eval(`document.querySelector('.card-open').click()`);
    await b.until(SCREENS, 'second detail page');

    const firstPeer = await a.v('s.info().peer');
    await a.v('s.deskInput()');
    await b.eval(TAKE_OVER);
    await b.until(hasButton(t('terminal.use_here')), 'recent input asks for confirmation');
    h.check('the host names the recent desktop holder', (await b.eval(dialogTitle)).startsWith(fixed('terminal.in_use')));
    await b.shot('takeover-wide', 1440, 900);
    await b.shot('takeover-portrait', 390, 844);
    await b.metrics(1440, 900);
    const secondPeer = await b.v('s.info().peer');
    await b.clickText('.dialog button', t('terminal.use_here'), { exact: true });
    await b.until("s?.info().desk === 'open' && s.info().w > 0", 'second tab picture');
    await a.until("s?.info().desk === 'closed' && s.info().state === 'active'", 'first tab keeps its workspace');
    h.check('handoff leaves both peers connected', firstPeer === await a.v('s.info().peer') && secondPeer === await b.v('s.info().peer'));
    await b.eval('history.back()');
    await b.until("!s && d.view() === 'detail'", 'Back leaves Desktop');
    await a.v('s.openDesk()');
    await a.until("s?.info().desk === 'open'", 'idle desk can be taken on the same peer');
    h.check('the first page reopens Desktop without readmission', firstPeer === await a.v('s.info().peer'));
    await a.v('s.leave()');
    const versionAs = (version) => `d.serverSays({ type: 'devices', devices: d.devices().map((x) => ({ ...x, controller: undefined, version: ${version} })) })`;
    await b.v(`d.show('list')`);
    await b.v(versionAs(MIN_VERSION - 1));
    await b.until(`!!document.querySelector('.card-open')`, 'computer list');
    await b.eval(`document.querySelector('.card-open').click()`);

    // A3: apply the simulated report and check the placeholder before a live report can replace it.
    const blocked = await b.v(`(() => {
      ${versionAs(MIN_VERSION - 1)};
      const preview = document.querySelector('.preview');
      preview?.click();
      return !!preview && !!document.querySelector('.page > .version-note') &&
        !document.querySelector('${SCREEN_SELECTOR}, .preview img, .preview-hint, .dialog') && !d.session();
    })()`);
    h.check('A3 the update placeholder leaves the session closed when pressed', blocked);
    await b.v(versionAs(MIN_VERSION));
    await b.until(SCREENS, 'compatible preview');

    // A2: the page knows its socket is down: pressing says so at once and starts nothing.
    await b.v(`d.dropSignaling()`);
    await b.eval(TAKE_OVER);
    await b.until(`!!document.querySelector('.dialog')`, 'unreachable said');
    h.check('A2 pressing while the server is unreachable says so at once; no session starts', await b.eval(`${dialogTitle} === ${q('session.unreachableTitle')}`) && await b.v(`!s`), await b.eval(dialogTitle));
    await b.clickText('.dialog button', t('common.gotIt'));
    await b.until(`d.socketOpen()`, 'socket back', 20000);

    // The computer this browser runs on, which the test computer is, as the page finds by itself
    // once it says where it runs (here.js): the list and its page say "This computer", and pressing it asks
    // first. Cancelled, nothing starts; confirmed, it connects as always.
    await b.v(`d.locating(true)`);
    await b.until(`d.devices()[0]?.here === true`, 'the computer this browser runs on', 15000);
    await b.v(`d.show('list')`);
    await b.until(`document.querySelector('.card .card-name .tag')?.textContent === ${q('here.tag')}`, 'the list says This computer');
    h.check('the list marks the computer this browser runs on: This computer', true);
    await b.v(`d.show('detail', d.devices()[0].id)`);
    await b.until(SCREENS, 'its page');
    h.check('its page says This computer too', await b.eval(`document.querySelector('.heading .tag')?.textContent === ${q('here.tag')}`));
    await b.eval(TAKE_OVER);
    await b.until(`!!document.querySelector('.dialog')`, 'asked first');
    h.check('pressing the computer this browser runs on asks first', await b.eval(`${dialogTitle} === ${q('here.confirmTitle')} && ${hasButton(t('here.confirmGo'))}`), await b.eval(dialogTitle));
    await b.shot('here-confirm', 390, 844);
    await b.metrics(1440, 900);
    await b.clickText('.dialog button', t('common.cancel'));
    await sleep(300);
    h.check('cancelled, nothing starts', await b.v(`!s && !document.querySelector('.dialog')`));
    await b.eval(TAKE_OVER);
    await b.until(`!!document.querySelector('.dialog')`, 'asked again');
    await b.clickText('.dialog button', t('here.confirmGo'));
    await b.until(`!!s && s.info().connection === 'connected'`, 'session for Disconnect', 30000);
    h.check('confirmed, it connects as always', true);
    await b.v(`d.locating(false)`);
    await b.metrics(1440, 900);
    await b.v(`s.hideToolbar()`);
    await b.clickText('.toolbar button', t('tb.disconnect'));
    await b.until(`document.querySelector('.dialog h2')?.textContent.includes(${lit(fixed('leave.title'))})`, 'disconnect asks first');
    await b.clickText('.dialog button', t('common.cancel'));
    await sleep(300);
    h.check('disconnect asks first, and cancel keeps the session', await b.v(`!!document.querySelector('.session') && s.info().connection === 'connected'`));
    await b.clickText('.toolbar button', t('tb.disconnect'));
    await b.until(`!!document.querySelector('.dialog')`, 'disconnect dialog again');
    await b.clickText('.dialog button', t('tb.disconnect'), { exact: true });
    await b.until(`!document.querySelector('.session') && ${SCREENS}`, 'back on detail');
    h.check('disconnect returns to the detail page', true);
    await b.until(`!document.querySelector('.status')?.textContent.includes(${lit(fixed('status.controlledBy'))})`, 'held desk expires', 35000);
    h.check('controller clears when the desk hold expires', true);

    // "Each computer in its own window": a press (a real one: opening a window needs it) opens the
    // computer's own window and leaves this page as it is; pressing again brings that window
    // back instead of opening another.
    const windows = async () => (await (await fetch(`${h.devtools}/json/list`)).json()).filter((x) => x.type === 'page' && x.url.includes('?computer='));
    const id = await b.v(`d.devices()[0].id`);
    await b.eval(`localStorage.setItem('deskway.windows', '1')`);
    await click(b, await centre(b, SCREEN_SELECTOR));
    for (let i = 0; i < 30 && !(await windows()).length; i++) await sleep(200);
    const opened = await windows();
    h.check('with each computer in its own window, pressing it opens its window, and this page stays', opened.length === 1 && opened[0].url.endsWith(`?computer=${id}`) && await b.v(`!s && !document.querySelector('.session')`), JSON.stringify(opened.map((x) => x.url)));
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
