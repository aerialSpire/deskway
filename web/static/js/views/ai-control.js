// The two AI permissions on a computer's page, and the way to connect a client.
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { signedOut } from '../net.js';
import { AiSignInRequired, setAi } from '../ai-grants.js';
import { dialog, gotIt } from '../views/page-dialogs.js';
import { aiSessions, aiSupported, aiUsing } from './common.js';
import { allAiNames } from '../ui/ai-names.js';
import { settingRow } from '../ui/controls.js';
import { addAiClientRow } from './ai-client.js';

export function aiControl(d) {
  const title = t('aiControl.title');
  const using = aiUsing(d);
  return h('section', { class: 'vitals-card ai-control', 'aria-label': title },
    h('div', { class: 'ai-head' }, h('h2', {}, title),
      using ? h('span', { class: 'ai-now', title: allAiNames(aiSessions(d)) }, h('span', { class: 'dot accent', 'aria-hidden': 'true' }), using) : null),
    aiSupported(d) ? aiSettings(d) : note(t('devices.aiOld')),
    addAiClientRow('aiControl.addSub', 'ai-entry'));
}

// A line about the permissions, in the place of a setting.
const note = (text) => h('div', { class: 'setting-row dense' }, h('p', { class: 'sub' }, text));

// Both permissions use one signed switch. Turning AI on after a local Stop signs
// the computer's resume nonce. Administrator rights are offered only while AI is allowed.
function aiSettings(d) {
  const on = d.ai?.state === 'on';
  const admin = on && !!d.ai.admin;
  const set = async (ai, withAdmin) => {
    try {
      await setAi(d.id, ai, withAdmin);
    } catch (e) {
      if (!signedOut(e)) {
        gotIt(t('devices.notChanged'), t(e instanceof AiSignInRequired ? 'session.signInAgain' : 'common.tryAgain'));
      }
    }
  };
  const toggle = (label, sub, checked, data, ask, turn) => {
    const button = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(checked), 'aria-label': `${label}: ${d.name}`, ...data }, h('span'));
    button.addEventListener('click', () => {
      if (checked) { turn(false); return; }
      dialog(ask.title, ask.text, [{ label: t('common.cancel') }, { label: t('devices.allow'), primary: true, run: () => turn(true) }]);
    });
    return settingRow(label, sub, button);
  };
  const ai = toggle(t('devices.allowAI'), t('devices.allowAISub'), on, { 'data-ai': d.id },
    { title: t('devices.aiOnTitle', { name: d.name }), text: t('devices.aiOnText') }, (yes) => set(yes, false));
  const rights = on ? toggle(t('devices.allowAdmin'), t('devices.allowAdminSub'), admin, { 'data-ai-admin': d.id },
    { title: t('devices.adminOnTitle', { name: d.name }), text: t('devices.adminOnText') }, (yes) => set(true, yes)) : null;
  const stopped = d.ai?.state === 'stopped' ? note(t('devices.aiStopped')) : null;
  return [ai, rights, stopped];
}
