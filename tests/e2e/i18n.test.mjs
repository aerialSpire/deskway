// Languages (docs/i18n.md, web/static/js/core/language.js). The first visit's

// choice from the browser's languages, the switchers, and every main screen in each language:

// no keys shown, no words in the other script. Screenshots of each.

import { sleep, LANGS, WEB_TEXTS, clipboardStub, detailPreview, endTransferCard, fakeFileChannel, imageFile, lit, pickLang, returnToPage, sessionCardLayout, transferCard, words } from './harness.mjs';



const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\ufe30-\ufe4f\uff00-\uffef]/gu;

// Characters written differently in the two scripts: one script's never belong on the other's page.

const SIMPLIFIED_ONLY = /[们这个电脑贴设备账号码连断键标传输图发远录开关时线务网络载机动应对级认证为览复盘选择删页锁写读许请验钥无让种两过还没]/g;

const TRADITIONAL_ONLY = /[們這個電腦貼設備帳號碼連斷鍵標傳輸圖發遠錄開關時線務網絡載機動應對級認證為覽複盤選擇刪頁鎖寫讀許請驗鑰無讓種兩過還沒]/g;

// Words the page shows that the person or the computer chose (names), and the language

// switcher, which lists each language in its own name: not the page's own text.

// My devices' rows as laid out now: what is wrong with them, if anything.

const ROWS = `(() => {

  const bad = [];

  const page = document.scrollingElement.scrollWidth <= innerWidth + 1;

  if (!page) bad.push('the page scrolls sideways');

  for (const row of document.querySelectorAll('.list-row, button.list-row')) {

    const r = row.getBoundingClientRect();

    const name = row.querySelector('.list-name :is(.name, .entry-open)');

    const text = row.querySelector('.list-text');

    const line = parseFloat(getComputedStyle(name).lineHeight) || 24;

    if (name.getBoundingClientRect().height > line * 1.5) bad.push('name on several lines: ' + name.textContent);

    if (name.scrollWidth > name.clientWidth + 1 && getComputedStyle(name).textOverflow !== 'ellipsis') bad.push('name cut without …');

    if (text.getBoundingClientRect().width < 120) bad.push('name squeezed to ' + Math.round(text.getBoundingClientRect().width) + 'px');

    for (const e of row.querySelectorAll('.list-sub .tag, .list-end .btn')) {

      const b = e.getBoundingClientRect();

      if (b.width && (b.right > r.right + 0.5 || b.left < r.left - 0.5)) bad.push('out of its row: ' + (e.textContent || e.className).trim().slice(0, 30));

    }

  }

  return { ok: !bad.length, bad };

})()`;



const OVERFLOW = `(() => {

  const bad = [];

  if (document.scrollingElement.scrollWidth > innerWidth + 1) bad.push('the page scrolls sideways');

  for (const el of document.querySelectorAll('.lead, .setting-row, .ai-now, .ai-computers .list-row, .callout, .menu-item')) {

    if (el.getClientRects().length && el.scrollWidth > el.clientWidth + 1) bad.push(el.className + ': ' + el.textContent);

  }

  return bad;

})()`;



// The AI activity as laid out now: what is wrong with it, if anything.

const AUDIT = `(() => {

  const bad = [];

  if (document.scrollingElement.scrollWidth > innerWidth + 1) bad.push('the page scrolls sideways');

  const box = document.querySelector('.audit').getBoundingClientRect();

  for (const e of document.querySelectorAll('.audit-filters > *, .audit > .btn, .audit h3')) {

    const b = e.getBoundingClientRect();

    if (b.right > box.right + 0.5 || b.left < box.left - 0.5) bad.push('out of the section: ' + (e.textContent || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 30));

  }

  const results = [...document.querySelectorAll('.audit .audit-call .col-result')].map((c) => c.textContent);

  if (results.some((t) => /^[a-z_]+$/.test(t))) bad.push('a result shown as a code: ' + results.join(', '));

  // One scroll, the page's: nothing in the section is wider than it.

  for (const e of document.querySelectorAll('.audit-list, .audit-call, .audit-line, .audit-detail')) if (e.scrollWidth > e.clientWidth + 1) bad.push('wider than its place: ' + e.className);

  for (const line of document.querySelectorAll('.audit .audit-call .audit-line')) {

    const b = line.getBoundingClientRect();

    if (b.right > box.right + 0.5 || b.left < box.left - 0.5) bad.push('a call out of the section');

  }

  return { ok: !bad.length, bad };

})()`;



