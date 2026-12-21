/** Bounded media preparation keeps large camera files from decoding together.
 * Preserve input order, including when the individual jobs finish out of order. */
export async function mapMediaWithLimit<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const result = new Array<R>(items.length);
  let index = 0;
  const workers = Math.min(items.length, Math.max(1, Math.floor(limit) || 1));
  await Promise.all(Array.from({ length: workers }, async () => {
    while (index < items.length) {
      const current = index++;
      result[current] = await task(items[current]);
    }
  }));
  return result;
}
