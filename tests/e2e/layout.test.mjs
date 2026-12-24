// Layout of a desktop at a phone's, a tablet's and a wide width, in English, the longest words: the
// AI client named in the bar, the panels under it, sound, then, with something copied waiting, the
// clipboard panel, the keyboard bar and the transfer card. How the bar folds its tools into ⋯ is
// checked in the browser tests (terminal-tool.test.mjs).
import { sleep, transferCard, endTransferCard, q, lit } from './harness.mjs';

const SIZES = [[320, 640, true], [390, 844, true], [768, 1024, true], [900, 700, false], [1024, 768, false], [1440, 900, false]];
// An AI client controlling the computer too: the bar says who, on one line. Every list the server
// sends from then on says so, or the next real one would take it away.
const AI_NAME = 'Claude Code with a long device name';
const AI_ON = `(d.interceptSignals((m) => m.type === 'devices' ? { ...m, devices: m.devices.map((x) => ({ ...x, ai: { state: 'on', admin: false, ts: 1, sessions: ${lit([{ name: AI_NAME, since: 1 }])} } })) } : m),
  d.serverSays({ type: 'devices', devices: d.devices() }))`;
const AI_LINE = `(() => { const a = document.querySelector('.desktop-ai'); return !!a && !a.hidden && a.textContent.includes('${AI_NAME}') && getComputedStyle(a).whiteSpace === 'nowrap' && a.scrollHeight <= a.clientHeight + 1; })()`;

