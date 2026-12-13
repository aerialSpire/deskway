import { copyText } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { toast } from './toast.js';

export async function copyToClipboard(text) {
  if (!await copyText(text)) toast(t('clip.denied'));
}
