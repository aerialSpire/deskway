import { t } from '../core/i18n.js';

// Why a transfer or a clipboard exchange ended, by the code the computer (or this page) gives.
const WHY = {
  locked: 'xfer.why.locked', big: 'xfer.why.big', unsupported: 'xfer.why.unsupported', io: 'xfer.why.io',
  size: 'xfer.why.size', image: 'xfer.why.image', gone: 'xfer.why.gone', net: 'xfer.why.net',
  timeout: 'xfer.why.timeout', denied: 'clip.denied',
};
export const whyText = (code) => t(WHY[code] || 'xfer.failed');
