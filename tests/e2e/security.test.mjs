// An answer with a modified computer-key MAC is refused before the browser applies it.
import { NOTICE_TITLE, atStart, SCREENS, TAKE_OVER, lit, q } from './harness.mjs';

export const area = {
  name: 'security',
  needs: ['auth'],
  async run(h) {
    await h.freeComputer(h.a);
    // A page of its own: it has no link to the computer yet, so its first answer is the modified one.
    const p = await h.newPage('en', { beforeNavigate: (page) => atStart(page, `d.interceptSignals((m) => {
      if (m.type !== 'answer' || !m.auth || !m.auth.sig) return m;
      window.__forged = (window.__forged || 0) + 1;
      const sig = Uint8Array.from(atob(m.auth.sig.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      sig[7] ^= 1;
      return { ...m, auth: { ...m.auth, sig: btoa(String.fromCharCode(...sig)) } };
    })`) });
    await p.until(`d?.devices().some((x) => x.id === ${lit(h.hostId)} && x.online)`, 'the computer listed');
    await p.v(`d.show('detail', ${lit(h.hostId)})`);
    await p.until(SCREENS, 'detail page before answer proof test');
    await p.eval(TAKE_OVER);
    await p.until(`(${NOTICE_TITLE}) === ${q('session.forged')}`, 'bad answer proof warning').catch(async (e) => {
      console.log(`      answers forged: ${await p.eval('window.__forged')}, stats: ${JSON.stringify(await p.v('s && s.stats()'))}`);
      throw e;
    });
    // One or two: the computer answers again when the offer is repeated.
    const seen = await p.v(`({ forged: window.__forged, session: s?.info() ?? null })`);
    h.check('an answer with a modified MAC is refused', seen.forged > 0 && !seen.session, JSON.stringify(seen));
    await h.closePage(p);
    await h.sessionOn(h.a);
    h.check('with a valid answer MAC it connects', true);
    await h.a.v(`s.leave()`);
  },
};
