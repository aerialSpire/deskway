import { byId as $, h } from './js/dom.js';
import { t } from './js/i18n.js';
import { closeDropdown } from './js/views/menu.js';
import { chromeIcon, windowButton } from './window-buttons.js';

export function shellChrome({ titleBar, workspace, send }) {
  const tabRail = $('tab-rail');
  let mac;
  const windowButtons = titleBar.querySelector('.window-buttons');
  const minimize = windowButton('minimize', 'minimize', 'panel.minimize_aria', () => send({ cmd: 'minimize' }));
  const maximize = windowButton('maximize', 'maximize', 'terminal.maximize', () => send({ cmd: 'toggle-maximize' }));
  const maximizeIcon = maximize.firstElementChild;
  const restoreIcon = chromeIcon('restore');
  restoreIcon.setAttribute('hidden', '');
  maximize.append(restoreIcon);
  windowButtons.append(minimize, maximize, windowButton('window-close', 'close', 'terminal.close_window', () => workspace()?.close()));
  document.querySelector('.dialog-head').append(windowButton('settings-close', 'close', 'common.close', () => $('settings').close()));

  // Moving the window takes the mouse until the button is up, so the page never sees a double
  // click there: a second press soon after the first maximizes or restores instead.
  const DOUBLE_PRESS_MS = 500;
  let lastPress = -Infinity;
  for (const id of ['drag', 'brand']) {
    $(id).onpointerdown = (event) => {
      if (event.button !== 0 || workspace()?.dragging()?.active) return;
      const double = event.timeStamp - lastPress < DOUBLE_PRESS_MS;
      lastPress = double ? -Infinity : event.timeStamp;
      send({ cmd: double ? 'toggle-maximize' : 'drag' });
    };
  }
  let sentRegions;
  const captionBlocked = () => workspace()?.modalOpen() || workspace()?.dragging();
  function hitRegions() {
    if (mac === undefined || mac) return;
    const rect = (id) => {
      const { x, y, width, height } = $(id).getBoundingClientRect();
      return [x, y, width, height];
    };
    const empty = [0, 0, 0, 0];
    const blocked = captionBlocked();
    if (blocked) window.setShellMaximizeHover(false);
    const regions = { cmd: 'regions', maximize: blocked ? empty : rect('maximize'),
      drag: blocked ? [empty, empty] : [rect('drag'), rect('brand')], viewport: innerWidth };
    const serialized = JSON.stringify(regions);
    if (sentRegions !== serialized) {
      sentRegions = serialized;
      send(regions);
    }
  }
  function alignTabs() {
    const sidebar = $('group-sidebar');
    const windowStyle = getComputedStyle(titleBar);
    const brand = $('brand');
    const brandEdge = mac ? titleBar.getBoundingClientRect().left + parseFloat(windowStyle.paddingLeft)
      : brand.getBoundingClientRect().right;
    const sidebarEdge = sidebar.getBoundingClientRect().right;
    const aligned = !sidebar.hidden && !sidebar.classList.contains('sidebar-compact') && sidebarEdge > brandEdge;
    if (aligned) {
      const gap = mac ? 0 : parseFloat(getComputedStyle(brand).marginRight) + parseFloat(windowStyle.columnGap);
      tabRail.style.setProperty('--sidebar-tab-offset', `${sidebarEdge - brandEdge - gap}px`);
    }
    tabRail.classList.toggle('sidebar-aligned', aligned);
  }

  const layoutObserver = new ResizeObserver(() => {
    alignTabs();
    workspace()?.refreshTabs();
    hitRegions();
  });
  for (const id of ['drag', 'brand', 'maximize', 'group-sidebar']) layoutObserver.observe($(id));

  const resizeDirections = ['north', 'east', 'south', 'west', 'north-east', 'north-west', 'south-east', 'south-west'];
  const labelMaximize = () => maximize.setAttribute('aria-label',
    t(document.body.classList.contains('maximized') ? 'terminal.restore_down' : 'terminal.maximize'));
  window.setShellMaximized = (on) => {
    if (document.body.classList.contains('maximized') !== on) closeDropdown();
    document.body.classList.toggle('maximized', on);
    maximizeIcon.toggleAttribute('hidden', on);
    restoreIcon.toggleAttribute('hidden', !on);
    labelMaximize();
    hitRegions();
  };
  window.setShellMaximizeHover = (on) => maximize.classList.toggle('is-hovered', on && !captionBlocked());

  return {
    hitRegions, labelMaximize,
    newTabTarget: (element) => element === $('drag'),
    close: () => send({ cmd: 'close' }),
    initialize(isMac, inset) {
      mac = isMac;
      document.body.classList.toggle('mac', mac);
      document.body.classList.toggle('windows', !mac);
      if (!mac && !$('resize-strips').childElementCount) {
        for (const direction of resizeDirections) {
          const strip = h('div', { 'data-direction': direction });
          strip.onpointerdown = (event) => {
            if (event.button !== 0 || !event.isPrimary || $('settings').open || $('confirm').open
                || document.body.classList.contains('maximized')) return;
            send({ cmd: 'resize', direction });
          };
          $('resize-strips').append(strip);
        }
      }
      if (mac) titleBar.style.paddingLeft = inset + 'px';
      $('brand').hidden = windowButtons.hidden = mac;
    },
  };
}
