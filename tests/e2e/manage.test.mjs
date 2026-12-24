// Managing a computer: its menu from holding its card, a right-click and its ⋯; its page's title
// row and menu, which alone can remove it; renaming it, then removing it from the account. Last:
// removing it ends the test host's place there, so it runs after every other area.
import { heldPress, keyboardOf, controlsOf } from '../browser-input.mjs';
import { settle, sleep, click, tap, centre, t, q, fixed, lit, COMPUTER_MORE } from './harness.mjs';

// The open menu's items, or null when no menu is open.
const OPEN_MENU = `(() => { const m = [...document.querySelectorAll('.page .menu')].find((x) => !x.hidden); return m ? [...m.querySelectorAll('.menu-item')].map((x) => x.textContent) : null; })()`;
const CARD_ITEMS = [t('common.rename'), t('workspace.keepConnected')];
const CARD_MENU = JSON.stringify(CARD_ITEMS), PAGE_MENU = JSON.stringify([...CARD_ITEMS, t('computer.removeFromAccount')]);
const CARD_MORE = '.card .dropdown > button';
const pick = (text) => `[...document.querySelectorAll('.page .menu:not([hidden]) .menu-item')].find((x) => x.textContent === ${JSON.stringify(text)}).click()`;

// The title row of a computer's page: where the way back, the name, the dots of the ⋯ (the button's
// room to press reaches past them) and the status under it are.
const TITLE_ROW = `(() => {
  const r = (s) => document.querySelector(s)?.getBoundingClientRect();
  const back = r('.heading .title-back'), name = r('.heading h1'), more = r(${lit(COMPUTER_MORE + ' .more-dots')}), status = r('.heading > .computer-status > .status');
  const page = document.querySelector('.page');
  return {
    back: back && [back.left, back.top, back.bottom], name: [name.left, name.top, name.bottom],
    more: more && [more.left, more.right, more.top], status: status && [status.left, status.top, status.bottom],
    edge: page.getBoundingClientRect().right - parseFloat(getComputedStyle(page).paddingRight),
    buttons: document.querySelectorAll('.heading button:not(.title-back, .menu *)').length,
  };
})()`;

