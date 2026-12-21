// Positions count normal feed entries only, so inserting a listing never changes
// the order of posts or pushes the other discovery slot to a different post.
export function listingSlots(count: number, peopleAfter: number, seed: string, hasMore: boolean) {
  const digit = (i: number) => parseInt(seed.charAt(i), 36) || 0;
  const positions = [3, 4, 5, 6, 7, 8, 9, 10, 11].filter(n =>
    Math.abs(n - peopleAfter) >= 2);
  const slots: number[] = [];
  if (!positions.length) return slots;
  let after = positions[digit(1) % positions.length];
  if (!hasMore && after > count) {
    const last = positions.filter(n => n <= count).pop();
    if (!last) return slots;
    after = last;
  }
  while (after <= count && slots.length < 12) {
    slots.push(after);
    after = Math.max(after, peopleAfter) + 10 + digit(slots.length + 1) % 4;
  }
  return slots;
}

export function rotateListings<T extends { id: string }>(rows: T[], seed: string) {
  const unique = Array.from(new Map(rows.filter(row => row?.id).map(row => [row.id, row])).values());
  if (!unique.length) return [];
  const offset = (parseInt(seed.slice(-4), 36) || 0) % unique.length;
  return [...unique.slice(offset), ...unique.slice(0, offset)];
}
