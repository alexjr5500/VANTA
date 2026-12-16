export type Accent = 'gold' | 'violet';

/** Normalize old account settings and local preferences during rollout. */
export function normalizeAccent(value: unknown): Accent | undefined {
  if (value === 'gold') return 'gold';
  if (value === 'violet' || value === 'monochrome') return 'violet';
  return undefined;
}
