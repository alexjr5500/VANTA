/** Bounded, expiring visual effects. No timers or browser APIs in this module. */
export type LiveTransientEntry<T> = { item: T; expiresAt: number };
export function expireLiveTransientItems<T>(entries: LiveTransientEntry<T>[], now: number): LiveTransientEntry<T>[] {
  if (!entries.some(entry => entry.expiresAt <= now)) return entries;
  return entries.filter(entry => entry.expiresAt > now);
}
export function appendLiveTransientItem<T>(entries: LiveTransientEntry<T>[], item: T, now: number, lifetime: number, limit: number): LiveTransientEntry<T>[] {
  if (limit <= 0 || lifetime <= 0) return [];
  return [...expireLiveTransientItems(entries, now), { item, expiresAt: now + lifetime }].slice(-limit);
}
export function nextLiveTransientExpiry<T>(entries: LiveTransientEntry<T>[]): number | undefined {
  return entries.length ? Math.min(...entries.map(entry => entry.expiresAt)) : undefined;
}
