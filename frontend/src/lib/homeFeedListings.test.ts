import { expect, it } from 'vitest';
import { listingSlots, rotateListings } from './homeFeedListings';
import { peoplePosition } from './homePeoplePlacement';

it('keeps homes apart from people and preserves positions as the feed grows', () => {
  for (let i = 0; i < 216; i++) {
    const seed = (i % 6).toString() + Math.floor(i / 6).toString(36) + 'zrts';
    const people = peoplePosition(seed);
    const slots = listingSlots(300, people, seed, false);
    expect(slots).toHaveLength(12);
    expect(slots[0]).toBeGreaterThanOrEqual(3);
    expect(slots.every((slot, j) => Math.abs(slot - people) >= 2 && (!j || slot - slots[j - 1] >= 10))).toBe(true);
    expect(listingSlots(20, people, seed, true)).toEqual(slots.filter(n => n <= 20));
  }
});

it('skips cramped feeds and uses available space on the last page', () => {
  expect(listingSlots(3, 3, '88', false)).toEqual([]);
  expect(listingSlots(5, 5, '88', false)).toEqual([3]);
});

it('rotates the available homes without repeating listings', () => {
  const rows = [{ id: 'a' }, { id: 'b' }, { id: 'a' }];
  expect(rotateListings(rows, '1')).toEqual([{ id: 'b' }, { id: 'a' }]);
  expect(rotateListings([], '1')).toEqual([]);
});
