import { h } from '../core/dom.js';

import { passwordCharacters, passwordKeys, validPassword } from '../core/host-key.js';
import { passwordField } from '../ui/password-field.js';
import { LoginKeySaveError, saveLogin, serverIdentity, withLoginLock } from '../core/controller-login.js';
import { hexOf, sha256 } from '../core/auth-messages.js';
import { t } from '../core/i18n.js';
import { api } from '../core/net.js';
import { state, setView } from '../frames/app/state.js';
import { redrawSinglePage, translatedError } from './common.js';
import { busy, waitingCard } from '../ui/waiting.js';

export function captureSetupLink(derive = passwordKeys, save = saveLogin) {
  if (location.pathname !== '/setup') return null;
  let code = new URLSearchParams(location.hash.slice(1)).get('c');
  history.replaceState(history.state, '', location.pathname + location.search);
  let submitting = false;
  let setup;
  return {
    restoreLink() {
      if (code) history.replaceState(history.state, '', location.pathname + location.search + '#' + new URLSearchParams({ c: code }));
    },
    async details() {
      if (!code) return new Response(null, { status: 410 });
      const digest = hexOf(await sha256(code));
      const response = await api('GET', '/api/setup?c=' + encodeURIComponent(digest));
      if (response.ok) setup = await response.clone().json();
      return response;
    },
    async redeem(password, fields) {
      if (!code || !setup || submitting) return;
      submitting = true;
      try {
        const keys = await derive(password, setup.salt, serverIdentity(setup));
        return await withLoginLock(async () => {
          const res = await api('POST', '/api/setup', { code, ...fields, login: keys.login });
          if (res.ok || res.status === 410) code = null;
          return save(res, keys);
        });
      } finally {
        submitting = false;
      }
    },
  };
}

export async function showSetup(link, signedIn, showLogin) {
  setView('setup');
  let title = 'setup.title';
  let drawBody = () => waitingCard();
  let formFocus = null;
  const redraw = () => {
    if (state.view !== 'setup') return;
    redrawSinglePage('setup', title, redraw, drawBody, { fallbackFocus: formFocus });
  };
  const back = () => h('a', { class: 'btn text', href: '/' }, t('wait.back'));
  const statusKey = (status) => {
    if (status === 410) return 'setup.invalid';
    if (status === 429) return 'err.tooMany';
    return 'err.notSaved';
  };
  const failure = (key) => {
    title = 'setup.title';
    formFocus = null;
    drawBody = () => h('div', { class: 'form' }, h('div', { class: 'error', role: 'alert' }, t(key)), back());
    redraw();
  };
  redraw();
  let details;
  try {
    const res = await link.details();
    if (!res.ok) return failure(statusKey(res.status));
    details = await res.json();
  } catch {
    return failure('err.noServer');
  }

  const redeem = async (password, fields) => {
    const res = await link.redeem(password, fields);
    if (res.ok) {
      history.replaceState(history.state, '', '/');
      await signedIn(res.binding);
    }
    return res;
  };
  title = details.kind === 'reset' ? 'setup.resetTitle' : 'setup.title';
  // Keep the controls across redraws so their values and the submit button's state survive.
  const name = details.name
    ? h('input', { class: 'input', autocomplete: 'username', value: details.name, readonly: true })
    : h('input', { class: 'input', autocomplete: 'username', maxlength: 32, required: true, autocapitalize: 'none', spellcheck: 'false' });
  const display = h('input', { class: 'input', autocomplete: 'nickname', maxlength: 20 });
  const secret = (id) => h('input', { class: 'input', id, type: 'password', autocomplete: 'new-password', required: true });
  const pass = secret('setup-password');
  const again = secret('setup-password-again');
  const passField = passwordField(pass, t);
  const againField = passwordField(again, t);
  const { el: error, say, translate: translateError } = translatedError();
  const submit = h('button', { class: 'btn primary block', type: 'submit' });
  const onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    say('');
    if (!details.name && !/^[A-Za-z0-9._-]{2,32}$/.test(name.value.trim())) return say('signin.rule');
    if (!passwordCharacters(pass.value) || !passwordCharacters(again.value)) return say('pw.characters');
    if (!validPassword(pass.value)) return say('pw.rule');
    if (pass.value.normalize('NFC') !== again.value.normalize('NFC')) return say('pw.mismatch');
    await busy(submit, async () => {
      try {
        const res = await redeem(pass.value, {
          name: details.name ? undefined : name.value.trim(),
          display: display.value.trim(),
        });
        if (res.ok) return;
        if (res.status === 410) return failure('setup.invalid');
        say(res.status === 409 ? 'signin.taken' : statusKey(res.status));
      } catch (e) {
        if (e instanceof LoginKeySaveError) {
          history.replaceState(history.state, '', '/');
          showLogin(details.kind === 'reset' ? 'setup.resetSaved' : 'setup.accountSaved');
          return;
        }
        say('err.noServer');
      }
    });
  };
  drawBody = () => {
    translateError();
    passField.translate();
    againField.translate();
    submit.textContent = t('setup.submit');
    return h('form', { class: 'form setup', onsubmit },
      h('div', { class: 'fields' },
        h('label', {}, t('login.user'), name, details.name ? null : h('span', { class: 'hint' }, t('signin.rule'))),
        h('label', {}, t('members.display'), display),
        h('div', { class: 'password-entry' }, h('label', { for: pass.id }, t('pw.new')), passField.el),
        h('div', { class: 'password-entry' }, h('label', { for: again.id }, t('pw.again')), againField.el)),
      error, submit, back());
  };
  formFocus = details.name ? pass : name;
  redraw();
}
