// A device's access settings: AI control, one choice among four, beside its name in My devices, and with what AI does
// there on the device's own page (aiCard); and browser access, a setting of that page. All of it is one signed switch
// (core/ai-grants.js, setSwitch); each change signs it once.
import { h, svg } from '../core/dom.js';
import { syncChildren } from '../ui/dom-update.js';
import { t } from '../core/i18n.js';
import { signedOut } from '../core/net.js';
import { AiSignInRequired, setSwitch } from '../core/ai-grants.js';
import { dialog, gotIt } from '../ui/page-dialogs.js';
import { aiSessions, aiSupported, aiUsing } from './common.js';
import { allAiNames } from '../ui/ai-names.js';
import { aiSessionsMenu } from '../ui/ai-sessions.js';
import { ICONS, choiceLabel, settingRow } from '../ui/controls.js';
import { dropdown } from '../ui/menu.js';
import { addAiClientRow } from './ai-client.js';
import { isComputer, isProxied } from '../models/device-kind.js';

// What AI clients may do there (docs/architecture.md, AI control), narrowest first.
const LEVELS = ['off', 'view', 'basic', 'full'];

// Stopped at the computer: said in the card's title line, so the card keeps its size.
const stoppedTag = (d) => d.ai?.state === 'stopped' && aiSupported(d) ? h('span', { class: 'tag warn' }, t('devices.aiStopped')) : null;
const permissions = (d) => aiSupported(d) ? settingRow(t('devices.allowAI'), null, aiPicker(d)) : note(t('devices.aiOld'));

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
  const { ai } = d, allow = ai?.state === 'on';
  return { allow, level: allow ? ai.level : undefined, browser: ai ? !!ai.browser : !isProxied(d), admin: isComputer(d) && allow && !!ai.admin };
}

async function sign(d, change) {
  try {
    await setSwitch(d, { ...accessOf(d), ...change });
  } catch (e) {
    if (!signedOut(e)) gotIt(t('devices.notChanged'), t(e instanceof AiSignInRequired ? 'session.signInAgain' : 'common.tryAgain'));
  }
}

export const allowBrowsers = (d) => sign(d, { browser: true });

// Whether the account's browsers may open the device. AI control goes on by its own choice.
export function browserAccess(d) {
  const { browser } = accessOf(d);
  const button = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(browser),
    'aria-label': `${t('access.browser')}: ${d.name}`, 'data-access-browser': d.id, 'data-keyboard-focus': true, onclick: () => sign(d, { browser: !browser }) }, h('span'));
  return settingRow(t('access.browser'), t('access.browserSub'), button);
}

// Administrator rights belong to Full, though the switch carries them apart: phones and Linux have none to give.
const adminOffered = (d) => isComputer(d) && d.os !== 'linux';
const levelText = (d, level) => level === 'full' && adminOffered(d) ? 'access.level.fullSubAdmin'
  : level === 'basic' && isComputer(d) ? 'access.level.basicSubComputer' : `access.level.${level}Sub`;

// AI control as one choice (docs/design.md, Input: a menu of radio items), each with what it allows. Letting AI do more
// asks first, less never does; the choice shows once the device has it. `named`: the button says that it is about AI,
// where no label stands beside it.
export function aiPicker(d, { named = false } = {}) {
  if (!aiSupported(d)) return null;
  const { allow, level, admin } = accessOf(d), now = allow ? level : 'off';
  const text = t(`access.level.${now}`), says = (level) => named ? t('access.aiIs', { level }) : level;
  const button = h('button', { class: 'btn compact picker', type: 'button', 'data-ai-level': d.id, 'aria-label': `${t('devices.allowAI')}: ${d.name}, ${text}` },
    choiceLabel(says(text), LEVELS.map((level) => says(t(`access.level.${level}`)))), svg(ICONS.chevron));
  const choose = (next) => {
    const change = { allow: next !== 'off', level: next, admin: next === 'full' && adminOffered(d) };
    // Full chosen again gives the administrator rights it was turned on without.
    if (next === now && change.admin === admin) return;
    if (LEVELS.indexOf(next) < LEVELS.indexOf(now)) return void sign(d, change);
    const permissions = t(change.admin ? 'devices.adminOnText' : 'access.aiOnText');
    dialog(t('devices.aiOnTitle', { name: d.name }), permissions + ' ' + t('access.aiData'),
      [{ label: t('common.cancel') }, { label: t('devices.allow'), primary: true, run: () => sign(d, change) }]);
  };
  return dropdown(`ai-level:${d.id}`, button, (item) => LEVELS.map((next) => item(
    t(`access.level.${next}`), () => choose(next), { key: next, sub: next === 'off' ? null : t(levelText(d, next)), checked: next === now, attrs: { 'data-level': next } })), { keyboard: true }).el;
}
