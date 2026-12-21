// The feed seed is random base 36 and survives pagination and Status returns.
// Keep recommendations out of the data array used for post actions and cursors.
export function peoplePosition(seed: string) {
  const digit = parseInt(seed.charAt(0), 36);
  return 4 + (Number.isFinite(digit) ? digit % 6 : 0);
}

export function insertHomeSuggestions<T>(cards: T[], shelf: T | null, seed: string, hasMore: boolean): T[] {
  if (!shelf || cards.length < 3) return cards;
  const after = peoplePosition(seed);
  if (hasMore && cards.length < after) return cards;
  const index = Math.min(after, cards.length);
  return [...cards.slice(0, index), shelf, ...cards.slice(index)];
}
