import { describe, expect, it } from 'vitest';
import { ACCENTS, applyAccentToRoot, normalizeAccent } from './appearanceAccent';

describe('account accent migration', () => {
  it.each(ACCENTS)('preserves %s', accent => {
    expect(normalizeAccent(accent)).toBe(accent);
  });
  it.each(ACCENTS.flatMap(from => ACCENTS.filter(to => from !== to).map(to => [from, to] as const)))(
    'switches immediately from %s to %s', (from, to) => {
      const root = { dataset: {} as DOMStringMap };
      applyAccentToRoot(root, from);
      expect(root.dataset.accent).toBe(from);
      applyAccentToRoot(root, to);
      expect(root.dataset.accent).toBe(to);
    },
  );
  it('maps retired monochrome to violet', () => {
    expect(normalizeAccent('monochrome')).toBe('violet');
  });
  it('rejects unknown values', () => {
    expect(normalizeAccent('blue')).toBeUndefined();
    expect(normalizeAccent('red')).toBeUndefined();
    expect(normalizeAccent(null)).toBeUndefined();
  });
});
