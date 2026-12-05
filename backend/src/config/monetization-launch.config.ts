/** Admission-only switch. Never use it to block reconciliation, refunds or history. */
export function monetizationPaused(): boolean {
  const setting = process.env.VANTA_MONETIZATION_PAUSED;
  // Preserve existing deployments when unset; an invalid configured value fails closed.
  return setting !== undefined && setting !== 'false';
}

export function assertNewMonetizationAllowed(): void {
  if (monetizationPaused()) throw new Error('Monetization is temporarily paused.');
}
