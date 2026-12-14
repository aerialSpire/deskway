import { contextActions } from '../../ui/hold-menu.js';
// The desktop tool: one computer's desktop, or the screens of all of them. The desktop itself is a place
// (desktop/place.js); the layer can show one more, and lend() gives it the computer's desk.
import { h } from '../../core/dom.js';
import { ICONS } from '../../ui/controls.js';
import { t } from '../../core/i18n.js';
import { state, updateWatch } from '../../frames/app/state.js';
import { computerRows } from '../../ui/computer-row.js';
import { offline } from '../../ui/computer-status.js';
import { noDesktop, thumbFor, thumbPlaceholder } from '../../pages/common.js';
import { orderedDisplays, rememberDisplay } from './displays.js';
import { toolName } from '../../frames/workspace/tools.js';
import { desktopPlace } from './place.js';
import { canOpenWindows, openWindow } from '../../frames/app/windows.js';
import { setView, singleView } from '../../frames/workspace/view-frame.js';

const walls = new Set();

export function desktopTool({ source, filter, area, go, problem: linkProblem, dropFiles }) {
  // All computers' screens are several cards; one computer's desktop is one (view-frame.js).
  const wall = setView('screen-wall');
  const single = singleView(), slot = single.card;
  area.append(wall, single.el);
  // Disconnect: the desk given up, the screens again.
  const place = desktopPlace({ source, slot, linkProblem, dropFiles, end: () => go({ type: 'all' }) });
  let shown, visible = false;
  const device = (id) => state.devices.find((d) => d.id === id);
  const live = () => (place.remote && !place.problem() ? place.remote : undefined);

  // Drawn again only when a computer or a screen changes: the pictures come in by themselves (pages/list.js).
  const screensFor = computerRows(wall, (d, { screens, placeholder }) => [
    h('div', { class: 'screens' }, screens.length ? screens.map((screen, i) => screenCard(d, screen, i, screens.length === 1))
      : h('div', { class: 'card' }, h('div', { class: 'thumb' }, thumbFor(d, placeholder)))),
  ]);

  function drawWall() {
    screensFor(filter.shown().map(host => {
      const d = device(host.id);
      const off = offline(host.status) || noDesktop(d);
      const screens = off ? [] : orderedDisplays(d.displays), placeholder = thumbPlaceholder(d);
      return { computer: { ...d, status: host.status }, off, content: { screens, placeholder },
        fields: [d.name, placeholder, ...screens.flatMap(s => [s.id, s.w, s.h, s.primary])] };
    }));
  }

  function openScreen(id, screen) {
    if (place.remote?.device.id === id) place.remote.displays.choose(screen);
    else {
      rememberDisplay(id, screen);
      go({ type: 'computer', computer: id, at: screen });
    }
  }

  // Only the chooser and monitor list own local commands. The live picture forwards buttons to the host.
  function screenItems(item, id, screen) {
    return [
      item(t('terminal.viewDesktop'), () => openScreen(id, screen)),
      item(t('terminal.viewFiles'), () => go({ type: 'open', tool: 'files', computer: id })),
      item(t('terminal.viewTerminals'), () => go({ type: 'open', tool: 'terminal', computer: id })),
    ];
  }

  function screenCard(d, screen, index, only) {
    const src = state.screenThumbs[`${d.id}|${screen.id}`] ?? (only || screen.primary ? state.thumbs[d.id] : undefined);
    const name = t('display.name', { i: index + 1 });
    const card = h('div', { class: 'card' },
      h('div', { class: 'thumb' }, h('div', { class: 'thumb-inner' },
        h('img', { alt: '', src: src ?? null, hidden: !src, 'data-screen-thumb': `${d.id}|${screen.id}` }))),
      h('div', { class: 'card-body' }, h('div', { class: 'card-head' }, h('div', { class: 'card-name' },
        h('button', { class: 'card-open', type: 'button', 'aria-label': `${d.name}, ${name}`, onclick: () => openScreen(d.id, screen.id) }, name), h('small', { class: 'screen-size' }, `${screen.w}×${screen.h}`)))));
    return contextActions(card, item => screenItems(item, d.id, screen.id));
  }

  function refresh() {
    if (!visible) return;
    wall.hidden = !!shown;
    single.el.hidden = !shown;
    if (!shown) drawWall();
    else place.refresh();
  }

  function watch(on) {
    if (on) walls.add(wall);
    else walls.delete(wall);
    if (state.screensShown === !!walls.size) return;
    state.screensShown = !!walls.size;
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
    portrait: () => shown ? { leaf: true, title: device(shown)?.name ?? '', named: true }
      : { title: toolName('desktop'), filter },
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
          resource: { type: 'computer', tool: 'desktop', computer: computer.id, at: screen.id },
          press: () => openScreen(computer.id, screen.id), menu: item => screenItems(item, computer.id, screen.id) }));
      },
    },
    choose(screen) { if (screen != null) live()?.displays.choose(screen); },
    destroy() { watch(false); place.destroy(); },
  };
}
