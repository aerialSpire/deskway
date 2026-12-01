import { signIn, lit, q, SCREENS, TAKE_OVER, t } from './harness.mjs';

export const area = {
  name: 'devices',
  needs: ['auth'],
  async run(h) {
    const { url, user, password } = h.opts;
    const owner = h.a;
    const other = await h.contextPage();
    await other.send('Page.navigate', { url });
    await other.until("!!document.querySelector('form.login')", 'separate browser login');
    await signIn(other, { user, password });
    await other.until("!!document.querySelector('.card')", 'the second browser signs in');
    const id = await other.eval("fetch('/api/me').then((res) => res.json()).then((me) => me.login_id)");
    const removed = await owner.eval(`fetch('/api/browsers/' + ${lit(id)}, { method: 'DELETE' }).then((res) => res.status)`);
    h.check('the owner removes a single browser login', removed === 204, String(removed));
    await other.until("!!document.querySelector('form.login')", 'removed browser is signed out');
    h.check('the first browser stays signed in', await owner.eval("fetch('/api/me').then((res) => res.ok)"));
    await signIn(other, { user, password });
    await other.until("!!document.querySelector('.card')", 'the second browser signs in again');

    const rotated = 'New-' + Date.now().toString(36) + '-password1';
    async function change(before, after) {
      await owner.v("d.show('account')");
      await owner.clickText('.page button', t('common.change'), { exact: true });
      if (!await owner.eval("!!document.querySelector('.dialog input[type=password]')")) {
        await owner.clickText('.dialog button', t('common.cancel'), { exact: true });
        await owner.eval("[...document.querySelectorAll('.page .setting-list button')].at(-1).click()");
      }
      await owner.until(`document.querySelector('.dialog h2')?.textContent === ${q('pw.title')}`, 'password dialog');
      await owner.eval(`(() => {
        const [old, next, again] = document.querySelectorAll('.dialog input');
        old.value = ${lit(before)};
        next.value = again.value = ${lit(after)};
        document.querySelector('.dialog button[type=submit]').click();
      })()`);
      await owner.until(`document.querySelector('.login .error')?.textContent === ${q('pw.signedOut')}`, 'password change signs out its page');
    }
    await other.send('Page.navigate', { url: url + '/?mcp=consent-fixture' });
    await other.until("d?.view() === 'mcp-approval' && d.socketOpen()", 'the MCP consent page connects to signaling');
    await change(password, rotated);
    await other.until(`[...document.querySelectorAll('.login .error')].some((el) => el.textContent === ${q('pw.signedOut')})`,
      'password change signs out the MCP consent page');
    h.check('password change signs out both browsers, including MCP consent', true);
    await signIn(owner, { user, password: rotated });
    await owner.until("!!document.querySelector('.card')", 'updated password signs in');
    await h.freeComputer(owner);
    await owner.eval(`document.querySelector('.card-open').click()`);
    await owner.until(SCREENS, 'computer details after changing the password');
    await owner.eval(TAKE_OVER);
    await owner.until(`s?.info().state === 'active' && s.info().input === 'open'`, 'a session after computer rekey');
    h.check('the computer accepts the new password’s key without local sign-in', true);
    await h.freeComputer(owner);
    await change(rotated, password);
    await signIn(owner, { user, password });
    await owner.until("!!document.querySelector('.card')", 'original fixture password restored');
    // Later areas need a tab using the replacement login. A tab that existed before
    // the password changed must stay signed out even after the first tab signs back in.
    if (h.b) {
      await h.b.until("!!document.querySelector('form.login')", 'the existing second tab stays signed out');
      await h.closePage(h.b);
      h.b = null;
    }
    await h.closePage(other);
  },
};
