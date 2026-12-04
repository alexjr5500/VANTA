import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const shell = read('src/components/AppLayout.tsx');
const layout = read('src/app/creator/layout.tsx');
const css = read('src/app/globals.css');

describe('Creator Studio responsive layout contract', () => {
  it('uses one bounded content scroller and an in-flow header and app footer', () => {
    expect(shell).toContain("const isCreatorStudio = pathname === '/creator' || Boolean(pathname?.startsWith('/creator/'));");
    expect(shell).toContain("const isImmersiveSurface = isCreatorStudio ||");
    expect(shell).toContain("isCreatorStudio && 'px-0 py-0'");
    expect(shell).toContain("isCreatorStudio ? 'relative shrink-0 vanta-creator-bottom-nav'");
    expect(shell).toContain("const hideBottomNav = !persistentBottomNav && bottomNavHidden;");
    expect(layout).toContain('data-vanta-creator-scroll');
    expect(layout).toContain('min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden');
    expect(layout).not.toContain('fixed inset-x-0 top-0');
    expect(layout).not.toContain('pt-[calc(env(safe-area-inset-top)+3.5rem)]');
  });
  it('resets content scroll across routes without remounting the shell and supports drawer back and keyboard navigation', () => {
    expect(shell).toContain("key={isCreatorStudio ? '/creator' : isAdminConsole ? '/admin' : pathname}");
    expect(layout).toContain("scrollRef.current?.scrollTo({ top: 0, left: 0, behavior: 'auto' })");
    expect(layout).toContain('aria-modal="true"');
    expect(layout).toContain('data-vanta-back-close');
    expect(layout).toContain("event.key === 'Escape'");
    expect(layout).toContain('aria-current={active');
    expect(layout).toContain('min-[1024px]:flex');
  });
  it('owns safe areas and surfaces only inside Creator Studio', () => {
    expect(css).toContain('html.vanta-native-android .vanta-creator-shell { --studio-safe-top: 0px; }');
    expect(css).toContain('html.vanta-native-android .vanta-creator-bottom-nav { padding-bottom: 0; }');
    expect(css).toContain('[data-vanta-console-workspace="creator"].vanta-creator-workspace');
    expect(css).toContain('.vanta-creator-page .vc-console-section');
    expect(css).toContain('.vanta-creator-page :where(.skeleton, [aria-busy="true"] .animate-pulse)');
  });
  it('uses mobile content cards until the table has enough space and removes duplicate Rewards title', () => {
    const content = read('src/app/creator/content/page.tsx');
    const rewards = read('src/app/creator/rewards/page.tsx');
    expect(content).toContain('hidden min-[1200px]:block');
    expect(content).toContain('min-[1200px]:hidden');
    expect(content).toContain('p-0 overflow-x-auto');
    expect(rewards).not.toContain('>Follower Rewards</h1>');
  });
});
