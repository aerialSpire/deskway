// The frame every page and the workspace stand in: the app bar above them, made once at start, and the attributes the
// styles read. `data-window` says how the window is drawn: `caption` where an installed window gives its title bar to
// the page (the bar is drawn there), `page` everywhere else.
import { windowControlsOverlay } from '../../core/env.js';
import { render, state, backTo } from './state.js';
import { followCaptionFocus, layoutFace } from '../../ui/window-title.js';
import { appBar } from './app-bar.js';
import { appLayout } from './layout.js';

// What the bar's controls open lives above the frame (the workspace, the pages): it loads when a control is used, so
// the frame depends on nothing above it.
const later = (path, name) => async (...args) => (await import(path))[name](...args);
const openWorkspace = later('../workspace/open.js', 'openWorkspace');
const openSettings = later('../workspace/open.js', 'openSettings');
const scanOpenDialog = later('../../pages/scan-open.js', 'scanOpenDialog');
const chooseLanguage = later('../../pages/common.js', 'chooseLanguage');
const signOut = later('../../pages/login.js', 'signOut');

let bar, home, redraw = render;

// The pages' and the workspace's own steps, set by them: `home` takes the workspace's way out, `redraw` the page's
// own drawing (a page with typed values keeps them when the language changes).
export const frameHome = (fn) => { home = fn; };

// Made at start, or by the first part that needs it.
export function mountFrame() {
  if (bar) return bar;
  bar = appBar({
    home: () => (home ? home() : state.me && backTo('list')),
    select: (tool) => void openWorkspace({ type: 'tool', tool }),
    scan: () => scanOpenDialog(state.me),
    layout: { face: () => layoutFace(appLayout.get()), flip: appLayout.flip },
    settings: () => void openSettings(),
    chooseLanguage: (code) => chooseLanguage(code, () => redraw()),
    signOut: () => signOut(),
  });
  document.getElementById('app-bar-root').append(bar.el);
  // The window's focus lights the caption's line; a Mac draws its own buttons at the start.
  followCaptionFocus(document.documentElement, new AbortController().signal);
  // In the title bar its buttons are the window's controls, reached by the keys; on a page Tab moves between fields only
  // (ui/focus.js), and the bar's buttons are pressed.
  const drawn = () => {
    const caption = windowControlsOverlay.matches;
    document.documentElement.dataset.window = caption ? 'caption' : 'page';
    for (const button of bar.el.querySelectorAll(':is(.app-bar-start, .app-bar-end) button:not(.menu-item)')) button.toggleAttribute('data-keyboard-focus', caption);
  };
  drawn();
  windowControlsOverlay.addEventListener('change', drawn);
  bar.update({ signedIn: !!state.me });
  return bar;
}

// A page outside the workspace is shown: no tool in view, its own redraw for a language change.
export function framePage({ redraw: own = render } = {}) {
  redraw = own;
  home = undefined;
  frameBar().update({ tool: null, signedIn: !!state.me });
}

export const frameBar = () => bar ?? mountFrame();
