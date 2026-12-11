// The two AI permissions of one computer (the workspace's AI tool).
import { h, svg } from '../dom.js';
import { t } from '../i18n.js';
import { signedOut } from '../net.js';
import { AiSignInRequired, setAi } from '../ai-grants.js';
import { dialog, gotIt } from '../views/page-dialogs.js';
import { aiSupported } from './common.js';
import { computerIcon, settingRow } from '../ui/controls.js';

export function aiControl(d) {
  return h('section', { class: 'ai-control', 'aria-label': d.name, 'data-computer': d.id },
    // Stopped at the computer: said beside its name, so the card keeps its size.
    h('h4', {}, svg(computerIcon(d)), h('bdi', {}, d.name),
      d.ai?.state === 'stopped' && aiSupported(d) ? h('span', { class: 'tag warn' }, t('devices.aiStopped')) : null),
    h('div', { class: 'list' }, aiSupported(d) ? aiSettings(d) : note(t('devices.aiOld'))));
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
      await setAi(d.id, ai, withAdmin);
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
