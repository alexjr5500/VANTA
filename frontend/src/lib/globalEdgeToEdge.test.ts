import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('Global Android edge-to-edge source contract', () => {
  const shell = read('src/components/AppLayout.tsx');
  const bridge = read('src/lib/nativeSettings.ts');
  const css = read('src/app/globals.css');

  it('opts in globally before rendering either auth or app routes', () => {
    expect(shell).toContain('useGlobalSystemBars();');
    expect(shell.indexOf('useGlobalSystemBars();')).toBeLessThan(shell.indexOf('if (isAuthPage ||'));
    expect(shell).toContain('vanta-edge-auth-shell');
    expect(bridge).toContain('setGlobalSystemBars?.(nonce, active');
    expect(bridge).toContain("window.addEventListener('vanta-native-settings-ready', ready)");
  });
  it('gates shared safe-area styles on the new APK and preserves the old auth layout', () => {
    expect(css).toContain('.vanta-edge-auth-shell { display: contents; }');
    expect(css).toContain('html.vanta-native-global-edge');
    expect(css).toContain('data-vanta-edge-surface="standard"');
    expect(css).toContain('data-vanta-edge-nav="hidden"');
    expect(shell).toContain('data-vanta-edge-surface=');
    expect(shell).toContain('data-vanta-edge-nav=');
  });
  it('keeps shared navigation, chat and payment controls within the safe area', () => {
    for (const selector of ['.vanta-settings-nav', '.vanta-creator-bottom-nav', '.chat-screen', '.vanta-entity-create footer', '.vanta-shop-screen footer', '.vanta-comment-composer']) {
      expect(css).toContain(selector);
    }
    expect(css).toContain('html.vanta-native-global-edge:not(.vanta-native-chat-edge) .chat-screen');
    expect(css).toContain('--vanta-edge-safe-top');
    expect(css).toContain('--vanta-edge-safe-bottom');
  });
  it('uses native insets on full-bleed media surfaces with browser fallback', () => {
    for (const route of ['src/app/stories/[id]/page.tsx', 'src/app/live/[streamId]/page.tsx', 'src/app/live/go-live/page.tsx', 'src/app/reels/[id]/page.tsx']) {
      const source = read(route);
      expect(source).toContain('var(--vanta-edge-safe-top,env(safe-area-inset-top))');
      expect(source).toContain('var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom))');
    }
  });
});
