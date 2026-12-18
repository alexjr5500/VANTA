import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearNativeHttpCache, supportsNativeHttpCache, supportsScopedNativeHttpCache } from './nativeSettings';
import { readFileSync } from 'node:fs';

function host(bridge: Record<string, unknown>, light = false) {
  const win = Object.assign(new EventTarget(), { __VANTA_NATIVE_SETTINGS__: { nonce: 'fixture' }, VantaNativeSettings: bridge, setTimeout, clearTimeout });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', { documentElement: { classList: { contains: () => light } } });
  const reply = (requestId: string, ok: boolean) => win.dispatchEvent(new CustomEvent('vanta-http-cache-result', { detail: { requestId, ok } }));
  return reply;
}
afterEach(() => vi.unstubAllGlobals());

describe('Native cache confirmation compatibility', () => {
  it('passes combined scope and light mode and waits for the matching native confirmation', async () => {
    const scoped = vi.fn();
    const legacy = vi.fn();
    const reply = host({ clearHttpCache: legacy, clearHttpCacheWithScope: scoped }, true);
    expect(supportsNativeHttpCache()).toBe(true);
    expect(supportsScopedNativeHttpCache()).toBe(true);
    const result = clearNativeHttpCache(true);
    const [nonce, id, all, light] = scoped.mock.calls[0];
    expect([nonce, all, light]).toEqual(['fixture', true, true]);
    expect(legacy).not.toHaveBeenCalled();
    reply('wrong-request', false);
    reply(id, true);
    await expect(result).resolves.toBe(true);
  });

  it('does not treat cancellation as a successful clear', async () => {
    const scoped = vi.fn();
    const reply = host({ clearHttpCache: vi.fn(), clearHttpCacheWithScope: scoped });
    const result = clearNativeHttpCache();
    const [, id, all, light] = scoped.mock.calls[0];
    expect([all, light]).toEqual([false, false]);
    reply(id, false);
    await expect(result).resolves.toBe(false);
  });

  it('keeps installed APKs compatible with the prior two-argument bridge', async () => {
    const legacy = vi.fn();
    const reply = host({ clearHttpCache: legacy });
    expect(supportsScopedNativeHttpCache()).toBe(false);
    const result = clearNativeHttpCache();
    expect(legacy.mock.calls[0]).toHaveLength(2);
    reply(legacy.mock.calls[0][1], true);
    await expect(result).resolves.toBe(true);
  });

  it('retains native trust checks and removes the double-confirmation overlay', () => {
    const native = readFileSync('../android/app/src/main/java/com/vanta/app/MainActivity.kt', 'utf8');
    const settings = readFileSync('src/app/settings/device/page.tsx', 'utf8');
    expect(native).toContain('nonce != nativeSettingsNonce');
    expect(native).toContain('confirmed && stillTrusted()');
    expect(native).toContain('original.clearCache(true)');
    expect(native).toContain('if (cacheConfirmation != null)');
    expect(settings).toContain('setTarget(null);dialog.current?.close();');
    expect(settings).toContain('if(!await clearNativeHttpCache(scoped))');
    expect(settings).toContain('if(selection===\'all\'&&nativeCache&&!scoped');
  });
});
