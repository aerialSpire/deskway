// One text asked for and sent: an element's new value, the answer to a notification. It stays, with the text, when
// `run` throws, and says why.
import { h } from '../../core/dom.js';
import { formDialog } from '../../ui/page-dialogs.js';

export function textDialog({ title, label, value = '', action, run, required = false }) {
  const field = h('input', { class: 'input', value, 'aria-label': label, required });
  formDialog(title, null, [h('label', { class: 'field-label' }, label, field)], action, async () => { await run(field.value); });
  field.select();
}
