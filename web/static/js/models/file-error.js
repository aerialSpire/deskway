import { t } from '../core/i18n.js';

const contentErrors = {
  timeout: 'files.contentTimeout', changed: 'files.error.stale', size: 'files.error.io',
  protocol: 'files.error.io', integrity: 'files.transfer.integrity', expired: 'files.error.stale',
  cancelled: 'files.transfer.cancelled', not_regular: 'files.transfer.notRegular',
};

export function fileErrorText(error, fallback = error.message) {
  if (error.shown) return error.message;
  if (error.why === 'disconnected') return t('files.disconnected');
  if (error.why) return t((error.name === 'FileContentError' && contentErrors[error.why]) || 'files.error.' + error.why);
  return fallback;
}
