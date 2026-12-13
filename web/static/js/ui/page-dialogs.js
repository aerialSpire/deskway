import { createDialogs } from './dialogs.js';
import { t } from '../core/i18n.js';
import { signedOut } from '../core/net.js';
import { $dialogs } from '../core/page-roots.js';
import { fileErrorText } from '../models/file-error.js';

export const { closeDialogs, dialogOpen, onDialogClosed, dialog, gotIt, formDialog, nameDialog } =
  createDialogs($dialogs, (error) => signedOut(error) ? null : fileErrorText(error, t('err.noServer')));
