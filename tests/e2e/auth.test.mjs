import { signIn, q } from './harness.mjs';

export const area = {
  name: 'auth',
  needs: [],
  async run(h) {
    const { user, password } = h.opts;
    const a = h.a = await h.newPage();
    await a.until("!!document.querySelector('form.login')", 'login form');
    await a.eval("localStorage.setItem('deskway.autofull', '0')");
    await a.shot('login', 1280, 800);
    await signIn(a, { user, password: 'wrong-password' });
    await a.until(`document.querySelector('.error')?.textContent.includes(${q('login.wrong')})`, 'wrong password message');
    h.check('wrong password is rejected', true);

    await signIn(a, { user, password });
    await a.until("!!document.querySelector('.card')", 'computer listed after password sign-in');
    h.check('password sign-in opens the computer list', true);
    await a.until("!!document.querySelector('img[data-thumb]:not([hidden])')", 'thumbnail', 12000);
    h.check('thumbnail arrives', true, `${await a.eval("document.querySelector('img[data-thumb]').naturalWidth")}px wide`);
    h.hostId = await a.v('d.devices()[0].id');
  },
};
