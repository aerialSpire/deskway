import { issueAdminLink, lit, redeemSetup, signIn, words } from './harness.mjs';

export const area = {
  name: 'scan-open',
  needs: [],
  async run(h) {
    const { url, serverExe, serverState } = h.opts;
    const lang = 'zh-Hans';
    const page = await h.newPage(lang);
    const setup = await issueAdminLink(serverExe, serverState, url);
    const account = { user: 'scan-open', password: 'scan-open test password 42' };
    await redeemSetup(page, setup, account);
    const { local_mode: local, local_guide_url: guide, local_origin: canonicalOrigin } = await page.v('d.me()');
    const expectedURL = local ? guide : new URL('/', url).href;
    const mode = local ? 'local' : 'public';
    const title = words('scanOpen.title', {}, { lang });
    // Scan to open is in the account menu at the app bar's end.
    await page.eval(`document.querySelector('.app-bar-account').click()`);
    await page.until(`[...document.querySelectorAll('.menu:popover-open .menu-item')].some((item) => item.textContent === ${lit(title)})`, 'the account menu');
    await page.eval(`[...document.querySelectorAll('.menu:popover-open .menu-item')].find((item) => item.textContent === ${lit(title)}).click()`);
    await page.until("!!document.querySelector('.qr-addr .copyable-code')", 'the scan dialog address');
    const shown = await page.eval(`({
      url: document.querySelector('.qr-addr .copyable-code').textContent,
      lead: document.querySelector('.qr-lead').textContent,
      qr: !!document.querySelector('.qr svg')
    })`);
    h.check(`${mode} mode shows the address and QR code`, shown.qr && shown.url === expectedURL, shown.url);
    const lead = words(local ? 'scanOpen.localLead' : 'scanOpen.lead', {}, { lang });
    h.check(`${mode} mode shows the scanning instructions`, shown.lead === lead, shown.lead);
    if (local) {
      await page.shot('scan-open-local', 1280, 800);
      const scanned = await h.contextPage();
      try {
        const navigation = await scanned.send('Page.navigate', { url: canonicalOrigin });
        const errorText = navigation.result?.errorText;
        h.check('the browser cannot resolve the canonical LAN name', errorText === 'net::ERR_NAME_NOT_RESOLVED', errorText);
        await scanned.send('Page.navigate', { url: guide });
        await scanned.until('!document.querySelector("main")?.hidden && !!document.querySelector("#continue")', 'the IP certificate guide');
        const hub = new URL(await scanned.eval('document.querySelector("#continue").href'));
        h.check('the LAN IP guide keeps the IP for HTTPS', hub.protocol === 'https:' && hub.hostname === new URL(guide).hostname);
        await scanned.eval('document.querySelector("#continue").click()');
        await scanned.until("!!document.querySelector('form.login')", 'the hub sign-in form');
        await signIn(scanned, account);
        await scanned.until("d?.me()?.user === 'scan-open'", 'password sign-in from the LAN IP guide');
        const identity = await scanned.v('d.me().local_origin');
        h.check('sign-in through the LAN IP guide uses the same hub identity as the setup URL', identity === canonicalOrigin);
      } finally {
        await h.dropContext(scanned);
      }
    }
  },
};
