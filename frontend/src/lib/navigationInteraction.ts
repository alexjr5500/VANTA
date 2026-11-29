/** Route-owned navigation policies. No DOM or platform dependency. */
export function bottomNavScrollDecision(previous: number | undefined, position: number): boolean | null {
  if (!Number.isFinite(position)) return null;
  if (position <= 8) return false;
  // First observation can be scroll restoration, layout or keyboard changes.
  if (previous === undefined || !Number.isFinite(previous)) return null;
  const delta = position - previous;
  if (Math.abs(delta) < 6) return null;
  return delta > 0;
}

const MAX_ROUTE_OFFSETS = 40;
/** Bounded, in-memory scroll cache; never persists another user's browsing. */
export function rememberRouteOffset(offsets: Map<string, number>, route: string, offset: number): void {
  if (!route.startsWith('/') || !Number.isFinite(offset) || offset < 0) return;
  offsets.delete(route);
  offsets.set(route, offset);
  if (offsets.size > MAX_ROUTE_OFFSETS) {
    const oldest = offsets.keys().next().value;
    if (oldest !== undefined) offsets.delete(oldest);
  }
}

/** Normal forward links start at the top. Only browser history returns restore. */
export function takeRouteOffset(offsets: ReadonlyMap<string, number>, route: string, isHistoryReturn: boolean): number {
  return isHistoryReturn ? offsets.get(route) ?? 0 : 0;
}
