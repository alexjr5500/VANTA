import { describe, expect, it } from 'vitest';
import { appendLiveTransientItem, expireLiveTransientItems, nextLiveTransientExpiry, type LiveTransientEntry } from './liveTransientItems';

describe('live transient effects', () => {
  it('bounds retained visual effects during a flood and tracks only their earliest expiry', () => {
    let entries: LiveTransientEntry<number>[] = [];
    for (let i = 0; i < 10000; i++) entries = appendLiveTransientItem(entries, i, i, 2600, 12);
    expect(entries.map(entry => entry.item)).toEqual(Array.from({ length: 12 }, (_, i) => 9988 + i));
    expect(nextLiveTransientExpiry(entries)).toBe(12588);
    expect(expireLiveTransientItems(entries, 12588)).toHaveLength(11);
    expect(expireLiveTransientItems(entries, 12600)).toEqual([]);
  });
  it('preserves the original reference when no effect has expired', () => {
    const entries = appendLiveTransientItem([], 'heart', 100, 900, 8);
    expect(expireLiveTransientItems(entries, 999)).toBe(entries);
    expect(expireLiveTransientItems(entries, 1000)).toEqual([]);
  });
  it('replaces old join notices and ignores expired items', () => {
    const old = appendLiveTransientItem([], 'old', 0, 2600, 1);
    const fresh = appendLiveTransientItem(old, 'new', 1000, 2600, 1);
    expect(fresh.map(entry => entry.item)).toEqual(['new']);
    expect(nextLiveTransientExpiry(fresh)).toBe(3600);
    expect(expireLiveTransientItems(fresh, 2600)).toBe(fresh);
    expect(nextLiveTransientExpiry([])).toBeUndefined();
  });
});
