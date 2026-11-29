import { describe, expect, it } from 'vitest';
import { bottomNavScrollDecision, rememberRouteOffset, takeRouteOffset } from './navigationInteraction';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('navigation interaction policies', () => {
  it('keeps navigation visible on initial restored scroll and ignores jitter', () => {
    expect(bottomNavScrollDecision(undefined, 640)).toBeNull();
    expect(bottomNavScrollDecision(640, 644)).toBeNull();
    expect(bottomNavScrollDecision(640, 655)).toBe(true);
    expect(bottomNavScrollDecision(655, 630)).toBe(false);
    expect(bottomNavScrollDecision(20, 0)).toBe(false);
  });
  it('restores bounded route offsets only for history navigation', () => {
    const offsets = new Map<string, number>();
    rememberRouteOffset(offsets, '/bookmarks', 420);
    expect(takeRouteOffset(offsets, '/bookmarks', true)).toBe(420);
    expect(takeRouteOffset(offsets, '/bookmarks', false)).toBe(0);
    expect(takeRouteOffset(offsets, '/notifications', true)).toBe(0);
    rememberRouteOffset(offsets, '/bad', -1);
    expect(offsets.has('/bad')).toBe(false);
    for (let i = 0; i < 50; i++) rememberRouteOffset(offsets, '/post/' + i, i);
    expect(offsets.size).toBe(40);
    expect(offsets.has('/bookmarks')).toBe(false);
  });
  it('retains the chat back-handler priority and prevents hidden navigation focus', () => {
    const shell = readFileSync(resolve(process.cwd(), 'src/components/AppLayout.tsx'), 'utf8');
    const chat = readFileSync(resolve(process.cwd(), 'src/app/chat/page.tsx'), 'utf8');
    expect(shell).toContain('if (event.defaultPrevented) return;');
    expect(shell).toContain("if (top.getAttribute('aria-busy') === 'true') return;");
    expect(shell).toContain('tabIndex={hideBottomNav ? -1 : undefined}');
    expect(shell).toContain('persistentBottomNav || reduceMotion ? 0 : 0.22');
    expect(chat).toContain("window.addEventListener('vanta-native-back', onNativeBack, true)");
  });
});
