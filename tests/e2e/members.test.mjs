// The admin creates a member and copies the invitation. The member opens it in a separate
// browser and chooses a password. Removing the member signs out that browser.
import { LANGS, openSetup, submitSetup, pickLang, t, q, fixed, lit, words } from './harness.mjs';

// The admin's menu under its name, opened; true if it lists `label`.
const menuHas = async (p, label) => {
  await p.eval(`document.querySelector('.app-bar-account').click()`);
  const has = await p.eval(`[...document.querySelectorAll('.menu-item')].some((e) => e.textContent === ${lit(label)})`);
  await p.eval(`document.querySelector('.app-bar-account').click()`);
  return has;
};

export const area = {
  name: 'members',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    const member = `e2e-${Date.now().toString(36)}`;
    const display = '小成员';
    const memberRow = `document.querySelector(${lit(`[data-member="${member}"]`)})`;

    // ---- the admin creates a member ----
    await a.v(`d.show('list')`);
    h.check('the admin\'s menu has Members', await menuHas(a, t('members.title')));
    await a.eval(`document.querySelector('.app-bar-account').click()`);
    await a.clickText('.menu-item', t('members.title'), { exact: true });
    await a.until(`document.querySelector('.page[data-page="members"] h1')?.textContent.includes(${q('members.title')})`, 'members page');
    await a.until(`!!document.querySelector('.page[data-page="members"] .btn.primary')`, 'members loaded');
    await a.shot('members', 1440, 900);
    await a.clickText('.page button', t('members.create'), { exact: true });
    await a.until(`document.querySelector('.dialog h2')?.textContent === ${q('members.createTitle')}`, 'create dialog');
    await a.eval(`(() => { const [n, d] = document.querySelectorAll('.dialog input'); n.value = ${lit(member)}; d.value = ${lit(display)}; document.querySelector('.dialog button[type="submit"]').click(); })()`);
    await a.until(`document.querySelector('.dialog h2')?.textContent === ${q('members.createdTitle')}`, 'created: invitation dialog');
    // The one "Copy", with this device's clipboard watched instead of written.
    await a.eval(`(() => { window.__copied = []; navigator.clipboard.writeText = async (t) => { window.__copied.push(t); }; })()`);
    await a.clickText('.dialog button', t('members.copy'), { exact: true });
    await a.until(`window.__copied.length === 1`, 'copied');
    const copied = await a.eval(`window.__copied[0]`);
    const link = copied.match(/https?:\/\/\S+/)?.[0];
    h.check('the message includes the invitation and account name', Boolean(link?.includes('/setup#c=') && copied === t('members.message', { link, name: member })));
    await a.clickText('.dialog button', t('common.gotIt'));
    await a.until(`!!${memberRow}`, 'the member is listed');
    h.check('the member is listed with its display name and no computers', await a.eval(`${memberRow}.textContent.includes(${lit(display)}) && ${memberRow}.textContent.includes(${q('members.computers', { n: 0 })})`));

    // ---- the member signs in on a device of its own ----
    const m = await h.contextPage();
    await openSetup(m, link);
    h.check('the setup page shows the account and removes the code from the address', await m.eval(`!location.hash && document.querySelector('input[autocomplete=username]').value === ${lit(member)}`));
    await m.shot('account-setup', 390, 844);
    const password = 'member own password1';
    const again = 'not the same2';
    const title = `document.querySelector('[data-page="setup"] h1')?.textContent`;
    h.check('the setup page has the languages in the app bar\'s menu', await m.eval(`(() => {
      const button = document.querySelector('.app-bar .app-bar-account');
      button.click();
      button.nextElementSibling.querySelector('[aria-haspopup=menu]').click();
      const languages = document.querySelectorAll('.app-bar-account ~ .menu:popover-open [role=menuitemradio][lang]').length;
      button.click();
      return languages === ${LANGS.length};
    })()`));
    await m.eval(`(() => {
      const form = document.querySelector('form.setup');
      form.querySelector('input[autocomplete=nickname]').value = ${lit(display)};
      const [pass, again] = form.querySelectorAll('input[type=password]');
      pass.value = ${lit(password)};
      again.value = ${lit(again)};
    })()`);
    await pickLang(m, 'zh-Hant');
    await m.until(`${title} === ${lit(words('setup.title', undefined, { lang: 'zh-Hant' }))}`, 'account setup switched to zh-Hant');
    h.check('switching the setup language preserves the account and typed values', await m.eval(`(() => {
      const form = document.querySelector('form.setup');
      const [pass, again] = form.querySelectorAll('input[type=password]');
      return form.querySelector('input[autocomplete=username]').value === ${lit(member)}
        && form.querySelector('input[autocomplete=nickname]').value === ${lit(display)}
        && pass.value === ${lit(password)} && again.value === ${lit(again)};
    })()`));
    await pickLang(m, 'en');
    await m.until(`${title} === ${q('setup.title')}`, 'account setup back in English');
    await submitSetup(m, { password, again });
    await m.until(`document.querySelector('.setup .error')?.textContent.includes(${q('pw.mismatch')})`, 'mismatch refused');
    await submitSetup(m, { password });
    await m.until(`document.querySelector('.page > .empty h2')?.textContent === ${q('list.emptyTitle')}`, 'the member\'s empty computer list');
    h.check('after choosing, the member sees the empty state centred below the heading', await m.eval(`(() => {
      const empty = document.querySelector('.page > .empty');
      const title = empty.querySelector('h2').getBoundingClientRect();
      const text = empty.querySelector('p').getBoundingClientRect();
      const page = empty.parentElement;
      // Centred in the room under the app bar.
      const controls = document.querySelector('.app-bar').getBoundingClientRect();
      const bottom = page.getBoundingClientRect().bottom - parseFloat(getComputedStyle(page).paddingBottom);
      return !document.querySelector('.card') && empty.querySelector('p').textContent === ${q('list.emptyText')}
        && Math.abs(text.left + text.width / 2 - innerWidth / 2) < 1
        && Math.abs((title.top + text.bottom) / 2 - (controls.bottom + bottom) / 2) < 1;
    })()`));
    h.check('a member\'s menu has no Members', !(await menuHas(m, t('members.title'))));
    await m.v(`d.show('members')`);
    h.check('a member cannot open Members', await m.v(`d.view() === 'list'`));

    // ---- the admin removes the member: its page is signed out ----
    await a.v(`d.show('members')`);
    await a.until(`!!${memberRow}?.querySelector('.more')`, 'the member\'s ⋯');
    await a.eval(`${memberRow}.querySelector('.more').click()`);
    await a.clickText('.menu-item', t('members.remove'), { exact: true });
    await a.until(`document.querySelector('.dialog h2')?.textContent.includes(${lit(fixed('members.removeTitle'))})`, 'remove confirmation');
    h.check('the confirmation says what goes', await a.eval(`document.querySelector('.dialog p').textContent === ${q('members.removeText', { n: 0 })}`));
    await a.clickText('.dialog button', t('common.remove'), { exact: true });
    await a.until(`!${memberRow}`, 'the member is gone from the list');
    await m.until(`!!document.querySelector('form.login')`, 'the member\'s page is signed out', 20000);
    h.check('removing a member signs its page out', true);
    await h.dropContext(m);
    await a.v(`d.show('list')`);
  },
};