export const area = {
  name: 'layout',
  needs: ['auth'],
  async run(h) {
    const b = await h.secondPage();
    await h.freeComputer(b);
    await h.sessionOn(b);
    await b.v(AI_ON);
    await b.metrics(1440, 900);
    // An AI client working there: said once over the picture, and in the bar.
    h.check('an AI client starting to control it is said over the picture', await b.eval(`[...document.querySelectorAll('.note-card')].some((n) => n.textContent.includes('${AI_NAME}'))`));
    for (const [w, hgt, mobile] of SIZES) {
      await b.metrics(w, hgt, mobile);
      await sleep(350);
      const portrait = await b.eval(`matchMedia('(orientation: portrait)').matches`);
      if (!portrait) h.check(`bar at ${w}×${hgt}: the AI client named on one line`, await b.eval(AI_LINE));
      await b.shot(`desktop-${w}x${hgt}`, w, hgt);
      await b.v(`s.togglePanel('clip')`);
      if (!portrait) h.check(`desktop at ${w}×${hgt}: an open panel starts below the bar`, await b.v(`s.el.panels.getBoundingClientRect().top >= s.el.toolbar.getBoundingClientRect().bottom - 0.5`), await b.v(`JSON.stringify([s.el.panels.getBoundingClientRect().top, s.el.toolbar.getBoundingClientRect().bottom])`));
      await b.v(`s.togglePanel('clip')`);
    }
    await b.metrics(1440, 900);
    await b.v(`(d.interceptSignals(null), s.leave())`);

    // English is the longest: everything must still fit.
    const L = await h.newPage('en', { beforeNavigate: (page) => page.metrics(390, 844, true) });
    await L.until(`!!document.querySelector('.card')`, 'en: computer list');
    await h.freeComputer(L);
    await L.eval(`(() => {
      const play = HTMLMediaElement.prototype.play;
      window.soundPlayback = { blocked: true, attempts: 0 };
      HTMLMediaElement.prototype.play = function () {
        if (this.tagName !== 'AUDIO') return play.call(this);
        window.soundPlayback.attempts++;
        return window.soundPlayback.blocked
          ? Promise.reject(new DOMException('Playback blocked', 'NotAllowedError')) : Promise.resolve();
      };
    })()`);
    await h.sessionOn(L);
    const sound = `s.el.soundBtn`;
    const paused = `${sound}.getAttribute('aria-label') === ${q('tb.soundPaused')}`;
    // Playing is the usual state and has no dot; only the browser's block has one.
    const playing = `${sound}.getAttribute('aria-label') === ${q('tb.soundOn')} && !${sound}.querySelector('.dot')`;
    const card = `[...s.el.stack.querySelectorAll('.note-card')].find((e) => e.querySelector('.x-name')?.textContent === ${q('sound.paused')})`;
    if (await L.v(`s.info().caps.includes('audio')`)) {
      await L.until(`(${paused}) && !!(${card})`, 'autoplay rejection shows the sound card');
      h.check('sound is offered and stays on when autoplay is blocked', await L.v(`
        !${sound}.hidden
        && ${sound}.getAttribute('aria-pressed') === 'true' && !!${sound}.querySelector('.dot.warn')`));
      await L.v(`(${card}).querySelector('.btn[aria-label]').click()`);
      await sleep(150);
      h.check('closing the autoplay card keeps the warning and does not retry', await L.v(`
        !(${card}) && (${paused}) && window.soundPlayback.attempts === 1`));
      await L.v(`(window.soundPlayback.blocked = false, ${sound}.click())`);
      await L.until(playing, 'pressing Sound resumes blocked sound');
      for (const gesture of [
        `s.el.stage.querySelector('.desktop-surface').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }))`,
        `s.el.stage.querySelector('.desktop-surface').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }))`,
        `(${card}).querySelector('.btn.primary').click()`,
      ]) {
        await L.v(`${sound}.click()`);
        h.check('Sound turns sound off and saves the browser setting', await L.v(`
          localStorage.getItem('deskway.sound') === '0' && ${sound}.getAttribute('aria-pressed') === 'false'
          && !${sound}.querySelector('.dot')`));
        await L.v(`(window.soundPlayback.blocked = true, ${sound}.click())`);
        await L.until(`(${paused}) && !!(${card})`, 'autoplay remains blocked until a gesture');
        await L.v(`window.soundPlayback.blocked = false`);
        await L.v(gesture);
        await L.until(`(${playing}) && !(${card})`, 'gesture starts sound and clears the card');
      }
      h.check('Sound, a screen press and Play each retry blocked autoplay', true);
    } else {
      h.skip('autoplay sound card', 'host did not offer desktop audio');
    }
    await L.v(AI_ON);
    await L.v(`(s.fromHost({ t: 'clipshare', on: true }), s.fromHost({ t: 'cb', gen: 1, owner: 'host', formats: [{ kind: 'files', items: [{ n: 'Q3 Report.PDF', s: 40000 }, { n: 'Notes.TXT', s: 10 }] }] }))`);
    for (const [w, hgt, mobile] of SIZES) {
      await L.metrics(w, hgt, mobile);
      await sleep(350);
      h.check(`en at ${w}: the page does not scroll sideways`, await L.eval('document.scrollingElement.scrollWidth <= innerWidth'));
      await L.shot(`i18n-en-desktop-${w}`, w, hgt);
      await L.metrics(w, hgt, mobile);
      await L.v(`s.togglePanel('clip')`);
      const clip = await L.eval(`(() => {
        const p = document.querySelector('.panel.clip').getBoundingClientRect();
        // A switch has no words to cut off, and a press area reaching past it.
        const cut = (b) => !b.matches('.switch') && b.scrollWidth > b.clientWidth + 1;
        const bad = [...document.querySelectorAll('.panel.clip button')].filter((b) => { const r = b.getBoundingClientRect(); return cut(b) || r.left < p.left - 0.5 || r.right > p.right + 0.5; }).map((b) => b.textContent || b.getAttribute('aria-label'));
        return { inside: p.left >= 0 && p.right <= innerWidth, bad };
      })()`);
      h.check(`en, clipboard panel at ${w}: inside the window, no button cut off`, clip.inside && !clip.bad.length, JSON.stringify(clip));
      await L.v(`s.togglePanel('clip')`);
      await L.v(`(s.keyboard(true), document.querySelector('.kb-tip').hidden = false)`);
      const kb = await L.eval(`(() => {
        const bar = document.querySelector('.kb-bar'), ime = bar.querySelector('.kb-ime'), tip = bar.querySelector('.kb-tip');
        const parts = [bar.querySelector('.kb-ime-wrap'), bar.querySelector('.kb-hide')].map((e) => e.getBoundingClientRect());
        const overlap = parts.some((a, i) => parts.some((b, j) => j > i && a.left < b.right - 0.5 && b.left < a.right - 0.5));
        const t = tip.getBoundingClientRect(), b = bar.getBoundingClientRect();
        return { ime: ime.scrollWidth <= ime.clientWidth + 1, overlap, tip: t.left >= 0 && t.right <= innerWidth && t.top >= 0, inBar: parts.every((r) => r.left >= b.left - 0.5 && r.right <= b.right + 0.5) };
      })()`);
      h.check(`en, keyboard bar at ${w}: "Input method", its tip and Hide keyboard fit, nothing overlapping`, kb.ime && !kb.overlap && kb.tip && kb.inBar, JSON.stringify(kb));
      await L.shot(`i18n-en-keyboard-${w}`, w, hgt);
      await L.metrics(w, hgt, mobile);
      await L.v(`(document.querySelector('.kb-tip').hidden = true, s.keyboard(false))`);
      await transferCard(h, L, 'en', `(${w} wide)`);
      await endTransferCard(L);
    }
    await L.metrics(1440, 900);
    await L.v(`s.leave()`);
    await L.until(`d.view() !== 'terminals' && !s`, 'en: left the desktop');
    await h.closePage(L);
    // The English page shares this browser's storage: back to the language the other checks read.
    await h.a.eval(`localStorage.setItem('deskway.lang', 'en')`);
  },
};
