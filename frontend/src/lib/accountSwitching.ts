/** Presentation-only contract. Session credentials must never enter this model. */
export const MAX_DEVICE_ACCOUNTS = 5;
export const ACCOUNT_HOLD_MS = 500;
export const ACCOUNT_HOLD_MOVEMENT_PX = 10;

export type DeviceAccount = Readonly<{
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string | null;
  requiresSignIn?: boolean;
}>;

export function accountRoster(accounts: readonly DeviceAccount[], activeId: string): DeviceAccount[] {
  const unique = new Map<string, DeviceAccount>();
  for (const account of accounts) {
    if (!account.id || !account.username || unique.has(account.id)) continue;
    // Explicitly project safe display fields instead of spreading a server payload.
    unique.set(account.id, {
      id: account.id, username: account.username,
      displayName: account.displayName, avatarUrl: account.avatarUrl, requiresSignIn: account.requiresSignIn,
    });
  }
  const active = unique.get(activeId);
  unique.delete(activeId);
  return [...(active ? [active] : []), ...unique.values()].slice(0, MAX_DEVICE_ACCOUNTS);
}

export function canAddDeviceAccount(accounts: readonly DeviceAccount[], activeId: string): boolean {
  const roster = accountRoster(accounts, activeId);
  return roster.some(account => account.id === activeId) && roster.length < MAX_DEVICE_ACCOUNTS;
}

export function shouldCancelAccountHold(startX: number, startY: number, x: number, y: number): boolean {
  return Math.hypot(x - startX, y - startY) > ACCOUNT_HOLD_MOVEMENT_PX;
}
