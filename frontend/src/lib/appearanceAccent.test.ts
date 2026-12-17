import { describe, expect, it } from 'vitest';
import { applyAccentToRoot, normalizeAccent } from './appearanceAccent';

describe('account accent migration', () => {
  it('preserves all three accent selections', () => {
    expect(normalizeAccent('gold')).toBe('gold');
    expect(normalizeAccent('violet')).toBe('violet');
    expect(normalizeAccent('sapphire')).toBe('sapphire');
  });
  it('switches between all three themes immediately in every direction', () => {
    const root = { dataset: {} as DOMStringMap };
    // Gold→Violet→Sapphire→Gold→Sapphire→Violet→Gold covers every pair.
    for (const accent of ['gold', 'violet', 'sapphire', 'gold', 'sapphire', 'violet', 'gold'] as const) {
      applyAccentToRoot(root, accent);
      expect(root.dataset.accent).toBe(accent);
    }
  });
  it('maps retired monochrome to violet', () => {
    expect(normalizeAccent('monochrome')).toBe('violet');
  });
  it('rejects unknown values', () => {
    expect(normalizeAccent('blue')).toBeUndefined();
    expect(normalizeAccent('red')).toBeUndefined();
    expect(normalizeAccent(null)).toBeUndefined();
  });
});
