// The frame every page and the workspace stand in: the app bar above them, made once at start, and the attributes the
// styles read. `data-window` says how the window is drawn: `caption` where an installed window gives its title bar to
// the page (the bar is drawn there), `page` everywhere else.
import { standalone, windowControlsOverlay } from '../../core/env.js';
import { navigate, render, state } from './state.js';
import { followCaptionFocus, layoutFace } from '../../ui/window-title.js';
import { pageScroller } from './page-scroll.js';
import { appBar } from './app-bar.js';
import { appLayout } from './layout.js';
import { setLivePanel } from '../../ui/computer-status.js';

// What the bar's controls open lives above the frame (the workspace, the pages): it loads when a control is used, so
// the frame depends on nothing above it. Each import is written out: the server finds the client's files by them.
const later = (load, name) => async (...args) => (await load())[name](...args);
const openWorkspace = later(() => import('../workspace/open.js'), 'openWorkspace');
const openSettings = later(() => import('../workspace/open.js'), 'openSettings');
const scanOpenDialog = later(() => import('../../pages/scan-open.js'), 'scanOpenDialog');
const chooseLanguage = later(() => import('../../pages/common.js'), 'chooseLanguage');
const signOut = later(() => import('../../pages/login.js'), 'signOut');
// A live signal pressed anywhere opens the one live connection panel, loaded with its first use.
setLivePanel(later(() => import('./connection-panel.js'), 'showConnection'));

let bar, redraw = render;

// Made at start, or by the first part that needs it.
export function mountFrame() {
  if (bar) return bar;
  // The bar needs the layout before its first paint, even before a tool or the account menu opens.
  appLayout.get();
  bar = appBar({
    // The mark goes to My computers from anywhere, as a step of its own: it is home, not Back.
    home: () => state.me && navigate('list'),
    select: (tool) => void openWorkspace({ type: 'tool', tool }),
    terminal: row => void openWorkspace({ type: 'open', tool: 'terminal', computer: row.computer, at: row.wire }),
    scan: () => scanOpenDialog(state.me),
    layout: { face: () => layoutFace(appLayout.get()), flip: appLayout.flip },
    notifications: later(() => import('../../pages/notifications.js'), 'toggleNotifications'),
    settings: () => void openSettings(),
    chooseLanguage: (code) => chooseLanguage(code, () => state.view === 'terminals' ? render() : redraw()),
    signOut: () => signOut(),
  });
  document.getElementById('app-bar-root').append(bar.el);
  // The window's focus lights the caption's line; a Mac draws its own buttons at the start.
  followCaptionFocus(document.documentElement, new AbortController().signal);
  // In the title bar its buttons are the window's controls, reached by the keys; on a page Tab moves between fields only
  // (ui/focus.js), and the bar's buttons are pressed.
  const drawn = () => {
    const caption = windowControlsOverlay.matches;
    document.documentElement.toggleAttribute('data-standalone', standalone());
    document.documentElement.dataset.window = caption ? 'caption' : 'page';
    for (const button of bar.el.querySelectorAll(':is(.app-bar-start, .app-bar-end) button:not(.menu-item)')) button.toggleAttribute('data-keyboard-focus', caption);
  };
  drawn();
  windowControlsOverlay.addEventListener('change', drawn);
  // The title area stands under the bar however far its page scrolls (styles/components/title-area.css): the bar's
  // height for the styles, and the title stuck once what is under it has scrolled.
  new ResizeObserver(([{ borderBoxSize: [{ blockSize }] }]) => document.documentElement.style.setProperty('--app-bar-height', `${blockSize}px`))
    .observe(document.getElementById('app-bar-root'));
  document.addEventListener('scroll', stickTitle, { capture: true, passive: true });
  bar.update({ signedIn: !!state.me });
  return bar;
}

// The title area in sight is stuck once the content under it has scrolled: a page's (the document, or the page itself
// in an installed window) past the room above the title, a tool's list at all. One rule for every page and tool.
export function stickTitle() {
  const heading = [...document.querySelectorAll('#app .heading')].find((el) => el.getClientRects().length);
  if (!heading) return;
  const page = heading.closest('.page');
  const scroller = page ? pageScroller(page)
    : [...heading.parentElement.querySelectorAll('.view-set, .terminal-portrait-scroll, .drives-table')].find((el) => el.getClientRects().length);
  const room = page ? parseFloat(getComputedStyle(heading).marginTop) : 0;
  // Stuck once past the room above the title, back only at the very top: between the two it stays as it is, so the
  // title's own change of size (or a finger's bounce) never moves it back and forth.
  const top = scroller?.scrollTop ?? 0;
  heading.toggleAttribute('data-stuck', heading.hasAttribute('data-stuck') ? top > 0 : top > room);
}

// A page outside the workspace is shown: no tool in view, its own redraw for a language change.
export function framePage({ redraw: own = render, attention = [] } = {}) {
  redraw = own;
  frameBar().update({ tool: null, attention, signedIn: !!state.me });
  queueMicrotask(stickTitle);
}

export const frameBar = () => bar ?? mountFrame();
