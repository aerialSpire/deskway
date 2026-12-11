// The desktop tool: one computer's desktop, or the screens of all of them.
import { h, svg } from '../../dom.js';
import { computerIcon, ICONS } from '../../ui/controls.js';
import { currentLang, t } from '../../i18n.js';
import { state, updateWatch } from '../../state.js';
import { computerState } from '../../views/computer-status.js';
import { noDesktop } from '../../views/common.js';
import { offerMessage } from '../../views/offer-message.js';
import { orderedDisplays, rememberDisplay } from '../../views/session/displays.js';
import { toolNotice } from '../notice.js';
import { toolName } from '../lead.js';
import { RemoteDesktop } from './remote.js';
import { canOpenWindows, closeComputerWindow, onWindows, openComputerWindow, openWindow, windowOpen } from '../../windows.js';

export function desktopTool({ source, area, root, go, changed, problem: linkProblem, isPortrait, connectionText }) {
  const wall = h('div', { class: 'tool-page screen-wall' });
  const slot = h('div', { class: 'tool-slot' });
  area.append(wall, slot);
  let shown, remote, said, asked, blocked, visible = false;

  const device = (id) => state.devices.find((d) => d.id === id);
  // The computer's desktop is in a window of its own: this place stands in for it.
  const elsewhere = (id) => canOpenWindows() && windowOpen(id);
  const unwatch = onWindows(() => { if (visible) refresh(); changed(); });

  function drop() {
    remote?.destroy();
    remote = undefined;
  }

  // The bar's button: the desktop moves to its window, and gives the desk up here at once.
  function moveOut() {
    const d = device(shown);
    if (!d || !openComputerWindow(d, { refused: () => remote?.note(t('windows.blocked'), 5000) })) return;
    drop();
    refresh();
    changed();
  }

  // Why there is no picture, in its place. The link says the rest: connecting and the like stand in the bar.
  function problem() {
    const d = device(shown);
    const trouble = linkProblem(shown);
    if (trouble || !d) return trouble;
    if (noDesktop(d)) return { title: t('thumb.noDesktop') };
    if (elsewhere(shown)) return { title: t('windows.elsewhere'), actions: [
      { label: t('windows.goTo'), primary: true, run: () => openComputerWindow(d) },
      { label: t('windows.moveBack'), run: () => closeComputerWindow(shown) }] };
    // Its own picture in itself: asked once.
    if (d.here && !remote && asked !== shown) return { title: t('here.confirmTitle'), text: t('here.confirmText'), actions: [{ label: t('here.confirmGo'), primary: true, run: () => { asked = shown; refresh(); } }] };
    if (!said) return null;
    const again = (force) => () => { said = undefined; void remote?.open({ force }); refresh(); };
    switch (said.kind) {
      case 'taken': return { title: t('session.takenTitle', { name: said.name }), actions: [{ label: t('session.takeBack'), primary: true, run: again(true) }] };
      case 'ended': return { title: t('session.endedTitle'), text: t('session.endedText'), actions: [{ label: t('session.reconnect'), primary: true, run: again() }] };
      case 'typing': return { title: t('terminal.in_use', { device: said.name ?? d.name }), text: t('terminal.typing'),
        actions: [{ label: t('terminal.use_here'), primary: true, run: again(true) }] };
      default: {
        const { title, text } = offerMessage({ reason: said.reason }, { view: 'desktop', t }) ?? { title: t('session.cantConnect') };
        return { title: title ?? text, text: title ? text : null, actions: [{ label: t('common.retry'), run: again() }] };
      }
    }
  }

  // Drawn again only when a computer or a screen changes: the pictures come in by themselves (views/list.js).
  let drawn;
  function drawWall() {
    const computers = source.computers.map((host) => {
      const d = device(host.id);
      const off = !d.online ? computerState(host.status, host) : noDesktop(d) ? t('thumb.noDesktop') : '';
      return { d, off, screens: off ? [] : orderedDisplays(d.displays) };
    });
    const key = JSON.stringify([currentLang(), computers.map(({ d, off, screens }) => [d.id, d.name, d.os, off, screens])]);
    if (key === drawn) return;
    drawn = key;
    wall.replaceChildren(...computers.map(({ d, off, screens }) => h('section', { 'data-computer': d.id, 'data-off': off ? '' : null },
      h('h3', { class: 'tool-page-heading' }, svg(computerIcon(d)), h('bdi', {}, d.name), off && h('small', {}, off)),
      off ? null : h('div', { class: 'screens' }, screens.map((screen, i) => screenCard(d, screen, i, screens.length === 1))))));
  }

  function openScreen(id, screen) {
    if (remote?.device.id === id) remote.displays.choose(screen);
    else {
      rememberDisplay(id, screen);
      go({ type: 'computer', computer: id });
    }
  }

  function screenCard(d, screen, index, only) {
    const src = state.screenThumbs[`${d.id}|${screen.id}`] ?? (only || screen.primary ? state.thumbs[d.id] : undefined);
    const name = t('display.name', { i: index + 1 });
    return h('div', { class: 'card' },
      h('div', { class: 'thumb' }, h('div', { class: 'thumb-inner' },
        h('img', { alt: '', src: src ?? null, hidden: !src, 'data-screen-thumb': `${d.id}|${screen.id}` }))),
      h('div', { class: 'card-body' }, h('div', { class: 'card-head' }, h('div', { class: 'card-name' },
        h('button', { class: 'card-open', type: 'button', 'aria-label': `${d.name}, ${name}`, onclick: () => openScreen(d.id, screen.id) }, name), h('small', { class: 'screen-size' }, `${screen.w}×${screen.h}`)))));
  }

  function refresh() {
    if (!visible) return;
    wall.hidden = !!shown;
    slot.hidden = !shown;
    if (!shown) { drawWall(); return; }
    const link = source.link(shown);
    if (remote && (remote.link !== link || elsewhere(shown))) drop();
    const trouble = problem();
    if (!trouble && link && !remote) {
      remote = new RemoteDesktop({ link, root, area: slot, use: (id) => source.use(id), changed,
        moveOut: canOpenWindows() ? moveOut : undefined,
        notice: (next) => { said = next ?? undefined; refresh(); changed(); } });
      remote.show();
      changed();
      // Each computer in its own window, and the browser would not open it: it stays here, and says why.
      if (blocked === shown) remote.note(t('windows.blocked'), 5000);
    }
    blocked = undefined;
    if (remote) remote.el.hidden = !!trouble;
    slot.querySelector('.tool-notice')?.remove();
    if (trouble) slot.append(toolNotice(trouble));
  }

  function watch(on) {
    if (state.screensShown === on) return;
    state.screensShown = on;
    updateWatch();
  }

  return {
    show(computer) {
      visible = true;
      if (computer !== shown) {
        drop();
        said = undefined;
        shown = computer;
        // Chosen by a press with "each computer in its own window": the desktop opens there.
        const d = computer && navigator.userActivation?.isActive && canOpenWindows() ? device(computer) : undefined;
        if (d) openWindow(d, 'desktop', undefined, () => { blocked = computer; });
      }
      watch(!computer);
      refresh();
      remote?.show();
    },
    hide() {
      visible = false;
      watch(false);
      remote?.hide();
    },
    refresh,
    middle: () => (remote && !problem() ? [remote.toolbar.middle] : []),
    actions: () => (remote && !problem() ? remote.toolbar.placed(isPortrait()).filter(Boolean) : []),
    portrait: () => shown ? { title: device(shown)?.name ?? '', sub: [toolName('desktop'), connectionText(shown)].filter(Boolean).join(' · '),
      menu: remote && !problem() ? (item) => remote.toolbar.portraitItems(item) : null }
      : { title: toolName('desktop'), sub: t('terminal.allComputers') },
    more: () => (remote && !problem() ? remote.toolbar.more : []),
    get remote() { return remote; },
    layout: () => remote?.layout(),
    slot: {
      state(computer) {
        const d = device(computer.id);
        return d?.online && noDesktop(d) ? { text: t('thumb.noDesktop'), key: 'no-desktop', node: () => t('thumb.noDesktop') } : undefined;
      },
      // One display is the computer itself; several are named under it.
      items(computer) {
        const d = device(computer.id), screens = d?.online && !noDesktop(d) ? orderedDisplays(d.displays) : [];
        if (screens.length < 2) return [];
        const current = shown === computer.id && remote?.displays.choices().find((choice) => choice.current)?.id;
        return screens.map((screen, i) => ({ id: String(screen.id), name: t('display.name', { i: i + 1 }), icon: ICONS.screen, current: screen.id === current,
          press: () => openScreen(computer.id, screen.id) }));
      },
    },
    destroy() {
      unwatch();
      drop();
    },
  };
}
