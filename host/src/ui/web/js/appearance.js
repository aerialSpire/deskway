import { store } from './env.js';

export function appearanceOptions(t) {
  return [['system', t('appearance.system')], ['light', t('appearance.light')], ['dark', t('appearance.dark')]];
}

export function followAppearance({ initial, onChange } = {}) {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  let mode = 'system';
  function apply() {
    const dark = mode === 'system' ? system.matches : mode === 'dark';
    const theme = dark ? 'dark' : 'light';
    if (root.dataset.theme === theme) return;
    root.dataset.theme = theme;
    onChange?.(dark);
  }
  function set(choice) {
    mode = choice === 'dark' || choice === 'light' ? choice : 'system';
    apply();
  }
  system.addEventListener('change', () => { if (mode === 'system') apply(); });
  set(initial);
  return { get mode() { return mode; }, set };
}

let browser;

// The browser owns its saved choice. Embedded pages receive theirs from the host.
export function browserAppearance() {
  if (browser) return browser;
  const key = 'deskway.appearance';
  const preference = followAppearance({ initial: store.get(key) });
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) preference.set(store.get(key));
  });
  browser = {
    get mode() { return preference.mode; },
    set(choice) {
      preference.set(choice);
      store.set(key, preference.mode);
    },
  };
  return browser;
}
