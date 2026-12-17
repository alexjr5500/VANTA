import { describe, expect, it } from 'vitest';
import { applyAccentToRoot, normalizeAccent } from './appearanceAccent';

describe('account accent migration', () => {
  it('preserves gold and violet selections', () => {
    expect(normalizeAccent('gold')).toBe('gold');
    expect(normalizeAccent('violet')).toBe('violet');
  });
  it('switches both ways immediately on the same root', () => {
    const root = { dataset: {} as DOMStringMap };
    for (const accent of ['gold', 'violet', 'gold', 'violet'] as const) {
      applyAccentToRoot(root, accent);
      expect(root.dataset.accent).toBe(accent);
    }
  });
  it('maps retired monochrome to violet', () => {
    expect(normalizeAccent('monochrome')).toBe('violet');
  });
  it('rejects unknown values', () => {
    expect(normalizeAccent('blue')).toBeUndefined();
    expect(normalizeAccent(null)).toBeUndefined();
  });
});
