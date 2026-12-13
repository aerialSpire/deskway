// The desktop tool: one computer's desktop, or the screens of all of them. The desktop itself is a place
// (desktop/place.js); the layer can show one more, and lend() gives it the computer's desk.
import { h, svg } from '../../core/dom.js';
import { computerIcon, ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';
import { state, updateWatch } from '../../frames/app/state.js';
import { computerRows, offline } from '../../ui/computer-status.js';
import { noDesktop, thumbFor, thumbPlaceholder } from '../../pages/common.js';
import { orderedDisplays, rememberDisplay } from './displays.js';
import { toolName } from '../../frames/workspace/tools.js';
import { desktopPlace } from './place.js';
import { canOpenWindows, openWindow } from '../../frames/app/windows.js';
import { setView, singleView } from '../../frames/workspace/view-frame.js';
import { listFilter } from '../../frames/workspace/list-filter.js';

export function desktopTool({ source, area, root, go, changed, problem: linkProblem, shot, dropFiles }) {
  // All computers' screens are several cards; one computer's desktop is one (view-frame.js).
  const wall = setView('screen-wall');
  const single = singleView(), slot = single.card;
  area.append(wall, single.el);
  // Disconnect: the desk given up, the screens again.
  const place = desktopPlace({ source, root, slot, changed, linkProblem, shot, dropFiles, end: () => go({ type: 'all' }) });
  let shown, visible = false;
  const device = (id) => state.devices.find((d) => d.id === id);
  const live = () => (place.remote && !place.problem() ? place.remote : undefined);

  // The wall's list in portrait narrows to one computer without opening it: its screen opens it.
  const filter = listFilter({ computers: () => source.computers, changed: () => { drawWall(); changed(); } });
  // Drawn again only when a computer or a screen changes: the pictures come in by themselves (pages/list.js).
  const screensFor = computerRows(wall, (d, { off, screens, placeholder }, status) =>
    h('section', { 'data-computer': d.id, 'data-off': off ? '' : null },
      h('h3', { class: 'tool-page-heading' }, svg(computerIcon(d)), h('bdi', {}, d.name), status),
      h('div', { class: 'screens' }, screens.length ? screens.map((screen, i) => screenCard(d, screen, i, screens.length === 1))
        : h('div', { class: 'card' }, h('div', { class: 'thumb' }, thumbFor(d, placeholder))))));

  function drawWall() {
    screensFor(source.computers.filter(({ id }) => filter.shows(id)).map(host => {
      const d = device(host.id);
      const off = offline(host.status) || noDesktop(d);
      return { computer: { ...d, status: host.status }, content: { off, screens: off ? [] : orderedDisplays(d.displays), placeholder: thumbPlaceholder(d) } };
    }));
  }

  function openScreen(id, screen) {
    if (place.remote?.device.id === id) place.remote.displays.choose(screen);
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
    single.el.hidden = !shown;
    if (!shown) drawWall();
    else place.refresh();
  }

  function watch(on) {
    if (state.screensShown === on) return;
    state.screensShown = on;
    updateWatch();
  }

  return {
    relabel() { live()?.toolbar.drawDisplays(); },
    show(computer, at, move) {
      visible = true;
      if (computer !== shown) {
        shown = computer;
        // Chosen by a press with "each computer in its own window": the desktop opens there.
        const d = computer && !move?.windowChecked && navigator.userActivation?.isActive && canOpenWindows() ? device(computer) : undefined;
        if (d) openWindow(d, 'desktop', undefined, () => place.blocked(computer));
      }
      watch(!computer);
      wall.hidden = !!shown;
      single.el.hidden = !shown;
      if (shown) place.show(shown);
      else {
        place.show(null);
        drawWall();
      }
    },
    hide() {
      visible = false;
      watch(false);
      place.hide();
    },
    refresh,
    middle: () => (live() ? [live().toolbar.middle] : []),
    actions: () => (live() ? live().toolbar.placed().filter(Boolean) : []),
    // One computer's desktop is a leaf: the whole screen, its own bar naming the computer with its mark and how it is
    // reached (frames/workspace/portrait-bar.js), its actions in its strip. The wall is a list under the title area.
    portrait: () => shown ? { leaf: true, title: device(shown)?.name ?? '', named: true }
      : { title: toolName('desktop'), filter },
    more: () => {
      live()?.toolbar.nameShot();
      return live() ? live().toolbar.more.filter((button) => !button.hidden) : [];
    },
    get remote() { return place.remote; },
    layout: () => place.remote?.layout(),
    // The layer shows this computer's desktop: the tool's own gives its desk up first, and takes it again when shown.
    lend(computer) { if (place.computer === computer) place.drop(); },
    slot: {
      // One display is the computer itself; several are named under it.
      items(computer) {
        const d = device(computer.id), screens = d?.online && !noDesktop(d) ? orderedDisplays(d.displays) : [];
        if (screens.length < 2) return [];
        const current = shown === computer.id && place.remote?.displays.choices().find((choice) => choice.current)?.id;
        return screens.map((screen, i) => ({ id: String(screen.id), name: t('display.name', { i: i + 1 }), icon: ICONS.screen, current: screen.id === current,
          press: () => openScreen(computer.id, screen.id) }));
      },
    },
    destroy: () => place.destroy(),
  };
}
