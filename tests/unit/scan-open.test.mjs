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
globalThis.document = {
  getElementById: (id) => ({ app, 'dialog-root': dialogs })[id],
  createElement: (tag) => tag === 'template' ? {
    set innerHTML(markup) {
      this.content = { firstChild: Object.assign(new Element('svg'), { markup }) };
    },
  } : new PageElement(tag),
  documentElement: { dataset: {} },
  hasFocus: () => false,
  addEventListener() {},
  removeEventListener() {},
};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.window = { addEventListener() {} };
globalThis.IntersectionObserver = globalThis.ResizeObserver = globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
  unobserve() {}
};
globalThis.location = new URL('https://desk.example:18492/page?filter=online#details');

globalThis.history = { state: null };
const { setLanguage } = await import('../../web/static/js/i18n.js');
const { state } = await import('../../web/static/js/state.js');
const { showLogin } = await import('../../web/static/js/views/login.js');
const { renderList } = await import('../../web/static/js/views/list.js');

const english = Object.assign({}, ...['en.json', 'shared/en.json'].map((path) =>
  JSON.parse(readFileSync(new URL('../../web/static/i18n/' + path, import.meta.url), 'utf8'))));

test('Scan to open comes before the menus on signed-out and signed-in pages', async (t) => {
  let refreshed;
  const fetch = t.mock.method(globalThis, 'fetch', async (path) =>
    Response.json(path === '/api/me' ? refreshed : english));
  await setLanguage('en');

  const publicUrl = 'https://desk.example:18492/';
  const guideUrl = 'http://192.168.3.2:18498/';
  const lang = 'btn icon lang-btn';
  const signedIn = ['btn icon theme-btn', lang, 'btn text bar-btn name-btn'];
  for (const [me, draw, menus, url, leadKey] of [
    [null, showLogin, [lang], publicUrl, 'scanOpen.lead'],
    [{ display: 'Sean', local_mode: false }, renderList, signedIn, publicUrl, 'scanOpen.lead'],
    [{ display: 'Sean', local_mode: true }, renderList, signedIn, publicUrl, 'scanOpen.lead'],
    [{ display: 'Sean', local_mode: true, local_guide_url: guideUrl }, renderList, signedIn, guideUrl, 'scanOpen.localLead'],
  ]) {
    refreshed = me;
    state.me = me?.local_guide_url ? { ...me, local_guide_url: 'http://192.168.2.2:18498/' } : me;
    draw();
    const page = app.firstElementChild;
    const header = me ? page.childNodes.find((el) => el.className === 'page-head').firstElementChild : page.firstElementChild;
    const end = header.firstElementChild.children.at(-1);
    const [terminal, ...rest] = me ? end.childNodes : [null, ...end.childNodes];
    if (terminal) assert.equal(terminal.getAttribute('aria-label'), english['terminal.label']);
    const [scan, ...dropdowns] = rest;
    assert.equal(end.className, 'topbar-end');
    assert.equal(scan.tagName, 'button');
    assert.equal(scan.getAttribute('aria-label'), english['scanOpen.title']);
    assert.deepEqual(dropdowns.map((el) => el.firstElementChild.className), menus);

    const calls = fetch.mock.callCount();
    dispatch(scan, 'click');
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
