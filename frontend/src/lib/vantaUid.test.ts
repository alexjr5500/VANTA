import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyVantaUid, formatVantaUid, isVantaUid, shareVantaUid } from './vantaUid';

afterEach(() => vi.unstubAllGlobals());
describe('VANTA UID display and actions', () => {
  const uid = '583921648072';
  it('formats the same 12 digits without changing the underlying value', () => {
    expect(isVantaUid(uid)).toBe(true);
    expect(formatVantaUid(uid)).toBe('5839 2164 8072');
    expect(formatVantaUid('123')).toBe('');
    expect(isVantaUid('083921648072')).toBe(false);
  });
  it('copies only the exact UID', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await copyVantaUid(uid);
    expect(writeText).toHaveBeenCalledWith(uid);
    await expect(copyVantaUid('123')).rejects.toThrow();
    expect(writeText).toHaveBeenCalledTimes(1);
  });
  it('shares only the UID through the browser chooser', async () => {
    vi.stubGlobal('window', {});
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { share });
    await shareVantaUid(uid);
    expect(share).toHaveBeenCalledWith({ title: 'VANTA', text: 'VANTA UID: ' + uid });
  });
  it('shares via existing Android bridge without sending email, username or token', async () => {
    const host = Object.assign(new EventTarget(), { setTimeout, clearTimeout, __VANTA_NATIVE_SHARE_NONCE: 'nonce' });
    const shareText = vi.fn((_text: string, _nonce: string, requestId: string) => {
      host.dispatchEvent(new CustomEvent('vanta-native-share-result', { detail: { requestId, ok: true } }));
    });
    vi.stubGlobal('window', Object.assign(host, { VantaNative: { shareText } }));
    await shareVantaUid(uid);
    expect(shareText).toHaveBeenCalledWith('VANTA UID: ' + uid, 'nonce', expect.any(String));
  });
});
