/** Admission-only switch. Never use it to block reconciliation, refunds or history. */
export function monetizationPaused(): boolean {
  const setting = process.env.VANTA_MONETIZATION_PAUSED;
  // Production requires explicit opt-in; missing or invalid settings fail closed.
  // Preserve unset behavior for isolated development and test environments.
  return setting === undefined
    ? process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test'
    : setting !== 'false';
}

export function assertNewMonetizationAllowed(): void {
  if (monetizationPaused()) throw new Error('Monetization is temporarily paused.');
}
