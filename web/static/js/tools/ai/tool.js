// The account owns the settings. Activity records stay on each computer's detail page.
import { h } from '../../core/dom.js';
import { t } from '../../core/i18n.js';
import { statusFor } from '../../ui/computer-status.js';
import { aiControls } from '../../pages/ai-control.js';

export function aiPermissions(devices) {
  const section = h('section', { class: 'ai-permissions', 'data-section': 'permissions' });
  aiControls(section)(devices.map(d => ({ ...d, status: statusFor(null, d) })),
    h('h2', { class: 'section-title' }, t('ai.permissions')));
  return section;
}
