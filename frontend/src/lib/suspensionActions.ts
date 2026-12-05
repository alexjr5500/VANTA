// Client-side interaction feedback only. The API remains authoritative.
export const SUSPENSION_DIALOG_EVENT = 'vanta:suspension-action';
let current: { token: string | null; suspended: boolean } = { token: null, suspended: false };

export function setSuspensionSession(token: string | null, suspended: boolean) {
  current = { token, suspended: Boolean(token && suspended) };
}
export function isSuspendedSession(token?: string | null): boolean {
  return Boolean(token && token === current.token && current.suspended);
}

export function isPassiveSuspensionMutation(method: string, path: string): boolean {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) return false;
  const route = path.split('?')[0].replace(/\/$/, '');
  return /^\/api\/(analytics|push)(?:\/|$)/.test(route) ||
    /^\/api\/(feed|reels|stories)\/[^/]+\/views?$/.test(route) ||
    /^\/api\/messages\/[^/]+\/(read|channel-views)$/.test(route) ||
    /^\/api\/notifications\/(read-all|[^/]+\/read)$/.test(route);
}

export function blockSuspendedAction(): boolean {
  if (!current.suspended || typeof window === 'undefined') return false;
  window.dispatchEvent(new CustomEvent(SUSPENSION_DIALOG_EVENT));
  return true;
}

// Use the actor status, not ACCOUNT_SUSPENDED alone: viewing somebody else's
// suspended profile can return the same code and must not restrict the viewer.
export function isOwnSuspensionError(status: number, data: unknown): boolean {
  if (status !== 403 || !data || typeof data !== 'object') return false;
  const body = data as { code?: unknown; accountStatus?: unknown };
  return body.code === 'ACCOUNT_SUSPENDED' && body.accountStatus === 'SUSPENDED';
}

export function isInteractiveMutation(method: string, path: string): boolean {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) return false;
  const route = path.split('?')[0].replace(/\/$/, '');
  // Never surface dialogs for automatic read receipts, view counts, analytics,
  // session maintenance, push registration or appeal operations.
  if (/^\/api\/(auth|appeals|analytics|push)(?:\/|$)/.test(route)) return false;
  if (/\/(views?|channel-views|read|read-all|heartbeat|presence|typing)$/.test(route)) return false;
  return true;
}
export function reportSuspendedMutation(token: string | undefined, status: number, data: unknown, interactive: boolean) {
  if (!interactive || !token || token !== current.token || !isOwnSuspensionError(status, data) || typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SUSPENSION_DIALOG_EVENT, { detail: { revalidate: true } }));
}
