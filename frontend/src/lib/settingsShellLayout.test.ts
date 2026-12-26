import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isSettingsPage } from './settingsPersistence';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const shell = read('src/components/AppLayout.tsx');
const css = read('src/app/globals.css');
const hub = read('src/app/profile/settings/page.tsx');

describe('Settings shared shell layout contract', () => {
  it('uses persistent navigation on both settings hubs and nested settings routes only', () => {
    for (const route of ['/settings', '/profile/settings', '/settings/account', '/settings/security/recovery', '/settings/privacy', '/settings/notifications', '/settings/content', '/settings/chat', '/settings/language', '/settings/about']) {
      expect(isSettingsPage(route)).toBe(true);
    }
    for (const route of ['/home', '/discover', '/profile', '/profile/editprofile', '/reels', '/chat', '/balance', '/settings-other']) {
      expect(isSettingsPage(route)).toBe(false);
    }
    expect(shell).toContain("const persistentSettingsNav = isSettingsPage(pathname || '');");
    expect(shell).toContain('const hideBottomNav = !persistentBottomNav && bottomNavHidden;');
    expect(shell).toContain('if (persistentBottomNav) return;');
    expect(shell).toContain('const persistentBottomNav = persistentSettingsNav || isCreatorStudio || isConnections;');
  });

  it('keeps Appearance in the settings shell but hides its bottom navigation only', () => {
    expect(isSettingsPage('/settings/appearance')).toBe(true);
    expect(shell).toContain("const isAppearanceSettings = pathname === '/settings/appearance';");
    expect(shell).toContain('const showBottomNav = !isAdminConsole && !isAppearanceSettings');
    expect(shell).toContain("persistentSettingsNav && (showBottomNav ? 'pb-4'");
  });

  it('allocates the actual footer height rather than overlaying settings content', () => {
    expect(shell).toContain("persistentSettingsNav ? 'relative shrink-0 vanta-settings-nav' : isCreatorStudio ? 'relative shrink-0 vanta-creator-bottom-nav'");
    expect(shell).toContain("persistentSettingsNav && 'vanta-settings-viewport'");
    expect(shell).toContain("persistentSettingsNav && (showBottomNav ? 'pb-4'");
    expect(css).toMatch(/\.vanta-settings-viewport\s*\{\s*height:\s*var\(--vanta-vh, 100dvh\);/);
  });

  it('removes only the obsolete page-level footer reservation and retains the native/web inset distinction', () => {
    expect(css).toMatch(/\.vanta-settings-content\s*>\s*\.pb-24\s*\{\s*padding-bottom:\s*0;/);
    expect(hub).not.toContain('pb-[calc(5rem+env(safe-area-inset-bottom))]');
    expect(hub).not.toContain('min-h-[70vh]');
    expect(shell).toContain('pb-[var(--vanta-native-safe-bottom,env(safe-area-inset-bottom,0px))]');
    expect(css).toMatch(/html\.vanta-native-android\s+\.vanta-settings-nav\s*\{\s*padding-bottom:\s*0;/);
  });
});
