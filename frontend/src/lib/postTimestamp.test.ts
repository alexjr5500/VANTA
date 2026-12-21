import { describe, expect, it } from 'vitest';
import { formatPostTimestamp, fullPostTimestamp, nextPostTimestampDelay, postTimestampISO } from './postTimestamp';

describe('social post publication date', () => {
  const now = new Date(2026, 11, 19, 12).getTime();
  it('uses compact relative labels only during the first day', () => {
    expect(formatPostTimestamp(now - 1000, now)).toBe('Now');
    expect(formatPostTimestamp(now - 30_000, now)).toBe('30s');
    expect(formatPostTimestamp(now - 900_000, now)).toBe('15m');
    expect(formatPostTimestamp(now - 18_000_000, now)).toBe('5h');
    expect(formatPostTimestamp(now - 86_399_999, now)).toBe('23h');
    expect(formatPostTimestamp(now - 86_400_000, now)).toBe('Dec 18');
    expect(formatPostTimestamp(now - 44 * 86_400_000, now)).toBe('Nov 5');
  });
  it('includes the publication year only when different from the current calendar year', () => {
    expect(formatPostTimestamp(new Date(2025, 11, 18, 12), now)).toBe('Dec 18, 2025');
    expect(formatPostTimestamp(new Date(2025, 11, 31, 9), new Date(2026, 0, 1, 12).getTime())).toBe('Dec 31, 2025');
  });
  it('handles absent, invalid and future timestamps without NaN or negative ages', () => {
    expect(formatPostTimestamp(undefined, now)).toBe('');
    expect(formatPostTimestamp('invalid', now)).toBe('');
    expect(formatPostTimestamp(now + 5000, now)).toBe('Now');
    expect(fullPostTimestamp('invalid')).toBe('');
    expect(postTimestampISO('invalid')).toBeUndefined();
    expect(postTimestampISO('2026-12-19T10:00:00.000Z')).toBe('2026-12-19T10:00:00.000Z');
  });
  it('refreshes at the next display boundary without ticking old posts each second', () => {
    expect(nextPostTimestampDelay(now - 4750, now)).toBe(250);
    expect(nextPostTimestampDelay(now - 59_500, now)).toBe(500);
    expect(nextPostTimestampDelay(now - 86_399_000, now)).toBe(1000);
    expect(nextPostTimestampDelay(now - 44 * 86_400_000, now)).toBeGreaterThan(3600_000);
    expect(nextPostTimestampDelay('invalid', now)).toBeNull();
  });
});
