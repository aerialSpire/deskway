// The host is killed and started again under an open desktop: it is said once, and one press connects.
import { NOTICE_TITLE, pressNotice, q, sleep, t } from './harness.mjs';

export const area = {
  name: 'host-restart',
  needs: ['auth'],
  async run(h) {
    if (process.platform === 'win32') {
      h.skip('the desktop connects again after the host restarted', 'on Windows the host runs as services, which a test of its own copy does not restart');
      return;
    }
    const a = h.a;
    const computer = `d.devices().find(x => x.id === ${JSON.stringify(h.hostId)})`;
    const open = `d.open((${computer}).id)`;
    await a.v(open);
    await a.until(`!!s?.info().id`, 'connecting');
    const first = await a.v(`s.info().id`);
    await a.v(open);
    await sleep(200);
    h.check('a second open while connecting keeps the page’s only session', first === await a.v(`s.info().id`));
    const connected = `!!s && s.info().state === 'active' && s.info().input === 'open' && s.info().w > 0`;
    await a.until(connected, 'initial browser session');
    for (const delay of [4000, 24000]) {
      const previous = await a.v(`s.info().id`);
      await a.until(`(${computer})?.controller?.connecting === false`, 'the server sees the established holder');
      await a.eval(`{
        window.restartNotices = [];
        let last;
        const observer = new MutationObserver(() => {
          const current = document.querySelector('.empty[data-over] h2');
          if (current && current !== last) restartNotices.push(current.textContent);
          last = current;
        });
        observer.observe(document.body, { subtree: true, childList: true });
        window.stopRestartObserver = () => observer.disconnect();
      }`);
      h.stopTestHost();
      await a.until(`(${computer})?.online === false`, 'the killed host is offline');
      await sleep(delay);
      h.startTestHost();
      await a.until(`(${NOTICE_TITLE}) === ${q('session.restartedTitle')}`, 'the old session ends after the host starts');
      await pressNotice(a, t('session.reconnect'));
      await a.until(`(${connected}) || restartNotices.length > 2`, 'one reconnect click connects or shows a question', 30000);
      await sleep(1500);
      const result = await a.v(`({ active: !!s && s.info().state === 'active', id: s?.info().id, notices: window.restartNotices })`);
      await a.eval('window.stopRestartObserver()');
      h.check(`after ${delay / 1000}s: it was said offline, then restarted, and one click reconnects`, result.active && result.id !== previous
        && result.notices.join() === [t('session.offlineTitle'), t('session.restartedTitle')].join(), JSON.stringify(result));
      if (!result.active) break;
    }
    await a.v('s && s.leave()');
  },
};
