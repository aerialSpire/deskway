// One device's tool as a view: its apps, the elements on its screen, its log or its notifications. It says why there is
// nothing to show, waits, fails and tries again the same way for all four, and asks the device on the one connection
// this page has with it (session/inspect.js). It asks only while it is seen. Where it shows is its owner's: a pane, a
// page (frames/workspace) or the panel beside a phone's screen (panel.js).
//
// A tool's content is made by its own module (tools/apps, elements, log, notifications) from what it may use:
// { device(), can(operation), ask(op), act(op), perform(op), point(place), reload() }. It returns { el, fetch(), draw(data), every?,
// shown?(on), relabel?() }: `fetch` asks for what `draw` shows, and is asked again after `every` ms where it changes by itself.
//
// Public surface: deviceTool({ tool, computer, link(), area, problem?, showDesktop? }) → { show(), hide(), refresh(),
// destroy() }.
import { h } from '../../core/dom.js';
import { applyTexts, bindTexts, currentLang, t } from '../../core/i18n.js';
import { offersOperation, deviceTools } from '../../models/device-tools.js';
import { isComputer } from '../../models/device-kind.js';
import { state } from '../../frames/app/state.js';
import { toolNotice } from '../../frames/workspace/notice.js';
import { WorkspaceAccessCard } from '../../ui/terminal/workspace-access.js';
import { failedCard, waitingCard } from '../../ui/waiting.js';
import { toast } from '../../ui/toast.js';
import { syncChildren } from '../../ui/dom-update.js';
import { appsContent } from '../apps/tool.js';
import { elementsContent } from '../elements/tool.js';
import { logContent } from '../log/tool.js';
import { notificationsContent } from '../notifications/tool.js';

const CONTENTS = { apps: appsContent, elements: elementsContent, log: logContent, notifications: notificationsContent };

// Why the device did not do it, in the words the AI record uses for the same codes.
const REASONS = new Set(['not_found', 'invalid_args', 'denied', 'busy', 'failed', 'no_user_session', 'view_only', 'secure_desktop', 'unsupported', 'too_large', 'unavailable']);
const reasonText = ({ code }) => t(`audit.code.${REASONS.has(code) ? code : 'failed'}`);

const refused = (text, action) => Object.assign(new Error(text), { shown: true, action });

export function deviceTool({ tool, computer, link, area, problem = () => null, showDesktop }) {
  const device = () => state.devices.find(({ id }) => id === computer);
  const el = h('div', { class: 'device-tool', 'data-device-tool': tool });
  area.append(el);
  const notice = toolNotice(el);
  const access = isComputer(device()) ? new WorkspaceAccessCard({ id: `${tool}-${computer}`, unlock: (password) => link().unlock(password) }) : null;
  if (access) el.append(access.el);
  let visible = false, answering = false, loaded = false, turn = 0, timer, language = currentLang();

  const content = CONTENTS[tool]({
    device, ask, act, perform, reload,
    can: (operation) => offersOperation(device(), operation),
    point: (place) => link()?.pointOut(place),
  });
  const body = h('div', { class: 'device-tool-body' });
  el.append(body);

  function ask(op) { return link()?.inspector.ask(op) ?? Promise.reject(Object.assign(new Error('gone'), { code: 'unavailable' })); }

  // Something done on the device, which takes its desktop. Not done, it throws the reason as a dialog shows it.
  async function perform(op) {
    if (link()?.deskState !== 'open') throw refused(t('inspect.needsDesktop'), showDesktop && { label: t('terminal.viewDesktop'), run: showDesktop });
    try { return await ask(op) ?? null; } catch (error) { throw refused(reasonText(error)); }
  }

  // The same from a button: the reason is said, and the answer is undefined.
  async function act(op) {
    try { return await perform(op); }
    catch ({ message, action }) { toast(message, action ? 5000 : undefined, action); return undefined; }
  }

  // What was shown stays while it is asked again, and when that fails: only a view with nothing yet waits or fails.
  async function load() {
    const asked = ++turn;
    clearTimeout(timer);
    if (!loaded) syncChildren(body, [waitingCard()]);
    let data, error;
    try { data = await content.fetch(); } catch (failed) { error = failed; }
    if (asked !== turn) return;
    if (!error) {
      loaded = true;
      syncChildren(body, [content.el]);
      content.draw(data);
    } else if (!loaded) syncChildren(body, [failedCard(reasonText(error), load)]);
    again();
    return error;
  }

  // Asked again by the person: what keeps it from the newest is said.
  async function reload() {
    const error = await load();
    if (error && loaded) toast(reasonText(error));
  }

  function again() {
    if (!content.every || !loaded) return;
    timer = setTimeout(() => document.hidden || !el.getClientRects().length ? again() : void load(), content.every);
  }

  function pause() {
    turn++;
    clearTimeout(timer);
    answering = false;
  }

  function trouble() {
    const d = device(), caps = link()?.channel?.caps;
    const why = problem(computer);
    if (why || !d || (deviceTools(d).includes(tool) && (!caps || link().inspectable || link().status.state !== 'ready'))) return why;
    return { title: t('audit.code.unavailable') };
  }

  // In a new language: at once in sight, and out of the document once it is shown again.
  function relabel() {
    if (language === currentLang()) return;
    language = currentLang();
    applyTexts(el);
    if (loaded) content.relabel?.();
  }
  bindTexts(el, relabel);

  function refresh() {
    if (!visible) return;
    relabel();
    const why = trouble(), status = link()?.status;
    notice(why, computer);
    access?.show(status?.state === 'locked' ? status : null, status?.state === 'locked');
    const ready = !why && !!link()?.inspectable;
    if (ready === answering) return;
    if (!ready) {
      pause();
      if (!loaded) syncChildren(body, [waitingCard()]);
      return;
    }
    answering = true;
    void load();
  }

  function hide() {
    if (!visible) return;
    visible = false;
    content.shown?.(false);
    pause();
  }

  return {
    show() {
      if (visible) return;
      visible = true;
      content.shown?.(true);
      refresh();
    },
    hide,
    refresh,
    destroy() {
      hide();
      access?.destroy();
      el.remove();
    },
  };
}
