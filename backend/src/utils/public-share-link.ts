import { requireAppOrigin } from './app-origin';
import * as QRCode from 'qrcode';

/** Share a public resource using the configured canonical frontend origin.
 * Do not use arbitrary request-provided URLs or Host headers. */
export async function publicShareLink(kind: 'profile' | 'communities', key: string) {
  const shareUrl = new URL('/' + kind + '/' + encodeURIComponent(key), requireAppOrigin()).href;
  const qrCode = await QRCode.toDataURL(shareUrl, { width: 320, margin: 4, errorCorrectionLevel: 'M' });
  return { shareUrl, qrCode };
}
