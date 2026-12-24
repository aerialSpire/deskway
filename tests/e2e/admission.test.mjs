import { STARTED, clientModule, lit, signIn } from './harness.mjs';

async function connect(h, page) {
  await page.until(STARTED, 'the signed-in browser sees the computer');
  await h.freeComputer(page);
  await h.sessionOn(page);
}

export const area = {
  name: 'admission',
  needs: [],
  async run(h) {
    const a = h.a ?? await h.newPage();
    if (!h.a) {
      await a.until("!!document.querySelector('form.login')", 'the login form');
      await a.eval("localStorage.setItem('deskway.autofull', '0')");
      await signIn(a, h.opts);
    }
    await a.until(STARTED, 'the computer list');
    const hostId = await a.v('d.devices()[0].id');
    const b = await h.contextPage();
    try {
      await b.send('Page.navigate', { url: h.opts.url });
      await b.until("!!document.querySelector('form.login')", 'second login form');
      await signIn(b, h.opts);
      await b.until(STARTED, 'second browser computer list');

      await connect(h, a);
      const login = await a.eval("fetch('/api/me').then(r => r.json()).then(me => me.login_id)");
      await b.until(`!!d?.devices().find(x => x.id === ${lit(hostId)})?.controller`, 'the Host reports the active session');
      h.check('another login can revoke the active controller', await b.eval(
        `fetch('/api/browsers/' + ${lit(login)}, { method: 'DELETE' }).then(r => r.status === 204)`));
      await a.until("!!document.querySelector('form.login') && !document.querySelector('.session')", 'revocation closes the controller session');
      await b.until(`!d?.devices().find(x => x.id === ${lit(hostId)})?.controller`, 'the Host releases the revoked seat');
      h.check('revocation ends the active session and login', await a.eval("fetch('/api/me').then(r => r.status === 401)"));

      await signIn(a, h.opts);
      await connect(h, a);
      await a.eval(`(() => {
        const fetchNow = window.fetch;
        window.logoutAttempts = 0;
        window.fetch = (path, options) => {
          if (path === '/api/logout' && ++window.logoutAttempts === 1) {
            return Promise.resolve(new Response(null, { status: 503 }));
          }
          return fetchNow(path, options);
        };
        localStorage.removeItem('deskway.login');
      })()`);
      await a.until("!!document.querySelector('form.login') && !document.querySelector('.session')", 'storage loss closes the controller session');
      await b.until(`!d?.devices().find(x => x.id === ${lit(hostId)})?.controller`, 'the Host releases the signed-out seat');
      await a.until("fetch('/api/me').then(r => r.status === 401)", 'the server revokes the signed-out login');
      h.check('storage loss retries a failed scoped logout', await a.eval('window.logoutAttempts >= 2'));

      await signIn(a, h.opts);
      await a.until("!!document.querySelector('.card-open')", 'the replacement login is ready');
      await a.eval(`new Promise((resolve, reject) => {
        const clear = indexedDB.deleteDatabase('deskway-login');
        clear.onerror = () => reject(clear.error);
        clear.onsuccess = () => { resolve(); setTimeout(() => location.reload(), 0); };
      })`);
      await a.until("!!document.querySelector('form.login')", 'reload without saved keys stays signed out');
      h.check('reload revokes the cookie login without its keys', await a.eval("fetch('/api/me').then(r => r.status === 401)"));
      h.check('storage recovery leaves the other login active', await b.eval("fetch('/api/me').then(r => r.ok)"));

      // Hold the roots in the signing-in page while a new tab sees its cookie.
      const provisional = await a.eval(`(async () => {
        const user = ${lit(h.opts.user)};
        const { passwordKeys } = await import(${clientModule('core/host-key.js')});
        const { serverIdentity, withLoginLock } = await import(${clientModule('core/controller-login.js')});
        const params = await fetch('/api/login/salt?' + new URLSearchParams({ user })).then(r => r.json());
        const keys = await passwordKeys(${lit(h.opts.password)}, params.salt, serverIdentity(params));
        const ready = Promise.withResolvers(), release = Promise.withResolvers();
        const saving = withLoginLock(async () => {
          const response = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user, login: keys.login }) });
          const binding = await response.json();
          ready.resolve(binding.login_id);
          await release.promise;
          await (await import(${clientModule('core/login-keys.js')})).loginKeys().save(binding, keys);
        });
        window.finishKeySave = () => { release.resolve(); return saving; };
        return ready.promise;
      })()`);
      const waiting = await h.newPage();
      try {
        h.check('startup leaves an in-progress sign-in alive while it waits for the login lock', await waiting.eval(
          `fetch('/api/me').then(r => r.json()).then(me => me.login_id === ${lit(provisional)})`));
        await a.eval('window.finishKeySave()');
        await waiting.until(STARTED, 'tab can resume once the matching keys have been saved');
        const previous = await a.eval(`(async () => {
          const { signInWithPassword } = await import(${clientModule('core/controller-login.js')});
          window.completedLogin = (await signInWithPassword(${lit(h.opts.user)}, ${lit(h.opts.password)})).binding;
          return window.completedLogin.login_id;
        })()`);
        const replacement = await waiting.eval(`(async () => {
          const { signInWithPassword } = await import(${clientModule('core/controller-login.js')});
          return (await signInWithPassword(${lit(h.opts.user)}, ${lit(h.opts.password)})).binding.login_id;
        })()`);
        await a.eval(`(async () => (await import(${clientModule('pages/login.js')})).start(window.completedLogin))()`);
        await a.until("!!document.querySelector('form.login')", 'the displaced page returns to sign-in');
        h.check('startup cannot bind to a different completed login', previous !== replacement && await a.eval(
          `fetch('/api/me').then(r => r.json()).then(me => me.login_id === ${lit(replacement)})`));
      } finally {
        await h.closePage(waiting);
      }
      await h.dropSecondPage();
      await signIn(a, h.opts);
      await a.until(STARTED, 'the first page signed in again for the areas after this one');
    } finally {
      await h.dropContext(b);
    }
  },
};