export const area = {
  name: 'manage',
  needs: ['auth'],
  async run(h) {
    const b = await h.secondPage();
    await h.freeComputer();
    // The first device watches the list, where the new name must show.
    await h.a.v(`d.show('list')`);
    // In front, so the page's timers run on time (background pages have theirs delayed).
    await b.send('Page.bringToFront');
    await b.metrics(1440, 900);
    await b.eval(`document.querySelector('#dialog-root .dialog button')?.click()`);
    await b.v(`d.show('list')`);
    await b.until(`!!document.querySelector('.card')`, 'computer list');
    const menuNow = async () => JSON.stringify(await b.eval(OPEN_MENU));
    // A real click, then a moment for the page to answer it.
    const clickAt = async (at, button) => { await click(b, at, button); await sleep(200); };

    // Holding a card (with a real mouse button), and right-clicking it.
    const cardAt = await centre(b, '.card .thumb');
    await heldPress(false, () => b.until(`!!${OPEN_MENU}`, 'menu while held', 3000))(b, cardAt);
    h.check('holding a computer opens its menu at its ⋯, and does not open the computer', await b.v(`d.view() === 'list'`) && await menuNow() === CARD_MENU, await menuNow());
    await b.shot('computer-menu', 1440, 900);
    await b.metrics(1440, 900);
    await b.v(`d.serverSays({ type: 'devices', devices: d.devices() })`);
    await sleep(100);
    h.check('the server telling of a change does not close the open menu', await menuNow() === CARD_MENU, await menuNow());
    await keyboardOf(b).key('Escape');
    await clickAt(cardAt, 'right');
    h.check('right-clicking a computer opens the same menu', await menuNow() === CARD_MENU, await menuNow());
    await b.eval(pick(t('common.rename')));
    h.check('Rename opens the rename form', await b.eval(`!!document.querySelector('#dialog-root .dialog.form input')`));
    await b.clickText('#dialog-root .dialog button', t('common.cancel'));
    await clickAt(await centre(b, CARD_MORE));
    h.check("the card's ⋯ opens the same menu, and does not open the computer", await b.v(`d.view() === 'list'`) && await menuNow() === CARD_MENU, await menuNow());
    await keyboardOf(b).key('Escape');
    h.check('Esc closes the menu', await b.eval(`${OPEN_MENU} === null`));
    await clickAt(cardAt);
    await b.until(`d.view() === 'detail'`, 'a short click opens the computer', 3000);
    h.check('a short click anywhere on the card still opens the computer', true);
    await b.eval(`history.back()`);
    await b.until(`d.view() === 'list' && !!document.querySelector('.card-open')`, 'browser Back returns to the computer list');
    await b.metrics(390, 844, true);
    await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const update = `d.serverSays({ type: 'devices', devices: d.devices() })`;
    const tapAt = controlsOf(b, true);
    await tap(b, await centre(b, '.card .thumb'), { during: update, until: () => b.until(`!!${OPEN_MENU}`, 'held card menu') });
    await b.until(`d.view() === 'list' && !!${OPEN_MENU}`, 'holding opens the card menu without navigating');
    await tapAt(CARD_MORE);
    await b.until(`${OPEN_MENU} === null`, 'the card button dismisses its menu');
    await tapAt('.card-open', { during: update });
    await b.until("d.view() === 'detail'", 'tap opens the computer');
    await tapAt(COMPUTER_MORE, { during: update });
    await b.until(`!!${OPEN_MENU}`, 'the detail menu is available to touch');
    const rename = '.heading .menu:not([hidden]) .menu-item';
    if (await b.eval(`document.querySelector(${lit(rename)}).textContent`) !== t('common.rename')) {
      throw new Error('Rename is missing from the detail menu');
    }
    await tapAt(rename);
    await b.until("!!document.querySelector('#dialog-root .dialog.form input')", 'Rename opens from the detail menu');
    await b.clickText('#dialog-root .dialog button', t('common.cancel'));
    await tapAt('.heading .title-back', { during: update });
    await b.until("d.view() === 'list'", 'touch Back returns to the computer list');
    h.check('Back returns to the computer list after mouse and touch navigation', true);
    await b.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await b.metrics(1440, 900);
    await clickAt(await centre(b, '.card .thumb'));

    // Its page: the way back, the name and the ⋯ on one row; the status under the name.
    await b.until(`!!document.querySelector(${lit(COMPUTER_MORE)})`, "the computer's page");
    await settle(b);
    const before = await b.eval(TITLE_ROW);
    h.check('its page: the way back starts the title row, the status starts where it does, the ⋯ ends the row; no other buttons',
      before.back && Math.abs(before.status[0] - before.back[0]) <= 1 && before.back[1] >= before.name[1] && before.back[2] <= before.name[2]
        && Math.abs(before.more[1] - before.edge) <= 1 && before.buttons === 1, JSON.stringify(before));
    await b.v(`d.serverSays({ type: 'devices', devices: d.devices().map((x) => ({ ...x, controller: { device: false, name: '小林的 Android 手机上的 Chrome 浏览器（一个很长很长的设备名称）', connecting: false } })) })`);
    await sleep(150);
    const busy = await b.eval(TITLE_ROW);
    h.check('its page: a long status keeps to its line under the title and moves nothing on the title row', JSON.stringify([busy.back, busy.more, busy.status]) === JSON.stringify([before.back, before.more, before.status]), JSON.stringify({ before, busy }));
    await b.shot('detail-controlled', 1440, 900);
    await b.shot('detail-controlled-portrait', 390, 844);
    await b.metrics(1440, 900);
    await b.v(`d.serverSays({ type: 'devices', devices: d.devices().map((x) => ({ ...x, controller: undefined })) })`);
    await sleep(150);
    await clickAt(await b.eval(`(() => {
      const name = document.querySelector('.heading .title-text').firstChild;
      const first = document.createRange();
      first.setStart(name, 0);
      first.setEnd(name, 1);
      const r = first.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    })()`));
    await b.until(`d.view() === 'list'`, 'the words of the name go back');
    h.check('its page: the name goes back to the list, as the mark before it does', true);
    await b.eval(`document.querySelector('.card-open').click()`);
    await b.until(`d.view() === 'detail' && !!document.querySelector('.preview')`, "the computer's page once more");
    h.check('its page: one line says pressing a screen takes over, and nothing is laid over the screens', await b.eval(`document.querySelector('.preview .preview-hint')?.textContent === ${q('detail.hint')} && ![...document.querySelectorAll('.display-tile *')].some((x) => /take (control|over)/i.test(x.textContent))`));

    // A press whose lift never came (a session ended under the finger) does not freeze the page:
    // the computer goes offline and back, and its picture can be pressed again within moments.
    await b.eval(`document.body.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 77, bubbles: true }))`);
    // Said again on every look: the server's own list, sent with a new preview while the page is held, says online.
    await b.until(`(d.serverSays({ type: 'devices', devices: d.devices().map((x) => ({ ...x, online: false })) }),
      !document.querySelector('.preview.clickable, .display-tile'))`, 'shown offline');
    await b.v(`d.serverSays({ type: 'devices', devices: d.devices().map((x) => ({ ...x, online: true })) })`);
    await b.until(`!!document.querySelector('.preview.clickable, .display-tile')`, 'its picture can be pressed again', 4000);
    h.check('a lift that never came holds the page at most a moment: back online, the picture can be pressed', true);
    // The ⋯ with a real click at its place on the page.
    const moreAt = await centre(b, COMPUTER_MORE);
    h.check('its ⋯ is not covered by anything', await b.eval(`!!document.elementFromPoint(${moreAt[0]}, ${moreAt[1]})?.closest(${lit(COMPUTER_MORE)})`), await b.eval(`document.elementFromPoint(${moreAt[0]}, ${moreAt[1]})?.outerHTML.slice(0, 120)`));
    await clickAt(moreAt);
    h.check('a real click on its ⋯ opens its menu, with removing it last, on top of the page', await menuNow() === PAGE_MENU
      && await b.eval(`(() => { const i = document.querySelector('.page .menu:not([hidden]) .menu-item').getBoundingClientRect(); return !!document.elementFromPoint(i.left + i.width / 2, i.top + i.height / 2)?.closest('.menu'); })()`), await menuNow());
    await b.shot('manage-portrait', 390, 844);
    await b.metrics(1440, 900);
    await b.eval(pick(t('common.rename')));
    h.check('Rename from the ⋯ is a plain rename form, with Cancel and Save', await b.eval(`!!document.querySelector('#dialog-root .dialog.form input') && [...document.querySelectorAll('#dialog-root .dialog.form .dialog-actions button')].map((x) => x.textContent).join() === ${JSON.stringify([t('common.cancel'), t('common.save')].join())}`), await b.eval(`[...document.querySelectorAll('#dialog-root .dialog button')].map((x) => x.textContent).join()`));
    await b.eval(`(() => { document.querySelector('#dialog-root .dialog.form input').value = '书房电脑'; document.querySelector('#dialog-root .dialog.form button[type=submit]').click(); })()`);
    await h.a.until(`d.devices()[0] && d.devices()[0].name === '书房电脑'`, 'new name reaches other devices');
    h.check('renaming a computer shows the new name on every device', true);

    await clickAt(await centre(b, '.heading .title-back'));
    await b.until(`d.view() === 'list'`, 'title Back returns to the computer list');
    h.check('its page: the mark before the name goes back to the list', true);
    await b.eval(`document.querySelector('.card-open').click()`);
    await b.until(`!!document.querySelector(${lit(COMPUTER_MORE)})`, "the computer's page again");
    await b.eval(`document.querySelector(${lit(COMPUTER_MORE)}).click()`);
    await b.until(`!!${OPEN_MENU}`, 'menu again');
    const remove = async () => {
      await b.eval(pick(t('computer.removeFromAccount')));
      await b.until(`document.querySelector('#dialog-root .dialog h2')?.textContent.includes(${JSON.stringify(fixed('computer.removeTitle'))})`, 'remove asks first');
    };
    await remove();
    await b.clickText('#dialog-root .dialog button', t('common.cancel'), { exact: true });
    await b.until(`!document.querySelector('#dialog-root .dialog')`, 'the question gone');
    h.check('cancelling keeps the computer', await b.v(`d.devices().length === 1 && d.view() === 'detail'`));
    await b.eval(`document.querySelector(${lit(COMPUTER_MORE)}).click()`);
    await remove();
    await b.clickText('#dialog-root .dialog button', t('common.remove'), { exact: true });
    await b.until(`d.view() === 'list' && d.devices().length === 0`, 'computer gone');
    await h.a.until(`d.devices().length === 0`, 'computer gone everywhere', 5000).catch(() => {});
    h.check('removing a computer takes it off the account', await h.a.v(`d.devices().length === 0`));
  },
};