// A device's ⋯ is named after the device ("Manage “Windows PC · Chrome”"); its words are

// checked on the computers' cards, where the name is the test computer's.

const DATA = '.menu-item[lang], .list-name > .name, .entry-open, .list-end .more, .card-open, .tool-name-text, .menu-head, .app-bar-account, [data-page="detail"] .heading h1';
const pageWords = `(() => {

  const skip = ${JSON.stringify(DATA)};

  const parts = [];

  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

  for (let n; (n = walk.nextNode());) {

    const e = n.parentElement;

    if (!e || e.closest(skip) || e.closest('script, style, textarea')) continue;

    if (!e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') continue;

    if (n.textContent.trim()) parts.push(n.textContent.trim());

  }

  for (const e of document.querySelectorAll('[aria-label], [title], [placeholder], [data-drop], [data-hint]')) {

    if (e.closest(skip)) continue;

    for (const a of ['aria-label', 'title', 'placeholder', 'data-drop', 'data-hint']) if (e.getAttribute(a)) parts.push(e.getAttribute(a));

  }

  return parts.join('\\n');

})()`;



export const area = {

  name: 'i18n',

  needs: ['auth'],

  async run(h) {

    const cats = WEB_TEXTS;

    const tr = (l, key) => cats[l][key];

    const catalogKeys = Object.keys(cats.en);

    // What is wrong with the words on the page for `lang`: a key shown instead of its text, or

    // the wrong script. `expect`: words that must be there.

    const wordProblems = async (p, lang, expect = []) => {

      const text = await p.eval(pageWords);

      const out = [];

      const raw = text.match(/\b[a-z]+\.[a-z_.]+\b/g);

      if (raw) out.push(`raw keys: ${[...new Set(raw)].join(' ')}`);

      const keysShown = catalogKeys.filter((k) => text.includes(k));

      if (keysShown.length) out.push(`keys: ${keysShown.join(' ')}`);

      const cjk = text.match(CJK);

      // Chinese and Japanese pages are written in CJK script (Japanese with kana); the others have none.
      const written = lang === 'ja' || lang.startsWith('zh');
      if (!written && cjk) out.push(`CJK script on a ${lang} page: ${[...new Set(cjk)].join('')}`);

      if (written && !cjk) out.push('no CJK script at all');

      if (lang === 'ja' && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) out.push('no kana on a Japanese page');

      const wrong = text.match(lang === 'zh-Hant' ? SIMPLIFIED_ONLY : lang === 'zh-Hans' ? TRADITIONAL_ONLY : null);

      if (wrong) out.push(`other script: ${[...new Set(wrong)].join('')}`);

      for (const w of expect) if (!text.includes(w)) out.push(`missing ${JSON.stringify(w)}`);

      return out;

    };

    const checkWords = async (p, lang, where, expect) => {

      const problems = await wordProblems(p, lang, expect);

      h.check(`${lang}: ${where} shows its own words only, in the right script`, !problems.length, problems.join('; ').slice(0, 400));

    };



    const checkCard = async (p, lang, card, state, expect) => {

      for (const [w, height] of [[390, 844], [320, 640]]) {

        await p.metrics(w, height, true);

        const { ok, detail } = await sessionCardLayout(p, card);

        h.check(`${lang}: ${state} fits in one line at ${w}px`, ok, detail);

        await checkWords(p, lang, `${state} at ${w}px`, expect);

      }

    };



    // Language is a group of the account menu at the end of the app bar (a globe when signed out): each language in its
    // own name, the current one checked, the menu named by the button's state.
    const checkSwitcher = async (p, lang, where) => {
      h.check(`${lang}: ${where} has the language group in the account menu, the current language checked`, await p.eval(`(() => {
        const end = document.querySelector('.app-bar .app-bar-end');
        const button = end?.querySelector('.app-bar-account');
        if (!button?.matches('button.btn.icon') || !button.querySelector('svg') || button.textContent.trim()) return false;
        button.click();
        const menu = button.nextElementSibling;
        if (menu.querySelector('[lang]')) return false;
        menu.querySelector('[aria-haspopup=menu]').click();
        const languages = [...document.querySelectorAll('.app-bar-account ~ .menu:popover-open [role=menuitemradio][lang]')];
        const checked = languages.filter((item) => item.getAttribute('aria-checked') === 'true').map((item) => item.lang);
        button.click();
        return document.querySelectorAll('.app-bar-account').length === 1 && languages.length === ${LANGS.length}
          && JSON.stringify(checked) === JSON.stringify([${JSON.stringify(lang)}]);
      })()`));
    };



    // A browser seen for the first time picks from its languages; nothing is stored yet.

    const freshPage = async (languages) => {

      const p = await h.contextPage({ lang: null });

      await p.send('Emulation.setLocaleOverride', { locale: languages[0].replace(/-/g, '_') });

      await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'languages', { get: () => Object.freeze(${JSON.stringify(languages)}) }); Object.defineProperty(Navigator.prototype, 'language', { get: () => ${JSON.stringify(languages[0])} });` });

      await p.send('Page.navigate', { url: h.opts.url });

      await p.until(`!!document.querySelector('form.login') && !!document.querySelector('.heading h1')`, `sign-in page for ${languages}`);

      return p;

    };

    const checkedLanguage = (p) => p.eval(`(() => {
      const button = document.querySelector('.app-bar-account');
      button.click();
      button.nextElementSibling.querySelector('[aria-haspopup=menu]').click();
      const selected = document.querySelector('.app-bar-account ~ .menu:popover-open [role=menuitemradio][lang][aria-checked=true]')?.lang;
      button.click();
      return selected;
    })()`);
    for (const [languages, want] of [[['en-US'], 'en'], [['fr-FR'], 'en'], [['zh-TW'], 'zh-Hant'], [['zh-HK'], 'zh-Hant'], [['zh-MO'], 'zh-Hant'], [['zh-Hant-TW'], 'zh-Hant'], [['zh-CN'], 'zh-Hans'], [['zh', 'en-US'], 'zh-Hans'], [['ja-JP'], 'ja'], [['de-AT'], 'de'], [['es-419'], 'es'], [['pt-PT'], 'pt-BR'], [['fr-FR', 'en-US', 'de'], 'en'], [['fr-FR', 'zh-TW'], 'zh-Hant']]) {

      const p = await freshPage(languages);

      const got = await p.eval(`({ lang: document.documentElement.lang, title: document.querySelector('.heading h1').textContent, stored: localStorage.getItem('deskway.lang') })`);
      got.picked = await checkedLanguage(p);
      h.check(`first visit with languages ${languages.join(', ')}: the sign-in page is in ${want}, and nothing is stored yet`, got.lang === want && got.title === tr(want, 'login.title') && got.picked === want && got.stored === null, JSON.stringify(got));

      await h.dropContext(p);

    }

    {

      const p = await freshPage(['en-US']);

      await p.eval(`document.querySelector('.login input').value = 'someone'`);

      const before = await p.eval(`performance.timeOrigin`);

      await pickLang(p, 'zh-Hant');

      await p.until(`document.querySelector('.heading h1')?.textContent === ${JSON.stringify(tr('zh-Hant', 'login.title'))}`, 'sign-in page switched to zh-Hant', 3000);

      h.check('the switcher on the sign-in page changes the language at once, without reloading, keeping what was typed', await p.eval(`document.documentElement.lang === 'zh-Hant' && localStorage.getItem('deskway.lang') === 'zh-Hant' && document.querySelector('.login input').value === 'someone'`) && await p.eval(`performance.timeOrigin`) === before);

      await p.eval(`location.reload()`);

      await sleep(500);

      await p.until(`!!document.querySelector('form.login') && !!document.querySelector('.heading h1')`, 'sign-in page after reload');

      h.check('the chosen language stays after a reload', await p.eval(`document.documentElement.lang === 'zh-Hant' && document.querySelector('.heading h1').textContent === ${JSON.stringify(tr('zh-Hant', 'login.title'))}`) && await checkedLanguage(p) === 'zh-Hant');
      for (const lang of LANGS) {

        await pickLang(p, lang);

        await p.until(`document.documentElement.lang === ${JSON.stringify(lang)}`, `sign-in page in ${lang}`, 3000);

        const expect = ['login.title', 'login.user', 'login.password'].map((k) => tr(lang, k));

        await checkWords(p, lang, 'the sign-in page', expect);

        await p.shot(`i18n-${lang}-login-wide`, 1440, 900);

        await checkSwitcher(p, lang, 'sign-in on desktop');

        await p.shot(`i18n-${lang}-login-phone`, 390, 844);

        await checkSwitcher(p, lang, 'sign-in on a phone');

      }

      await h.dropContext(p);

    }

    {

      const p = await h.contextPage();

      await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `{

        const fetchPage = window.fetch.bind(window);

        window.fetch = (path, ...args) => path === '/api/me' ? Promise.reject(new Error('unreachable')) : fetchPage(path, ...args);

      }` });

      await p.send('Page.navigate', { url: h.opts.url });

      // The server out of reach is the page's state card.
      const title = `document.querySelector('[data-page=unreachable] .empty h2')?.textContent`;
      await p.until(`${title} === ${JSON.stringify(tr('en', 'unreach.title'))}`, 'unreachable page');

      await checkSwitcher(p, 'en', 'the unreachable page');

      await pickLang(p, 'zh-Hant');

      await p.until(`${title} === ${JSON.stringify(tr('zh-Hant', 'unreach.title'))}`, 'unreachable page switched to zh-Hant');

      await checkSwitcher(p, 'zh-Hant', 'the unreachable page after switching');

      await h.dropContext(p);

    }



    // Signed in: check the pages in each language, at both wide and phone widths.

    const checkLayout = async (p, lang, view) => {

      for (const [width, height] of [[1440, 900], [390, 844]]) {

        await p.metrics(width, height);

        const bad = await p.eval(OVERFLOW);

        h.check(`${lang} ${width}px: ${view} fits and wraps`, !bad.length, bad.join(' | '));

        await p.shot(`i18n-${lang}-${view}-${width}`, width, height);

      }

      await p.metrics(1440, 900);

    };

    await h.freeComputer();

    for (const lang of LANGS) {

      await h.a.eval(`localStorage.setItem('deskway.layout', 'landscape')`);

      const L = await h.newPage(lang);

      await L.until(`!!document.querySelector('.card')`, `${lang}: computer list`);

      h.check(`${lang}: the page says its language (<html lang="${lang}">)`, await L.eval(`document.documentElement.lang`) === lang);

      const counts = await L.v(`({ online: d.devices().filter((x) => x.online).length, total: d.devices().length })`);

      const countIn = (l) => words('list.count', counts, { lang: l });

      const countIs = (l) => `document.querySelector('.home-count')?.textContent === ${JSON.stringify(countIn(l))}`;

      await checkWords(L, lang, 'the computer list', [countIn(lang)]);

      await checkLayout(L, lang, 'home');



      await checkSwitcher(L, lang, 'My computers');

      const listed = JSON.stringify(LANGS.map((l) => `${l}:${tr(lang, `lang.${l}`)}`));

      h.check(`${lang}: the language menu is the page's own menu: every language in its own words, the current one checked`, await L.eval(`(() => {

        const b = document.querySelector('.app-bar-account');
        b.click();

        b.nextElementSibling.querySelector('[aria-haspopup=menu]').click();
        const items = [...document.querySelectorAll('.app-bar-account ~ .menu:popover-open [role=menuitemradio][lang]')];
        const ok = JSON.stringify(items.map((i) => i.lang + ':' + i.querySelector('.menu-item-label').textContent)) === ${JSON.stringify(listed)}
          && items.filter((i) => i.getAttribute('aria-checked') === 'true').map((i) => i.lang).join() === ${JSON.stringify(lang)}

          && !document.querySelector('select');

        b.click();

        return ok;

      })()`));

      if (lang === 'en') {

        // Switched on my computers: shown at once in the new language, and back.

        const before = await L.eval(`performance.timeOrigin`);

        await pickLang(L, 'zh-Hant');
        await L.until(countIs('zh-Hant'), 'the computer count switched to zh-Hant', 3000);

        h.check('the switcher on my computers changes the language at once, without reloading', await L.eval(`document.documentElement.lang === 'zh-Hant' && document.querySelectorAll('.card').length >= 1`) && await L.eval(`performance.timeOrigin`) === before);

        await checkWords(L, 'zh-Hant', 'the computer list, just switched', [countIn('zh-Hant')]);

        await pickLang(L, 'en');
        await L.until(countIs('en'), 'the computer count back in English', 3000);

      }



      await L.eval(`document.querySelector('.app-bar .app-bar-account').click()`);
      await checkWords(L, lang, 'account menu', ['account.title', 'devices.title', 'terminal.settings', 'menu.admin', 'members.title'].map((key) => tr(lang, key)));

      await checkLayout(L, lang, 'account-menu');

      await L.eval(`document.querySelector('.app-bar .app-bar-account').click()`);


      const subpages = [['account', 'account.title'], ['members', 'members.title'], ['mcp-approval', 'mcp.title']];

      if (!await L.v(`d.me().local_mode`)) subpages.push(['relays', 'relays.title']);

      for (const [view, key] of subpages) {

        if (view === 'aiclient') {

          await L.v(`d.show('devices')`);

          await L.until(`!!document.querySelector('button.list-row')`, `${lang}: Add an AI client`);

          await L.eval(`document.querySelector('button.list-row').click()`);

        } else {

          await L.v(`d.show(${JSON.stringify(view)})`);

        }

        await L.until(`document.querySelector('.heading .title-text')?.textContent === ${JSON.stringify(tr(lang, key))}`, `${lang}: ${view}`);

        await checkSwitcher(L, lang, view);

        await checkWords(L, lang, view, [tr(lang, key)]);

        await checkLayout(L, lang, view);

      }



      await L.v(`d.show('devices')`);

      await L.until(`!!document.querySelector('[data-page=devices] [data-page-focus^="computer-"]')`, `${lang}: my devices`);

      // A computer with a long name and AI stopped there keeps its name on one line and its choice in bounds.

      await L.v(`d.serverSays({ type: 'devices', devices: d.devices().map((x) => ({ ...x, name: 'Upstairs study room computer with a very long name', ai: { state: 'stopped', ts: 1 } })) })`);

      await L.until(`document.querySelector('section [data-ai-level]')?.textContent === ${JSON.stringify(tr(lang, 'access.aiIs').replace('{level}', tr(lang, 'access.level.stopped')))}`, `${lang}: AI stopped`);

      for (const [w, hgt] of [[1440, 900], [768, 1024], [390, 844], [320, 640]]) {

        await L.metrics(w, hgt, false, 1);

        await sleep(100);

        const l = await L.eval(ROWS);

        h.check(`${lang} ${w}px: my devices: names on one line ended with …, actions inside their rows, nothing scrolls sideways`, l.ok, JSON.stringify(l));

        if (w === 390 || w === 320) await L.shot(`i18n-${lang}-devices-ai-${w}`, w, hgt);

      }

      await L.metrics(1440, 900);

      await checkWords(L, lang, 'my devices', [tr(lang, 'devices.title')]);

      await checkSwitcher(L, lang, 'My devices');

      if (lang === 'en') {

        await pickLang(L, 'zh-Hant');

        await L.until(`document.querySelector('.heading .title-text')?.textContent === ${JSON.stringify(tr('zh-Hant', 'devices.title'))}`, 'My devices switched to zh-Hant');

        await checkSwitcher(L, 'zh-Hant', 'My devices after switching');

        await pickLang(L, 'en');

        await L.until(`document.querySelector('.heading .title-text')?.textContent === ${JSON.stringify(tr('en', 'devices.title'))}`, 'My devices back in English');

      }

      await L.shot(`i18n-${lang}-devices-wide`, 1440, 900);

      await L.metrics(390, 844, false, 1);

      await L.eval(`scrollTo(0, document.documentElement.scrollHeight)`);

      await L.shot(`i18n-${lang}-devices-phone-end`, 390, 844);

      await L.eval(`scrollTo(0, 0)`);

      await L.metrics(1440, 900);



      await L.eval(`document.querySelector('.list button.list-row').click()`);

      await L.until(`!!document.querySelector('[data-ai-mode="local"] .card-open')`, `${lang}: Add an AI client`);

      await checkSwitcher(L, lang, 'Add an AI client');

      await checkWords(L, lang, 'Add an AI client', [tr(lang, 'aiclient.scopeTitle'), tr(lang, 'aiclient.scopeText')]);

      await L.eval(`document.querySelector('[data-ai-mode="local"] .card-open').click()`);

      await checkLayout(L, lang, 'add-ai-client');



      const computer = await h.computer(L);

      await L.v(`d.show('detail', ${JSON.stringify(computer.id)})`);

      await L.until(detailPreview(computer.displays ?? []).ready, `${lang}: the computer's preview`);

      await checkSwitcher(L, lang, 'a computer’s detail page');

      await checkWords(L, lang, 'a computer', [tr(lang, 'detail.hint')]);

      await checkLayout(L, lang, 'detail');

      // The computer's AI record, with a page of calls as a computer answers one.

      await L.v(`d.show('detail', ${JSON.stringify(computer.id)})`);

      await L.until(`!!document.querySelector('.audit')`, `${lang}: the AI record`);

      const call = (i, result) => ({ at: 1795000000 - i * 60, client: 'Claude Code', device: 'c', session: 's', tool: ['run', 'screenshot', 'fs_write'][i % 3], args: '{"command":"npm test -- --watch=false --reporter=verbose"}', result, detail: '', ms: 1200 });

      const calls = lit([call(0, 'ok'), call(1, 'running'), call(2, 'elevation_unavailable')]);

      await L.v(`d.interceptSignals((m) => m.type === 'audit' ? { ...m, page: { calls: ${calls}, total: 180, clients: ['Claude Code', 'Cursor'], tools: ['fs_write', 'run', 'screenshot'] } } : m)`);

      await L.eval(`document.querySelector('.audit .heading-toggle').click()`);

      await L.until(`document.querySelectorAll('.audit .audit-call').length === 3`, `${lang}: the AI activity`);

      // The failed one open: its details in place.

      await L.eval(`document.querySelectorAll('.audit .audit-call .audit-line')[2].click()`);

      await L.until(`!!document.querySelector('.audit-call.open .audit-detail')`, `${lang}: a call opened`);

      for (const [w, hgt] of [[1440, 900], [768, 1024], [390, 844], [320, 640]]) {

        await L.metrics(w, hgt, false, 1);

        await sleep(100);

        await L.eval(`document.querySelector('.audit').scrollIntoView()`);

        const l = await L.eval(AUDIT);

        h.check(`${lang} ${w}px: the AI activity: filters, calls, details and pages inside it, results in words, nothing scrolls sideways`, l.ok, JSON.stringify(l));

        await L.shot(`i18n-${lang}-audit-${w}`, w, hgt);

      }

      await L.eval(`scrollTo(0, 0)`);

      await L.metrics(1440, 900);



      await L.v(`d.interceptSignals(null)`);

      // A session. This computer's clipboard is stubbed; nothing of it is read.

      await L.until(`d.devices()[0] && !d.devices()[0].controller`, `${lang}: the computer is free`, 30000);

      await clipboardStub(L);

      await h.sessionOn(L);

      // In landscape the desktop stands under the one app bar, its language in the account menu as on every page.
      h.check(`${lang}: a remote session keeps the one app bar above it`, await L.eval(`document.querySelectorAll('.app-bar').length === 1 && !document.querySelector('.app-bar').hidden`));

      const remoteCopy = { t: 'cb', gen: 1, owner: 'host', formats: [{ kind: 'files', items: [{ n: 'Q3 Report.PDF', s: 40000 }, { n: 'Notes.TXT', s: 10 }] }] };

      // Keep clipboard announcements in the test before simulating the host's sharing state.

      await L.v(`(s.record(), s.fromHost({ t: 'clipshare', on: true }), s.fromHost(${lit(remoteCopy)}))`);

      await L.v(`s.togglePanel('clip')`);

      await sleep(350);

      await checkWords(L, lang, 'a desktop: notes and the clipboard panel', [tr(lang, 'clip.take'), tr(lang, 'clip.sendFiles')]);

      await L.shot(`i18n-${lang}-clipboard-wide`, 1440, 900);

      await L.shot(`i18n-${lang}-clipboard-phone`, 390, 844);

      await L.metrics(1440, 900);

      await L.v(`s.togglePanel('clip')`);

      await L.v(`(s.keyboard(true), document.querySelector('.kb-tip').hidden = false, s.el.padBtn && s.mousePad(true))`);

      await checkWords(L, lang, 'a session: keyboard and mouse panel', [tr(lang, 'kb.ime'), tr(lang, 'kb.imeTip'), tr(lang, 'kb.key.Space')]);

      await L.shot(`i18n-${lang}-keyboard-wide`, 1440, 900);

      await L.shot(`i18n-${lang}-keyboard-phone`, 390, 844);

      await L.metrics(1440, 900);

      await L.v(`(document.querySelector('.kb-tip').hidden = true, s.keyboard(false), s.el.mousePad && s.mousePad(false))`);

      // A transfer card: two files under way with one more waiting, on a channel that never

      // answers; then one refused for its size.

      await transferCard(h, L, lang, '(1440 wide)');

      await checkWords(L, lang, 'a session: a transfer under way', [tr(lang, 'xfer.cancel')]);

      await L.shot(`i18n-${lang}-transfer-wide`, 1440, 900);

      await L.metrics(1440, 900);

      await endTransferCard(L);



      // Exercise each card at both narrow widths, using the live card and simulated replies: in the portrait
      // layout, as a phone has it, where the desktop has the whole width of the window.
      await L.v(`s.leave()`);
      await L.eval(`localStorage.setItem('deskway.layout', 'portrait')`);
      await L.send('Page.navigate', { url: h.opts.url });
      await L.until(`document.documentElement.dataset.layout === 'portrait' && d?.devices().length > 0`, `${lang}: the portrait layout`);
      await clipboardStub(L);
      await h.sessionOn(L);
      await L.v(`s.record()`);

      const inLang = (key, params) => words(key, params, { lang });

      const paste = inLang('clip.paste');

      const xferCard = (state, ...expect) => checkCard(L, lang, 'xferCard', state, expect);

      const clipCard = (state, ...expect) => checkCard(L, lang, 'clipNote', state, expect);

      await transferCard(h, L, lang, '(before the narrow checks)');

      await xferCard('upload progress', inLang('xfer.cancel'));

      await endTransferCard(L);

      await L.v(`s.sendFiles([new File([new Uint8Array(26 << 20)], 'Big.BIN')])`);

      await xferCard('refused upload', inLang('xfer.tooBig'));

      await L.v(`s.dismissTransfer()`);

      await fakeFileChannel(L);

      for (const [file, label] of [[`new File(['report'], 'Report.TXT')`, inLang('xfer.filesSent', { n: 1 })], [`await ${imageFile()}`, inLang('xfer.imagePlaced')]]) {

        await L.v(`s.sendFiles([${file}])`);

        await L.until(`s.el.xferCard?.matches('[data-status=done]')`, 'completed upload');

        await xferCard('completed upload', label, paste);

        await L.v(`s.dismissTransfer()`);

      }



      await L.v(`(s.clearRecorded(), s.fromHost({ t: 'clipshare', on: false }), window.__clip.items = [['text/plain', 'Meeting moved to Thursday 3pm']], s.fromHost({ t: 'clipshare', on: true }))`);

      const acknowledge = async (gen) => {

        await L.until(`s.recorded().some((e) => e.t === 'cb')`, 'clipboard announcement');

        await L.v(`(() => {

          const { id, formats } = s.recorded().find((e) => e.t === 'cb');

          s.fromHost({ t: 'cb', gen: ${lit(gen)}, owner: 'browser', formats, id });

        })()`);

        await L.until(`s.info().clip.gen === ${lit(gen)}`, 'acknowledged clipboard');

      };

      await acknowledge(1);

      await L.v(`s.togglePanel('clip')`);
      await checkWords(L, lang, 'clipboard panel paste', [inLang('clip.preview', { text: 'Mee••••3pm' }), inLang('clip.pasteRemote')]);
      await L.v(`s.togglePanel('clip')`);

      await L.v(`(s.clearRecorded(), window.__clip.items = [['image/png', await ${imageFile('image/png', 1170, 2532)}]], s.checkClipboard())`);

      await acknowledge(2);

      await clipCard('picture offer', inLang('clip.image', { size: '1170×2532' }), paste);



      await L.v(`(window.__files.silent = true, s.fromHost({ t: 'cbreq', gen: 2, format: 'image', id: 'layout-paste' }))`);

      await L.until(`s.el.clipNote?.textContent.includes(${JSON.stringify(inLang('clip.pasting'))})`, 'paste progress');

      await clipCard('paste progress', inLang('clip.pasting'));

      await L.v(`s.el.clipNote.querySelector('.btn').click()`);

      await L.v(`(s.fromHost({ t: 'cb', gen: 3, owner: 'host', formats: [{ kind: 'files', items: [{ n: 'Report.PDF', s: 40000 }] }] }), s.takeFromRemote())`);

      const taking = inLang('clip.taking', { name: 'Report.PDF' });

      await L.until(`s.el.clipNote?.textContent.includes(${JSON.stringify(taking)})`, 'fetch progress');

      await clipCard('fetch progress', taking);

      await L.v(`(s.el.clipNote.querySelector('.btn').click(), window.__clip.deny = true, s.checkClipboard())`);

      await returnToPage(L, h.a);



      await L.until(`s.el.clipNote?.textContent.includes(${JSON.stringify(inLang('clip.content'))})`, 'gesture-only clipboard offer');

      await clipCard('gesture-only offer', inLang('clip.content'), paste);

      await L.v(`s.el.clipNote.querySelector('.btn.primary').click()`);

      await L.until(`s.el.clipNote?.matches('.bad')`, 'clipboard retry offer');

      await clipCard('clipboard retry', inLang('clip.notRead'), inLang('common.retry'));

      await L.v(`(s.fromHost({ t: 'clipshare', on: false }), s.useFileChannel(null), s.stopRecording())`);



      await L.v(`s.leave()`);

      await L.until(`d.view() !== 'terminals' && !s`, `${lang}: left the session`);

      await h.closePage(L);

    }

    // The pages above share this browser's storage: back to the language the other checks read.

    await h.a.eval(`(localStorage.setItem('deskway.lang', 'en'), localStorage.setItem('deskway.layout', 'landscape'))`);

  },

};

