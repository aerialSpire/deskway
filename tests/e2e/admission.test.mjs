import { SCREENS, TAKE_OVER, lit, q, signIn, t } from './harness.mjs';

async function connect(h, page) {
  await page.send('Page.bringToFront');
  await page.until('d?.devices().length > 0', 'the signed-in browser sees the computer');
  await h.freeComputer(page);
  await page.v("d.show('list')");
  await page.until("!!document.querySelector('.card-open')", 'the computer list');
  await page.eval("document.querySelector('.card-open').click()");
  await page.until(SCREENS, 'the screen button');
  await page.eval(TAKE_OVER);
  if (await page.eval(`document.querySelector('.dialog h2')?.textContent === ${q('here.confirmTitle')}`)) {
    await page.clickText('.dialog button', t('here.confirmGo'), { exact: true });
  }
  await page.until(`s?.info().state === 'active' && s.info().connection === 'connected'`, 'an active desktop session', 20000);
}

export const area = {
  name: 'admission',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    const b = await h.contextPage();
    try {
      await b.send('Page.navigate', { url: h.opts.url });
      await b.until("!!document.querySelector('form.login')", 'second login form');
      await signIn(b, h.opts);
      await b.until("!!document.querySelector('.card-open')", 'second browser computer list');

      await connect(h, a);
      const login = await a.eval("fetch('/api/me').then(r => r.json()).then(me => me.login_id)");
      await b.until(`!!d?.devices().find(x => x.id === ${lit(h.hostId)})?.controller`, 'the Host reports the active session');
      h.check('another login can revoke the active controller', await b.eval(
        `fetch('/api/browsers/' + ${lit(login)}, { method: 'DELETE' }).then(r => r.status === 204)`));
      await a.until("!!document.querySelector('form.login') && !document.querySelector('.session')", 'revocation closes the desktop session');
      await b.until(`!d?.devices().find(x => x.id === ${lit(h.hostId)})?.controller`, 'the Host releases the revoked seat');
      h.check('revocation ends the active session and login', await a.eval("fetch('/api/me').then(r => r.status === 401)"));

      await signIn(a, h.opts);
      await connect(h, a);
      await a.eval("localStorage.removeItem('deskway.login')");
      await a.until("!!document.querySelector('form.login') && !document.querySelector('.session')", 'storage loss closes the desktop session');
      await b.until(`!d?.devices().find(x => x.id === ${lit(h.hostId)})?.controller`, 'the Host releases the signed-out seat');
      await a.until("fetch('/api/me').then(r => r.status === 401)", 'the server revokes the signed-out login');
      h.check('storage loss revokes the active login', true);

      // Hold the roots in the signing-in page while a new tab sees its cookie.
      const provisional = await a.eval(`(async () => {
        const user = ${lit(h.opts.user)};
        const { passwordKeys } = await import('/js/host-key.js');
        const { serverIdentity } = await import('/js/controller-login.js');
        const params = await fetch('/api/login/salt?' + new URLSearchParams({ user })).then(r => r.json());
        const keys = await passwordKeys(${lit(h.opts.password)}, params.salt, serverIdentity(params));
        const response = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user, login: keys.login }) });
        const binding = await response.json();
        window.finishKeySave = async () => (await import('/js/login-keys.js')).loginKeys().save(binding, keys);
        return binding.login_id;
      })()`);
      const waiting = await h.newPage();
      try {
        await waiting.until("!!document.querySelector('form.login')", 'tab with a cookie but no saved roots stays at sign-in');
        h.check('a tab without its keys leaves the provisional login alive', await waiting.eval(
          `fetch('/api/me').then(r => r.json()).then(me => me.login_id === ${lit(provisional)})`));
        await a.eval('window.finishKeySave()');
        await waiting.send('Page.reload');
        await waiting.until("!!document.querySelector('.card-open')", 'tab can resume once the matching keys have been saved');
      } finally {
        await h.closePage(waiting);
      }
    } finally {
      await h.dropContext(b);
    }
  },
};
