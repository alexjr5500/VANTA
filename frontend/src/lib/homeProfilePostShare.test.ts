import { afterEach, describe, expect, it, vi } from 'vitest';
import { openHomeProfilePostShare } from './homeProfilePostShare';

const url = 'https://vanta.example/post/123';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function nativeHost(ok: boolean | null) {
  const host = Object.assign(new EventTarget(), { setTimeout, clearTimeout, __VANTA_NATIVE_SHARE_NONCE: 'nonce' });
  const shareText = vi.fn((text: string, nonce: string, requestId: string) => {
    if (ok !== null) host.dispatchEvent(new CustomEvent('vanta-native-share-result', { detail: { requestId, ok } }));
  });
  vi.stubGlobal('window', Object.assign(host, { VantaNative: { shareText } }));
  return { host, shareText };
}

describe('home/profile post native sharing', () => {
  it('opens the Android chooser with the link and caption without copying', async () => {
    const { shareText } = nativeHost(true);
    const share = vi.fn();
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { share, clipboard: { writeText } });
    await openHomeProfilePostShare(url, 'Caption');
    expect(shareText).toHaveBeenCalledOnce();
    expect(shareText).toHaveBeenCalledWith('Caption\n' + url, 'nonce', expect.any(String));
    expect(share).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('keeps the link within Android payload limits', async () => {
    const { shareText } = nativeHost(true);
    await openHomeProfilePostShare(url, 'a'.repeat(5000));
    const payload = shareText.mock.calls[0][0];
    expect(payload.length).toBeLessThanOrEqual(4096);
    expect(payload.endsWith(url)).toBe(true);
  });

  it('uses browser sharing when no Android bridge is present', async () => {
    vi.stubGlobal('window', {});
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { share });
    await openHomeProfilePostShare(url, 'Caption');
    expect(share).toHaveBeenCalledWith({ title: 'VANTA', text: 'Caption', url });
  });

  it('does not silently copy on unsupported devices', async () => {
    vi.stubGlobal('window', {});
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await expect(openHomeProfilePostShare(url)).rejects.toThrow('Device sharing is unavailable');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('reports a failed Android chooser', async () => {
    nativeHost(false);
    await expect(openHomeProfilePostShare(url)).rejects.toThrow('Android could not open');
  });

  it('ignores unrelated acknowledgements and times out', async () => {
    vi.useFakeTimers();
    const { host } = nativeHost(null);
    const promise = openHomeProfilePostShare(url);
    const rejected = expect(promise).rejects.toThrow('timed out');
    host.dispatchEvent(new CustomEvent('vanta-native-share-result', { detail: { requestId: 'other', ok: true } }));
    await vi.advanceTimersByTimeAsync(15000);
    await rejected;
  });

  it('preserves browser cancellation for the page to ignore', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { share: vi.fn().mockRejectedValue(new DOMException('Cancelled', 'AbortError')) });
    await expect(openHomeProfilePostShare(url)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
