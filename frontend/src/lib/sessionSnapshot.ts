/** JWT claims here are ONLY a client-side consistency check, never authentication. */
export function sessionIdentity(token: string | null, type: 'access' | 'refresh'): { userId: string; sessionId: string } | null {
  if (!token) return null;
  try {
    const part = token.split('.')[1];
    if (!part || !/^[A-Za-z0-9_-]+$/.test(part)) return null;
    const claims = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    if (claims.type !== type || typeof claims.userId !== 'string' || !claims.userId ||
        typeof claims.sessionId !== 'string' || !claims.sessionId) return null;
    return { userId: claims.userId, sessionId: claims.sessionId };
  } catch { return null; }
}
export function consistentSession(access: string | null, refresh: string | null, user: { id?: string } | null): boolean {
  const a = sessionIdentity(access, 'access');
  const r = sessionIdentity(refresh, 'refresh');
  if (!a || !user?.id || a.userId !== user.id) return false;
  return !refresh || Boolean(r && r.userId === a.userId && r.sessionId === a.sessionId);
}
export function sameSessionIdentity(a: string | null, b: string | null): boolean {
  const first = sessionIdentity(a, 'access');
  const second = sessionIdentity(b, 'access');
  return Boolean(first && second && first.userId === second.userId && first.sessionId === second.sessionId);
}
