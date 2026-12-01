// The live computer's status and usage layouts on the overview and detail pages.
import { centre, click, keyboardOf, lit, sleep } from './harness.mjs';

export const area = {
  name: 'vitals',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    const computer = await h.computer(a);
    const caps = computer.caps ?? [];
    if (!caps.includes('vitals')) {
      h.skip('computer vitals on the list and detail pages', 'the computer does not announce the vitals capability');
      return;
    }
    const kept = computer.kept_terminal && !caps.includes('terminals');
    const actions = caps.includes('terminal') && !['view_only', 'no_user_session'].includes(computer.workspace_access)
      && (!kept || caps.includes('browse'));
    await a.until(`!!document.querySelector('.card .vitals .gauge')`, 'the computer reports vitals');
    // The first sample can precede the first keepalive pong. Reopen the overview after
    // the existing preview expires to see the next sample.
    if (!await a.eval(`!!document.querySelector('.card .lat')`)) {
      await sleep(31000);
      await a.eval(`document.querySelector('.card-open').click(); document.querySelector('.title-back').click()`);
      await a.until(`!!document.querySelector('.card .lat')`, 'the computer reports its measured round trip');
    }
    const rightAligned = (where) => a.eval(`(() => {
      const status = document.querySelector(${lit(where)});
      const version = status?.querySelector('.ver');
      return version && Math.abs(version.getBoundingClientRect().right - status.getBoundingClientRect().right) < 1;
    })()`);
    await a.eval(`document.fonts.ready.then(() => true)`);
    for (const width of [1280, 900, 390]) {
      await a.shot(`vitals-list-${width}`, width, 900);
      h.check(`list at ${width}px: version uses the right edge of the status line`, await rightAligned('.card .computer-status .status'));
      h.check(`list at ${width}px: metrics use one row across the card`, await a.eval(`
        new Set([...document.querySelectorAll('.card .gauge')].map((gauge) => gauge.offsetTop)).size === 1`));
      h.check(`list at ${width}px: metric labels and values fit`, await a.eval(`
        [...document.querySelectorAll('.card .g-label, .card .g-value')].every((el) => el.scrollWidth <= el.clientWidth + 1)`));
    }

    await a.eval(`document.querySelector('.card-open').click()`);
    await a.until(`!!document.querySelector('.vitals-card')`, 'the computer page shows its vitals card');
    const redraw = `d.serverSays({ type: 'devices', devices: d.devices().map((x) => x.id === d.deviceId() && x.vitals
      ? { ...x, vitals: { ...x.vitals, rtt: (x.vitals.rtt || 0) + 1 } } : x) })`;
    // Five gauges fit at desktop width. The intermediate width used to leave a partial row.
    await a.v(`d.interceptSignals((m) => m.type === 'devices' ? { ...m, devices: m.devices.map((x) =>
      x.id === d.deviceId() && x.vitals ? { ...x, vitals: { ...x.vitals,
        disks: ['Main', 'Data', 'Backup'].map((name) => ({ name, used: 2 ** 30, total: 2 ** 32 })) } } : x) } : m)`);
    await a.v(redraw);
    for (const [width, rows] of [[1280, 1], [750, 5], [390, 5]]) {
      await a.shot(`vitals-detail-${width}`, width, 1050);
      h.check(`detail at ${width}px: version uses the right edge of the status line below the page head`, await rightAligned('.page-head + .computer-status .status'));
      h.check(`detail at ${width}px: five gauges use ${rows} row(s), then AI control and AI activity follow`, await a.eval(`(() => {
        const card = document.querySelector('.vitals-card');
        const ai = card.nextElementSibling;
        const gauges = [...card.querySelectorAll('.gauge')];
        const rows = new Set(gauges.map((gauge) => gauge.offsetTop)).size;
        const bars = gauges.map((gauge) => gauge.querySelector('.g-track').getBoundingClientRect().top);
        return gauges.length === 5 && rows === ${rows}
          && (rows !== 1 || bars.every((y) => y === bars[0]))
          && !!document.querySelector('.computer-actions') === ${actions}
          && (!${actions} || card.previousElementSibling?.matches('.computer-actions'))
          && ai?.matches('.ai-control') && ai.nextElementSibling?.matches('.audit');
      })()`));
    }

    // A known CPU name overflows a phone gauge and fits on desktop. Keep it on live updates too.
    const cpu = 'Deskway-Reference-Processor-X123456789012345678901234567890123456';
    const fullName = `${cpu} · 12 cores 24 threads`;
    const sub = '.vitals-card .gauge:first-child .g-sub';
    await a.v(`d.interceptSignals((m) => m.type === 'devices' ? { ...m, devices: m.devices.map((x) =>
      x.id === d.deviceId() && x.vitals ? { ...x, machine: { ...x.machine, cpu: ${lit(cpu)}, cores: 12, threads: 24 },
        vitals: { ...x.vitals, disks: [] } } : x) } : m)`);
    await a.v(redraw);
    const anchor = `document.querySelector(${lit(sub)})`;
    const tip = `document.getElementById(${anchor}?.getAttribute('aria-describedby'))`;
    const open = `${tip}?.hidden === false`;
    await a.until(`${anchor}?.tabIndex === 0`, 'narrow CPU text is focusable');
    h.check('narrow CPU text takes one line and ends with an ellipsis', await a.eval(`(() => {
      const text = ${anchor}, style = getComputedStyle(text);
      return text.scrollWidth > text.clientWidth && text.clientHeight < 2 * parseFloat(style.lineHeight)
        && style.textOverflow === 'ellipsis' && style.whiteSpace === 'nowrap';
    })()`));
    await a.eval(`${anchor}.scrollIntoView({ block: 'center' })`);
    const move = ([x, y]) => a.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await move(await centre(a, sub));
    h.check('hover shows the full CPU name in a wrapped tip inside the window', await a.eval(`(() => {
      const tip = ${tip}, box = tip?.getBoundingClientRect();
      return tip && !tip.hidden && tip.getAttribute('role') === 'tooltip' && tip.textContent === ${lit(fullName)}
        && tip.clientHeight > 2 * parseFloat(getComputedStyle(tip).lineHeight)
        && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
    })()`));
    await a.v(redraw);
    h.check('a hovered tip stays open after a device redraw', await a.eval(open));
    await move([5, 5]);
    h.check('the hovered tip closes when the mouse leaves after a redraw', await a.eval(`${tip}?.hidden === true`));
    await move(await centre(a, sub));
    const keys = keyboardOf(a);
    for (const down of [true, false]) await keys.press('Escape', down, { key: 'Escape', windowsVirtualKeyCode: 27 });
    h.check('Escape closes the hovered tip', await a.eval(`${tip}?.hidden === true`));

    await click(a, await centre(a, sub));
    await move([5, 5]);
    h.check('click keeps the tip open after the mouse leaves', await a.eval(open));
    await a.v(redraw);
    h.check('a clicked tip stays open after a device redraw', await a.eval(open));
    await click(a, await centre(a, sub));
    h.check('clicking the same text again closes the tip', await a.eval(`${tip}?.hidden === true`));
    await click(a, [5, 5]);
    await a.eval(`${anchor}.focus()`);
    h.check('focusing truncated text shows its tip', await a.eval(open));
    for (const down of [true, false]) await keys.press('Escape', down, { key: 'Escape', windowsVirtualKeyCode: 27 });
    await a.v(redraw);
    h.check('after Escape the redrawn label keeps focus and its tip stays closed', await a.eval(`
      document.activeElement === ${anchor} && ${tip}?.hidden === true`));
    await a.eval(`${anchor}.blur(); ${anchor}.focus()`);
    await click(a, [5, 5]);
    h.check('clicking elsewhere closes the tip', await a.eval(`${tip}?.hidden === true`));

    await a.eval(`${anchor}.focus()`);
    await a.metrics(1280, 1050);
    await a.until(`${anchor} && !${anchor}.hasAttribute('tabindex')`, 'CPU text fits after resize');
    h.check('fitting text has no tip, focus stop, or pointer cursor', await a.eval(`(() => {
      const text = ${anchor};
      return text.scrollWidth === text.clientWidth && !text.hasAttribute('aria-describedby')
        && !text.hasAttribute('tabindex') && document.activeElement !== text && getComputedStyle(text).cursor !== 'pointer';
    })()`));
    await a.v(`d.interceptSignals(null)`);
    await a.eval(`document.querySelector('.title-back').click()`);
  },
};
