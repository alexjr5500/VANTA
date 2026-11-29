import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('Reels native edge-to-edge layout contract', () => {
  it('opts in only for the feed and nested reel routes, with older APK compatibility', () => {
    const shell = read('src/components/AppLayout.tsx');
    const bridge = read('src/lib/nativeSettings.ts');
    expect(shell).toContain("useReelsSystemBars(pathname === '/reels' || Boolean(pathname?.startsWith('/reels/')))");
    expect(bridge).toContain('setReelsSystemBars?.(nonce, enabled)');
    expect(bridge).toContain("window.addEventListener('vanta-native-settings-ready', ready)");
    expect(bridge).toContain('apply(false)');
  });
  it('reserves system-bar space for controls, not the video surface', () => {
    const feed = read('src/app/reels/page.tsx');
    const detail = read('src/app/reels/[id]/page.tsx');
    const css = read('src/app/globals.css');
    expect(feed).toContain('vanta-reels-edge-header');
    expect(feed).toContain('vanta-reels-edge-top-actions');
    expect(feed).toContain('--vanta-native-reel-action-offset');
    expect(detail).toContain('var(--vanta-edge-safe-top,env(safe-area-inset-top))');
    expect(detail).toContain('var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom))');
    expect(css).toContain('html.vanta-native-reels-edge .vanta-comment-composer');
  });
});
