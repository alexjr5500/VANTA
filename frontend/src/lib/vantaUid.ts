import { openVantaTextShare } from './homeProfilePostShare';

export function isVantaUid(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{11}$/.test(value);
}

export function formatVantaUid(uid: string): string {
  return isVantaUid(uid) ? uid.replace(/^(\d{4})(\d{4})(\d{4})$/, '$1 $2 $3') : '';
}

export async function copyVantaUid(uid: string): Promise<void> {
  if (!isVantaUid(uid) || typeof navigator.clipboard?.writeText !== 'function') {
    throw new Error('Could not copy UID');
  }
  await navigator.clipboard.writeText(uid);
}

export async function shareVantaUid(uid: string): Promise<void> {
  if (!isVantaUid(uid)) throw new Error('Invalid UID');
  await openVantaTextShare('VANTA UID: ' + uid);
}
