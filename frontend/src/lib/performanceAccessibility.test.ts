import { describe, expect, it } from 'vitest';
import { parseBooleanPreference, parseChoicePreference } from './accessibilityPreferences';
import { isConstrainedNetwork, feedPaginationMargin } from './networkBudget';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');

describe('performance and accessibility policies', () => {
  it('distinguishes explicit false from missing or corrupt settings', () => {
    expect(parseBooleanPreference('false')).toBe(false);
    expect(parseBooleanPreference('true')).toBe(true);
    expect(parseBooleanPreference(null)).toBeNull();
    expect(parseBooleanPreference('invalid')).toBeNull();
    expect(parseChoicePreference('large', ['medium', 'large'], 'medium')).toBe('large');
    expect(parseChoicePreference('invalid', ['medium', 'large'], 'medium')).toBe('medium');
  });
  it('conserves data on slow connections without degrading unknown networks', () => {
    for (const effectiveType of ['slow-2g', '2g', '3g']) expect(isConstrainedNetwork({ effectiveType })).toBe(true);
    expect(isConstrainedNetwork({ effectiveType: '4g', saveData: true })).toBe(true);
    expect(isConstrainedNetwork({ effectiveType: '4g' })).toBe(false);
    expect(isConstrainedNetwork()).toBe(false);
  });
  it('avoids speculative feed pagination until network and preferences permit it', () => {
    expect(feedPaginationMargin(false, false, false)).toBe('0px');
    expect(feedPaginationMargin(true, true, false)).toBe('0px');
    expect(feedPaginationMargin(true, false, true)).toBe('0px');
    expect(feedPaginationMargin(true, false, false)).toBe('500px');
  });
  it('keeps preference writes behind hydration and targets the actual skip destination', () => {
    const context = read('context/AccessibilityContext.tsx');
    expect(context).toContain('if (!hydrated) return;');
    expect(context).toContain("document.getElementById('main-content')");
    expect(context).toContain('role="alert"');
    expect(context).toContain('MotionConfig reducedMotion=');
    expect(read('app/globals.css')).toContain('html.light.high-contrast');
  });
  it('avoids per-tick React updates and preserves manual video controls', () => {
    const media = read('components/social/PostMedia.tsx');
    expect(media).not.toContain('setProgress(');
    expect(media).toContain('progressRef.current.style.width');
    expect(media).toContain("preload={conserveFeedData ? 'none' : preload}");
    expect(media).toContain('onPlay={() => setPlaying(true)}');
    expect(media).toContain('onKeyDown={event =>');
    expect(read('app/reels/page.tsx')).toContain('const networkSaveData = useConstrainedNetwork();');
  });
});
