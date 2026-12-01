// An answer with a modified computer-key MAC is refused before the browser applies it.
import { sleep, SCREENS, TAKE_OVER, t, q } from './harness.mjs';

export const area = {
  name: 'security',
  needs: ['auth'],
  async run(h) {
    const p = h.a;
    await h.freeComputer(p);
    await p.send('Page.bringToFront');
    // The computer needs a moment to let go of the session just left.
    await sleep(2000);
    await p.metrics(1440, 900);
    await p.eval(`document.querySelector('.dialog button')?.click()`);
    await p.v(`d.show('detail', d.devices()[0].id)`);
    await p.until(SCREENS, 'detail page before answer proof test');
    await p.v(`d.interceptSignals((m) => {
      if (m.type !== 'answer' || !m.auth || !m.auth.sig) return m;
      window.__forged = (window.__forged || 0) + 1;
      const sig = Uint8Array.from(atob(m.auth.sig.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      sig[7] ^= 1;
      return { ...m, auth: { ...m.auth, sig: btoa(String.fromCharCode(...sig)) } };
    })`);
    await p.eval(TAKE_OVER);
    await p.until(`document.querySelector('.dialog h2')?.textContent.includes(${q('session.impostorTitle')})`, 'bad answer proof warning').catch(async (e) => {
      console.log(`      answers forged: ${await p.eval('window.__forged')}, stats: ${JSON.stringify(await p.v('s && s.stats()'))}`);
      throw e;
    });
    h.check('an answer with a modified MAC is refused', await p.eval(`document.querySelector('.dialog').textContent.includes(${q('session.forged')}) && !document.querySelector('.session')`));
    await p.clickText('.dialog button', t('common.gotIt'));
    await p.v(`d.interceptSignals(null)`);
    await p.eval(TAKE_OVER);
    await p.until(`!!s && s.info().connection === 'connected'`, 'connects again with the real key');
    h.check('with a valid answer MAC it connects again', true);
    await p.v(`s.leave()`);
  },
};
