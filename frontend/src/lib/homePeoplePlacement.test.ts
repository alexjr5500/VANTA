import { expect, it } from 'vitest';
import { insertHomeSuggestions } from './homePeoplePlacement';

const cards = Array.from({ length: 24 }, (_, index) => 'post-' + index);
const shelf = 'suggestions';

it('varies the position across feed seeds while keeping every post in order', () => {
  const slots = new Set<number>();
  for (let i = 0; i < 36; i++) {
    const result = insertHomeSuggestions(cards, shelf, i.toString(36), true);
    slots.add(result.indexOf(shelf));
    expect(result.filter(row => row !== shelf)).toEqual(cards);
    expect(result).toHaveLength(25);
  }
  expect([...slots]).toEqual([4, 5, 6, 7, 8, 9]);
});

it('keeps one stable position through pagination, refresh-free rerenders and Status returns', () => {
  const seed = '5abc';
  expect(insertHomeSuggestions(cards.slice(0, 7), shelf, seed, true)).not.toContain(shelf);
  for (const length of [12, 24, 12]) {
    expect(insertHomeSuggestions(cards.slice(0, length), shelf, seed, false).indexOf(shelf)).toBe(9);
  }
});

it('avoids the top, leaves very short feeds alone and respects disabled tabs', () => {
  for (const length of [0, 1, 2]) expect(insertHomeSuggestions(cards.slice(0, length), shelf, '5', false)).not.toContain(shelf);
  expect(insertHomeSuggestions(cards.slice(0, 3), shelf, '5', false).indexOf(shelf)).toBe(3);
  expect(insertHomeSuggestions(cards, null, '5', true)).toBe(cards);
});
