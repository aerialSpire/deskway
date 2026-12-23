// The panel beside a phone's, tablet's, emulator's or simulator's screen: the tools that look into it as tabs, the same
// views that also open on their own (view.js), which the button in its bar does. Whether it is open, and its tab, are
// remembered for each kind of device. Beside the picture where there is room for both, below it otherwise.
//
// Public surface: devicePanel({ device, link, openedBelow() }) → { el, button, within(session), update(device), show(), hide(), refresh(), destroy() }.
import { h } from '../../core/dom.js';
import { store } from '../../core/env.js';
import { bindTexts } from '../../core/i18n.js';
import { deviceTools } from '../../models/device-tools.js';
import { toolName, toolIcon } from '../../frames/workspace/tools.js';
import { openWorkspace } from '../../frames/workspace/open.js';
import { ownDesktop } from '../../frames/app/windows.js';
import { ICONS } from '../../ui/controls.js';
import { setAttr, syncChildren } from '../../ui/dom-update.js';
import { toolButton } from '../../ui/tool-button.js';
import { deviceTool } from './view.js';

// The narrowest place that holds the panel and a phone's screen side by side.
const ROOM_BESIDE = 640;

export function devicePanel({ device, link, openedBelow }) {
  const key = `deskway.devicePanel.${device.form}`;
  let kept;
  try { kept = JSON.parse(store.get(key)); } catch { /* what it starts with */ }
  let open = !!kept?.open, tab = kept?.tab, tools = [], visible = false, below = false, session;
  const views = new Map(), tabs = new Map();
  const title = h('h2', { class: 'device-panel-title' });
  const strip = h('div', { class: 'device-panel-tabs', role: 'tablist' });
  // A desktop's own window has nowhere else to show one.
  const separate = ownDesktop ? null : toolButton({ icon: ICONS.goTo, label: 'inspect.openSeparately',
    onclick: () => void openWorkspace({ type: 'open', tool: tab, computer: device.id }) });
  const close = toolButton({ icon: ICONS.close, label: 'common.close', onclick: () => toggle() });
  const body = h('div', { class: 'device-panel-body' });
  const el = h('aside', { class: 'device-panel', hidden: true }, h('header', { class: 'device-panel-bar' }, strip, title, separate, close), body);
  const button = toolButton({ icon: ICONS.deviceTools, label: 'inspect.panel', class: 'device-panel-toggle', onclick: () => toggle() });
  bindTexts(title, () => { title.textContent = tab ? toolName(tab) : ''; });

  function tabFor(tool) {
    if (!tabs.has(tool)) {
      const one = toolButton({ icon: '', label: () => toolName(tool), role: 'tab', 'data-tab': tool, onclick: () => choose(tool) });
      one.replaceChildren(toolIcon(tool));
      tabs.set(tool, one);
    }
    return tabs.get(tool);
  }

  function viewFor(tool) {
    if (!views.has(tool)) {
      const area = h('div', { class: 'device-panel-view', role: 'tabpanel' });
      body.append(area);
      views.set(tool, { area, view: deviceTool({ tool, computer: device.id, link: () => link, area }) });
    }
    return views.get(tool);
  }

  function keep() { store.set(key, JSON.stringify({ open, tab })); }
  function choose(tool) {
    tab = tool;
    keep();
    draw();
  }
  function toggle() {
    open = !open;
    keep();
    draw();
  }

  function draw() {
    const shown = tools.includes(tab) ? tab : tools[0];
    tab = shown ?? tab;
    button.hidden = !tools.length;
    button.setAttribute('aria-pressed', String(open));
    el.hidden = !open || !shown;
    session.toggleAttribute('data-device-panel', !el.hidden);
    place();
    syncChildren(strip, tools.map(tabFor));
    for (const [tool, one] of tabs) setAttr(one, 'aria-selected', tool === shown);
    title.textContent = shown ? toolName(shown) : '';
    for (const [tool, { area, view }] of views) if (tool !== shown || el.hidden || !visible) { area.hidden = true; view.hide(); }
    if (el.hidden || !visible) return;
    const { area, view } = viewFor(shown);
    area.hidden = false;
    view.show();
    view.refresh();
  }

  // The whole of the session's box: beside the picture, the panel takes its room from the inside.
  function place() {
    const { offsetWidth: width, offsetHeight: height } = session;
    if (!width) return;
    const beside = width >= ROOM_BESIDE && width > height, was = below;
    session.setAttribute('data-panel-side', beside ? 'end' : 'below');
    below = !beside && !el.hidden;
    if (below && !was) openedBelow();
  }
  const room = new ResizeObserver(place);

  return {
    el, button,
    update(next) { tools = deviceTools(next); draw(); },
    // The place of the picture and the panel together, whose shape says where the panel goes.
    within(of) { session = of; room.observe(of, { box: 'border-box' }); },
    show() { visible = true; draw(); },
    hide() { visible = false; draw(); },
    refresh() { if (visible && !el.hidden) views.get(tab)?.view.refresh(); },
    destroy() {
      room.disconnect();
      for (const { view } of views.values()) view.destroy();
    },
  };
}
