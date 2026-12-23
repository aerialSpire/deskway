// A device's access settings: in My devices, and with what AI does there on the device's own page (aiCard). Browser
// access, AI control at one of three levels, and for a computer administrator rights, all in one signed switch
// (core/ai-grants.js, setSwitch); each change signs it once.
import { h, svg } from '../core/dom.js';
import { computerRows } from '../ui/computer-row.js';
import { syncChildren } from '../ui/dom-update.js';
import { t } from '../core/i18n.js';
import { signedOut } from '../core/net.js';
import { AiSignInRequired, setSwitch } from '../core/ai-grants.js';
import { dialog, gotIt } from '../ui/page-dialogs.js';
import { aiSessions, aiSupported, aiUsing } from './common.js';
import { allAiNames } from '../ui/ai-names.js';
import { aiSessionsMenu } from '../ui/ai-sessions.js';
import { ICONS, settingRow } from '../ui/controls.js';
import { dropdown } from '../ui/menu.js';
import { addAiClientRow } from './ai-client.js';
import { isComputer, isProxied } from '../models/device-kind.js';

// The three presets (docs/architecture.md, AI control): what AI clients may do there, narrowest first.
const LEVELS = ['view', 'basic', 'full'];
const DEFAULT_LEVEL = 'basic';

// The level to turn AI on at, chosen while it is off: this page's, until AI is on and the device says its own.
const chosen = new Map();

// Stopped at the computer: said beside its name, so the card keeps its size.
const stoppedTag = (d) => d.ai?.state === 'stopped' && aiSupported(d) ? h('span', { class: 'tag warn' }, t('devices.aiStopped')) : null;
const permissions = (d) => aiSupported(d) ? accessSettings(d) : note(t('devices.aiOld'));

export function aiControls(parent) {
  const render = computerRows(parent, d => [h('div', { class: 'list' }, permissions(d))],
    { className: 'ai-control', level: 4, tag: stoppedTag });
  return (devices, before, after) => render(devices.map(computer => ({
    computer, fields: [computer.name, computer.form, aiSupported(computer), computer.ai?.state, computer.ai?.level,
      computer.ai?.browser, computer.ai?.admin],
  })), before, after);
}

// AI on a device's page: who works there now, the access settings, the way to connect a client, and the record of what
// AI did there (tools/ai/record.js, kept by the page).
export function aiCard(d, record) {
  const title = t('workspace.ai'), using = aiUsing(d);
  const card = record.parentElement ?? h('section', { class: 'vitals-card detail-ai' });
  card.ariaLabel = title;
  syncChildren(card, [
    h('div', { class: 'detail-ai-head' }, h('h2', {}, title), stoppedTag(d),
      using ? aiSessionsMenu(`ai-sessions:${d.id}`, h('button', { class: 'detail-ai-now', type: 'button', title: allAiNames(aiSessions(d)) },
        h('span', { class: 'dot accent', 'aria-hidden': 'true' }), using), { device: d.id, sessions: () => aiSessions(d) }).el : null),
    h('div', { class: 'list' }, permissions(d), addAiClientRow('aiControl.addSub')),
    record,
  ]);
  return card;
}

// A line about the permissions, in the place of a setting.
const note = (text) => h('div', { class: 'setting-row dense' }, h('p', { class: 'sub' }, text));

// The switch as the device holds it; without one yet, a device running Deskway lets browsers in and a proxied one nobody.
function accessOf(d) {
  const ai = d.ai;
  const allow = ai?.state === 'on';
  return { allow, level: (allow && ai.level) || chosen.get(d.id) || DEFAULT_LEVEL, browser: ai ? !!ai.browser : !isProxied(d),
    admin: isComputer(d) && allow && !!ai.admin };
}

// Every row stays whatever the state, so the card keeps its size: the level can be chosen before AI is on, and
// administrator rights are pressable only while AI is allowed. Turning AI on asks first; turning a right off never does.
function accessSettings(d) {
  const now = accessOf(d);
  const sign = async (change) => {
    try {
      await setSwitch(d, { ...now, ...change });
    } catch (e) {
      if (!signedOut(e)) {
        gotIt(t('devices.notChanged'), t(e instanceof AiSignInRequired ? 'session.signInAgain' : 'common.tryAgain'));
      }
    }
  };
  const ask = (title, text, run) => dialog(title, text, [{ label: t('common.cancel') }, { label: t('devices.allow'), primary: true, run }]);
  const toggle = (label, sub, checked, data, press, disabled = false) => {
    const button = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(checked), 'aria-label': `${label}: ${d.name}`, disabled, ...data }, h('span'));
    button.addEventListener('click', press);
    return settingRow(label, sub, button);
  };
  const browser = toggle(t('access.browser'), null, now.browser, { 'data-access-browser': d.id }, () => sign({ browser: !now.browser }));
  const ai = toggle(t('devices.allowAI'), null, now.allow, { 'data-ai': d.id }, () => now.allow ? sign({ allow: false })
    : ask(t('devices.aiOnTitle', { name: d.name }), t('access.aiOnText'), () => sign({ allow: true })));
  const level = settingRow(t('access.level'), t(isComputer(d) ? 'access.levelSubComputer' : 'access.levelSub'), levelPicker(d, now, sign));
  const rights = isComputer(d) && toggle(t('devices.allowAdmin'), t('devices.allowAdminSub'), now.admin, { 'data-ai-admin': d.id },
    () => now.admin ? sign({ admin: false }) : ask(t('devices.adminOnTitle', { name: d.name }), t('devices.adminOnText'), () => sign({ admin: true })),
    !now.allow);
  return [browser, ai, level, rights].filter(Boolean);
}

// The level as a choice among three (docs/design.md, Input: a menu of radio items). While AI is on a choice signs the
// switch, and shows once the device has it; while it is off it is the level AI will be turned on at.
function levelPicker(d, now, sign) {
  const label = h('span', {}, t(`access.level.${now.level}`));
  const button = h('button', { class: 'btn compact picker', type: 'button', 'data-ai-level': d.id,
    'aria-label': `${t('access.level')}: ${d.name}` }, label, svg(ICONS.chevron));
  return dropdown(`ai-level:${d.id}`, button, (item) => LEVELS.map((level) => item(t(`access.level.${level}`), () => {
    if (level === now.level) return;
    if (now.allow) return void sign({ level });
    chosen.set(d.id, level);
    now.level = level;
    label.textContent = t(`access.level.${level}`);
  }, { checked: level === now.level }))).el;
}
