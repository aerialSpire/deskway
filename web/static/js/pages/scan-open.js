import { h, svg } from '../core/dom.js';
import { copyableCode } from '../ui/controls.js';
import { t } from '../core/i18n.js';
import { $dialogs } from '../core/page-roots.js';
import { qrcode } from '../../vendor/qrcode.mjs';
import { dialog } from '../ui/page-dialogs.js';
import { waitingCard } from '../ui/waiting.js';

export async function scanOpenDialog(me) {
  const body = h('div', {}, me ? waitingCard() : null);
  const overlay = dialog(t('scanOpen.title'), body, [{ label: t('common.close') }]);
  if (me) {
    try {
      const res = await fetch('/api/me', { cache: 'no-store' });
      if (res.ok) me = await res.json();
    } catch { /* Keep the last address when the server cannot answer. */ }
    if ($dialogs.firstElementChild !== overlay) return;
  }
  const guide = me?.local_mode && me.local_guide_url;
  const url = guide || location.origin + '/';
  const code = qrcode(0, 'M');
  code.addData(url);
  code.make();
  const image = svg(code.createSvgTag({ cellSize: 1, scalable: true }));
  image.setAttribute('shape-rendering', 'crispEdges');
  image.setAttribute('aria-hidden', 'true');
  body.replaceChildren(
    h('div', { class: 'qr' }, image),
    h('p', { class: 'qr-lead' }, t(guide ? 'scanOpen.localLead' : 'scanOpen.lead')),
    h('p', { class: 'qr-addr' }, copyableCode(url)));
}
