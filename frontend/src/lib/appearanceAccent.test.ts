import { describe, expect, it } from 'vitest';
import { normalizeAccent } from './appearanceAccent';

describe('account accent migration', () => {
  it('preserves gold and violet selections', () => {
    expect(normalizeAccent('gold')).toBe('gold');
    expect(normalizeAccent('violet')).toBe('violet');
  });
  it('maps retired monochrome to violet', () => {
    expect(normalizeAccent('monochrome')).toBe('violet');
  });
  it('rejects unknown values', () => {
    expect(normalizeAccent('blue')).toBeUndefined();
    expect(normalizeAccent(null)).toBeUndefined();
  });
});
