import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { qrcode } from '../../web/static/vendor/qrcode.mjs';
import { Element, dispatch } from './dom.mjs';

class PageElement extends Element {
  classList = { toggle() {}, contains: () => false };
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { this.toggleAttribute('hidden', value); }
  querySelectorAll() { return []; }
  querySelector(selector) {
    return this.children.find((child) => selector.startsWith('.')
      ? child.className?.split(' ').includes(selector.slice(1)) : child.tagName === selector) ?? null;
  }
  closest() { return null; }
  contains() { return false; }
}

const app = new Element('div');
const dialogs = new Element('div');
const barRoot = new Element('div');
globalThis.document = {
  getElementById: (id) => ({ app, 'dialog-root': dialogs, 'app-bar-root': barRoot })[id],
  querySelectorAll: () => [],
  createElement: (tag) => tag === 'template' ? {
    set innerHTML(markup) {
      this.content = { firstChild: Object.assign(new Element('svg'), { markup }) };
    },
  } : new PageElement(tag),
  documentElement: { dataset: {}, toggleAttribute() {} },
  hasFocus: () => false,
  addEventListener() {},
  removeEventListener() {},
};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.innerWidth = 1280;
globalThis.innerHeight = 800;
globalThis.window = { addEventListener() {} };
globalThis.IntersectionObserver = globalThis.ResizeObserver = globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
  unobserve() {}
};
globalThis.location = new URL('https://desk.example:18492/page?filter=online#details');

globalThis.history = { state: null };
const { setLanguage } = await import('../../web/static/js/core/i18n.js');
const { state } = await import('../../web/static/js/frames/app/state.js');
const { showLogin } = await import('../../web/static/js/pages/login.js');
const { renderList } = await import('../../web/static/js/pages/list.js');
const { scanOpenDialog } = await import('../../web/static/js/pages/scan-open.js');

const english = JSON.parse(readFileSync(new URL('../../web/static/i18n/en.json', import.meta.url), 'utf8'));

// The app bar's end (frames/app/app-bar.js), in every layout: the language, the appearance, the settings and the menu,
// on signed-out and signed-in pages alike (styles hide what a signed-out page has no use for). Scan to open is in the
// menu; it shows the address to open, the local guide's in local mode.
test('the app bar\'s end holds the language, the appearance and the settings, and Scan to open shows the address', async (t) => {
  let refreshed;
  const fetch = t.mock.method(globalThis, 'fetch', async (path) =>
    Response.json(path === '/api/me' ? refreshed : english));
  await setLanguage('en');

  const publicUrl = 'https://desk.example:18492/';
  const guideUrl = 'http://192.168.3.2:18498/';
  for (const [me, draw, url, leadKey] of [
    [null, showLogin, publicUrl, 'scanOpen.lead'],
    [{ display: 'Sean', local_mode: false }, renderList, publicUrl, 'scanOpen.lead'],
    [{ display: 'Sean', local_mode: true }, renderList, publicUrl, 'scanOpen.lead'],
    [{ display: 'Sean', local_mode: true, local_guide_url: guideUrl }, renderList, guideUrl, 'scanOpen.localLead'],
  ]) {
    refreshed = me;
    state.me = me?.local_guide_url ? { ...me, local_guide_url: 'http://192.168.2.2:18498/' } : me;
    draw();
    const end = barRoot.firstElementChild.children.find((el) => el.className === 'app-bar-end');
    const [transfers, notifications, language, theme, settings, menu] = end.childNodes;
    assert.ok(transfers.hidden && transfers.className.includes('transfer-trigger'));
    assert.equal(notifications.className.split(' ').at(-1), 'app-bar-notifications');
    assert.deepEqual([language, theme].map((el) => el.firstElementChild.className.split(' ').at(-1)), ['app-bar-language', 'app-bar-theme']);
    assert.equal(settings.className.split(' ').at(-1), 'app-bar-settings');
    assert.equal(menu.firstElementChild.className.split(' ').at(-1), 'app-bar-account');

    // Scan to open, as the account menu opens it.
    const calls = fetch.mock.callCount();
    void scanOpenDialog(state.me);
    await new Promise(setImmediate);
    assert.equal(fetch.mock.callCount(), calls + Number(!!me));
    if (me) assert.deepEqual(fetch.mock.calls[calls].arguments, ['/api/me', { cache: 'no-store' }]);
    const [title, body, actions] = dialogs.firstElementChild.firstElementChild.childNodes;
    assert.deepEqual(title.childNodes, [english['scanOpen.title']]);
    const [qr, lead, address] = body.childNodes;
    const expected = qrcode(0, 'M');
    expected.addData(url);
    expected.make();
    assert.equal(qr.className, 'qr');
    assert.equal(qr.firstElementChild.markup, expected.createSvgTag({ cellSize: 1, scalable: true }));
    assert.deepEqual(lead.childNodes, [english[leadKey]]);
    assert.equal(address.firstElementChild.className, 'copyable-code');
    assert.deepEqual(address.firstElementChild.childNodes, [url]);

    assert.equal(actions.childNodes.length, 1);
    const close = actions.firstElementChild;
    assert.deepEqual(close.childNodes, [english['common.close']]);
    dispatch(close, 'click');
    assert.equal(dialogs.childNodes.length, 0);
  }
});
