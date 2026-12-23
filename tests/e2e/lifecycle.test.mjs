// The session's life on its peer connection: the back gesture ends it; the computer's real
// caps shape the page; an ICE restart and a lost signaling socket keep the same session; and
// after a server restart (with --server-exe and --server-state) the session goes on, is
// attached again, and gives the desktop up when the person leaves it, when the person at the
// computer ends it, or to a takeover, never taking it back by itself.
import { sleep, atStart } from './harness.mjs';

export const area = {
  name: 'lifecycle',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    const b = await h.secondPage();
    await h.freeComputer(b);
    // A desktop left holds its seat for 30 s.
    const freeAgain = () => b.until(`d.devices()[0] && !d.devices()[0].controller`, 'the computer is free again', 35000);
    const start = async (p) => {
      await p.send('Page.bringToFront');
      await p.v(`d.open(d.devices()[0].id)`);
      await p.until(`!!s && s.info().state === 'active' && s.info().connection === 'connected' && s.info().desk === 'open'`, 'session up', 30000);
      await p.until(`!!d.devices()[0]?.controller`, 'computer shows it is controlled');
    };
    // A page of its own, for what happens while its link connects: a page keeps its link after leaving the desktop.
    const fresh = async (code) => {
      const p = await h.newPage('en', { beforeNavigate: (page) => atStart(page, code) });
      await p.until(`d.devices().length > 0`, 'computers listed on a fresh page');
      return p;
    };

    await start(b);
    await b.eval(`history.back()`);
    await freeAgain();
    h.check('lifecycle: the back gesture ends the session', await b.v(`d.view() !== 'terminals' && !s`));

    // Compare the real desktop hello and its controls with what the computer advertised.
    const computer = await h.computer(b);
    const advertised = computer.caps ?? [];
    const input = computer.workspace_access !== 'view_only' && advertised.includes('input');
    const real = await fresh('d.hostCaps(null)');
    await start(real);
    const caps = await real.v(`s.info().caps`);
    h.check('the desktop hello agrees with the advertised input and desk capabilities',
      caps.includes('input') === input && caps.includes('desk') === advertised.includes('desk'), caps.join(','));
    h.check('the desktop shows input controls according to the computer’s access and input capability',
      await real.v(`s.el.kbdBtn.hidden === ${!input} && (!s.el.modeBtn || s.el.modeBtn.hidden === ${!input})`));
    await h.closePage(real);

    // An ICE restart (what a network blip triggers) renegotiates on the same peer connection:
    // the same session, new ICE credentials, the picture goes on.
    await start(b);
    await b.until(`s.info().w > 0`, 'video');
    const id = await b.v(`s.info().id`);
    const ufrag = await b.v(`s.info().ufrag`);
    const frames = await b.v(`s.stats().then((x) => x.decoded)`);
    await b.v(`s.restartIce()`);
    await b.until(`s.info().ufrag !== ${JSON.stringify(ufrag)} && s.info().connection === 'connected'`, 'ICE restarted', 20000);
    // A still screen sends nothing new: a keyframe asked for shows the picture still flows.
    await b.v(`s.keyframe()`);
    await sleep(1500);
    const after = await b.v(`({ id: s.info().id, state: s.info().state, decoded: 0 })`);
    after.decoded = await b.v(`s.stats().then((x) => x.decoded)`);
    h.check('an ICE restart keeps the same session and its picture', after.id === id && after.state === 'active' && after.decoded > frames, `${frames} -> ${after.decoded} frames`);

    // The signaling socket drops (a network change): the session goes on and attaches again.
    await b.v(`d.dropSignaling()`);
    await b.until(`d.socketOpen()`, 'socket back', 20000);
    // Attached again: its signaling goes through the new socket (an ICE restart is answered).
    const ufrag1 = await b.v(`s.info().ufrag`);
    await b.v(`s.restartIce()`);
    await b.until(`s.info().ufrag !== ${JSON.stringify(ufrag1)} && s.info().connection === 'connected'`, 'ICE restart after attaching again', 20000);
    h.check('losing the signaling socket ends nothing: the session attaches again', await b.v(`s.info().id === ${JSON.stringify(id)} && s.info().state === 'active'`));
    await b.v(`s.leave()`);

    if (!(h.opts.serverExe && h.opts.serverState)) return;

    // A12: the server restarts while connecting (held before the offer: no nonce reached the
    // page). The page asks its challenge again on the new server, never attach; the computer
    // gives the same nonce, and the session carries on, well before the deadline.
    const early = await fresh(`d.interceptSignals((m) => (m.type === 'nonce' && !window.__restarted ? { type: 'ignored' } : m))`);
    await early.v(`d.open(d.devices()[0].id)`);
    await early.until(`!!s && s.info().state === 'connecting'`, 'connecting');
    const connecting = await early.v(`s.info().id`);
    const restarted = Date.now();
    await early.v(`window.__restarted = true`);
    await h.restartServer();
    await early.until(`!!s && s.info().state === 'active'`, 'connected after the server restart', 25000);
    h.check('A12 a server restart while connecting: the challenge again on the new server, the session carries on', await early.v(`s.info().id`) === connecting, `${Date.now() - restarted} ms`);
    await h.closePage(early);
    const restart = async (label) => {
      await h.restartServer();
      await b.until(`d.socketOpen() && d.devices().length > 0 && d.devices()[0].online && !!d.devices()[0].controller && !!s && s.info().state === 'active'`, label, 30000);
    };

    // A server restart mid-session: the session goes on, is attached again (signaling for it
    // works: an ICE restart goes through the new server), and leaving it frees the computer.
    await start(b);
    await restart('server back, the session attached again');
    h.check('a server restart during a session: the session goes on and is attached again', await b.v(`s.info().state === 'active' && s.info().connection === 'connected'`));
    const ufrag2 = await b.v(`s.info().ufrag`);
    await b.v(`s.restartIce()`);
    await b.until(`s.info().ufrag !== ${JSON.stringify(ufrag2)} && s.info().connection === 'connected'`, 'ICE restart through the new server', 20000);
    h.check('…its signaling is routed again: an ICE restart goes through the new server', true);
    await b.v(`s.leave()`);
    await freeAgain();
    h.check('…and leaving the desktop after it frees the computer', true);
    await sleep(3000);
    h.check('…and it does not come back by itself', await b.v(`!s && !d.devices()[0].controller`));

    // After a restart, the person at the computer ends it from the panel: told once, no reconnect.
    // The test drives the panel through the Windows service's UI pipe; elsewhere the panel is in-process.
    const panelEnds = 'after a server restart, Disconnect at the computer ends the session once, says so, and it does not reconnect';
    if (computer.os === 'windows') {
      await start(b);
      await restart('server back before the panel ends it');
      const panel = h.panelPipe();
      await sleep(300);
      panel.send('Disconnect');
      await b.until("s?.info().desk === 'closed' && s.info().state === 'active'", 'the panel released the desktop');
      panel.close();
      await freeAgain();
      h.check(panelEnds, true);
      await b.v("s.leave()");
    } else {
      h.skip(panelEnds, 'the panel is reached through the Windows service pipe');
    }

    // After a restart, another browser takes over: the first is told once and stays off.
    await start(b);
    await restart('server back before the takeover');
    await a.send('Page.bringToFront');
    await a.v(`d.show('list')`);
    await a.until(`d.devices().length > 0 && !!d.devices()[0].controller`, 'the other browser sees the controller');
    await a.v(`d.open(d.devices()[0].id)`);
    await a.until("s?.info().desk === 'open'", 'the taker opened Desktop', 30000);
    await b.until("s?.info().desk === 'closed' && s.info().state === 'active'", 'the first tab keeps its link');
    h.check('a desktop handoff after a server restart preserves the earlier peer', true);
    await b.v('s.leave()');
    await a.v('s.leave()');
  },
};
