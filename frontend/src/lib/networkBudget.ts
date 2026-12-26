export type NetworkHints = { saveData?: boolean; effectiveType?: string };
/** Do not speculate on unavailable browser hints. Keep ordinary playback quality. */
export function isConstrainedNetwork(connection?: NetworkHints | null): boolean {
  return connection?.saveData === true || ['slow-2g', '2g', '3g'].includes(connection?.effectiveType ?? '');
}

/** Avoid speculative next-page reads until preferences are known, or when the
 * connection/device requests reduced data. Actual on-screen pagination stays. */
export function feedPaginationMargin(hydrated: boolean, lowerData: boolean, constrained: boolean): '0px' | '500px' {
  return hydrated && !lowerData && !constrained ? '500px' : '0px';
}
