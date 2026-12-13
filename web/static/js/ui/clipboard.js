import { copyText } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { toast } from './toast.js';

export async function copyToClipboard(text, signal) {
  const copied = await copyText(text);
  if (!copied && !signal?.aborted) toast(t('clip.writeDenied'));
  return copied;
}
