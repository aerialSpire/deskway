// The two AI permissions of one computer: in My devices, and with what AI does there on the computer's
// own page (aiCard).
import { h } from '../core/dom.js';
import { computerRows } from '../ui/computer-row.js';
import { syncChildren } from '../ui/dom-update.js';
import { t } from '../core/i18n.js';
import { signedOut } from '../core/net.js';
import { AiSignInRequired, setSwitch } from '../core/ai-grants.js';
import { dialog, gotIt } from '../ui/page-dialogs.js';
import { aiSessions, aiSupported, aiUsing } from './common.js';
import { allAiNames } from '../ui/ai-names.js';
import { settingRow } from '../ui/controls.js';
import { addAiClientRow } from './ai-client.js';

// Stopped at the computer: said beside its name, so the card keeps its size.
const stoppedTag = (d) => d.ai?.state === 'stopped' && aiSupported(d) ? h('span', { class: 'tag warn' }, t('devices.aiStopped')) : null;
const permissions = (d) => aiSupported(d) ? aiSettings(d) : note(t('devices.aiOld'));

export function aiControls(parent) {
  const render = computerRows(parent, d => [h('div', { class: 'list' }, permissions(d))],
    { className: 'ai-control', level: 4, tag: stoppedTag });
  return (devices, before, after) => render(devices.map(computer => ({
    computer, fields: [computer.name, aiSupported(computer), computer.ai?.state, computer.ai?.admin],
  })), before, after);
}

// AI on a computer's page: who works there now, the permissions, the way to connect a client, and the record of what
// AI did there (tools/ai/record.js, kept by the page).
export function aiCard(d, record) {
  const title = t('workspace.ai'), using = aiUsing(d);
  const card = record.parentElement ?? h('section', { class: 'vitals-card detail-ai' });
  card.ariaLabel = title;
  syncChildren(card, [
    h('div', { class: 'detail-ai-head' }, h('h2', {}, title), stoppedTag(d),
      using ? h('span', { class: 'detail-ai-now', title: allAiNames(aiSessions(d)) }, h('span', { class: 'dot accent', 'aria-hidden': 'true' }), using) : null),
    h('div', { class: 'list' }, permissions(d), addAiClientRow('aiControl.addSub')),
    record,
  ]);
  return card;
}

// A line about the permissions, in the place of a setting.
const note = (text) => h('div', { class: 'setting-row dense' }, h('p', { class: 'sub' }, text));

// Both permissions use one signed switch. Turning AI on after a local Stop signs
// the computer's resume nonce. Administrator rights can be turned on only while AI is allowed; the row stays, so
// the card keeps its size whatever the state.
function aiSettings(d) {
  const on = d.ai?.state === 'on';
  const admin = on && !!d.ai.admin;
  const set = async (ai, withAdmin) => {
    try {
      await setSwitch(d, { allow: ai, level: d.ai?.level || 'full', browser: d.ai?.browser ?? d.access === 'native', admin: withAdmin });
    } catch (e) {
      if (!signedOut(e)) {
        gotIt(t('devices.notChanged'), t(e instanceof AiSignInRequired ? 'session.signInAgain' : 'common.tryAgain'));
      }
    }
  };
  const toggle = (label, sub, checked, data, ask, turn, disabled = false) => {
    const button = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(checked), 'aria-label': `${label}: ${d.name}`, disabled, ...data }, h('span'));
    button.addEventListener('click', () => {
      if (checked) { turn(false); return; }
      dialog(ask.title, ask.text, [{ label: t('common.cancel') }, { label: t('devices.allow'), primary: true, run: () => turn(true) }]);
    });
    return settingRow(label, sub, button);
  };
  const ai = toggle(t('devices.allowAI'), t('devices.allowAISub'), on, { 'data-ai': d.id },
    { title: t('devices.aiOnTitle', { name: d.name }), text: t('devices.aiOnText') }, (yes) => set(yes, false));
  const rights = toggle(t('devices.allowAdmin'), t('devices.allowAdminSub'), admin, { 'data-ai-admin': d.id },
    { title: t('devices.adminOnTitle', { name: d.name }), text: t('devices.adminOnText') }, (yes) => set(true, yes), !on);
  return [ai, rights];
}
