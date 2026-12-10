import { createDialogs } from '../ui/dialogs.js';
import { t } from '../i18n.js';
import { signedOut } from '../net.js';
import { $dialogs } from '../page-roots.js';
import { fileErrorText } from './file-error.js';

export const { closeDialogs, dialogOpen, onDialogClosed, dialog, gotIt, formDialog, nameDialog } =
  createDialogs($dialogs, (error) => signedOut(error) ? null : fileErrorText(error, t('err.noServer')));
