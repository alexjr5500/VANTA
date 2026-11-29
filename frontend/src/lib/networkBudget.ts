export type NetworkHints = { saveData?: boolean; effectiveType?: string };
/** Do not speculate on unavailable browser hints. Keep ordinary playback quality. */
export function isConstrainedNetwork(connection?: NetworkHints | null): boolean {
  return connection?.saveData === true || ['slow-2g', '2g', '3g'].includes(connection?.effectiveType ?? '');
}
