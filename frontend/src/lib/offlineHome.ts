import { sessionIdentity } from './sessionSnapshot';

export type OfflineTab = 'forYou' | 'following' | 'latest';
export type OfflineAction = 'like' | 'save' | 'repost';
export type OfflineRow = { id: string; kind: 'post' | 'reel'; authorId: string; username: string; text: string; liked: boolean; saved: boolean; reposted: boolean };
export type OfflineIntent = { id: string; kind: OfflineRow['kind']; action: OfflineAction; active: boolean; revision: string; expires: number };
type Snapshot = { expires: number; rows: OfflineRow[] };
type SavedState = { scope: string; snapshots: Partial<Record<OfflineTab, Snapshot>>; intents: OfflineIntent[] };
const STORAGE_KEY = 'vanta-offline-home-v1';
const PREVIEW_TTL = 15 * 60 * 1000;
const INTENT_TTL = 24 * 60 * 60 * 1000;
const MAX_INTENTS = 32;
const safeId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);

export function offlineScope(token: string | null, user: {id?: string; status?: string; ageEligibility?: string} | null): string | null {
  const identity = sessionIdentity(token, 'access');
  if (!identity || !user || identity.userId !== user.id || user.status !== 'ACTIVE' || user.ageEligibility !== 'adult') return null;
  // JWT claims only fence local data; replay always requires online validation.
  return JSON.stringify([identity.userId, identity.sessionId]);
}
export function matchesOfflineScope(token: string | null, scope: string): boolean {
  const identity = sessionIdentity(token, 'access');
  return !!identity && JSON.stringify([identity.userId, identity.sessionId]) === scope;
}
export function sanitizeOfflineRows(value: unknown): OfflineRow[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).flatMap(row => {
    if (!row || !safeId(row.id) || !safeId(row.authorId) || !['post', 'reel'].includes(row.kind) ||
        typeof row.username !== 'string' || typeof row.text !== 'string' ||
        typeof row.liked !== 'boolean' || typeof row.saved !== 'boolean' || typeof row.reposted !== 'boolean') return [];
    // No URLs/attachments, credentials, wallets, private profile metadata or arbitrary fields.
    return [{ id: row.id, kind: row.kind, authorId: row.authorId, username: row.username.slice(0, 80), text: row.text.slice(0, 500), liked: row.liked, saved: row.saved, reposted: row.reposted }];
  });
}
const validIntent = (i: OfflineIntent, now: number) => !!i && safeId(i.id) && ['post', 'reel'].includes(i.kind) &&
  ['like', 'save', 'repost'].includes(i.action) && typeof i.active === 'boolean' && typeof i.revision === 'string' &&
  Number.isFinite(i.expires) && i.expires > now && i.expires <= now + INTENT_TTL;
function empty(scope: string): SavedState { return { scope, snapshots: {}, intents: [] }; }
function read(scope: string, now = Date.now()): SavedState {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null') as SavedState | null;
    if (!raw || raw.scope !== scope) return empty(scope);
    const snapshots: SavedState['snapshots'] = {};
    for (const tab of ['forYou', 'following', 'latest'] as const) {
      const item = raw.snapshots?.[tab];
      if (item && Number.isFinite(item.expires) && item.expires > now && item.expires <= now + PREVIEW_TTL)
        snapshots[tab] = { expires: item.expires, rows: sanitizeOfflineRows(item.rows) };
    }
    const state = { scope, snapshots, intents: Array.isArray(raw.intents) ? raw.intents.filter(i => validIntent(i, now)).slice(0, MAX_INTENTS) : [] };
    // Physically prune expired previews and intents, not only their rendered view.
    if (JSON.stringify(raw) !== JSON.stringify(state)) write(state);
    return state;
  } catch { return empty(scope); }
}
function write(state: SavedState): boolean {
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state)); return true; }
  catch { return false; }
}
export function clearOfflineHome() { try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* unavailable */ } }
export function saveOfflinePreview(scope: string, tab: OfflineTab, value: unknown, now = Date.now()): boolean {
  const state = read(scope, now);
  state.snapshots[tab] = { expires: now + PREVIEW_TTL, rows: sanitizeOfflineRows(value) };
  return write(state);
}
export function readOfflinePreview(scope: string, tab: OfflineTab, now = Date.now()): OfflineRow[] {
  const state = read(scope, now);
  const rows = state.snapshots[tab]?.rows ?? [];
  // Overlay only the last desired value; not a server confirmation.
  return rows.map(row => {
    const next = {...row};
    for (const i of state.intents) {
      if (i.id !== row.id || i.kind !== row.kind) continue;
      next[i.action === 'like' ? 'liked' : i.action === 'save' ? 'saved' : 'reposted'] = i.active;
    }
    return next;
  });
}
export function pendingOfflineIntents(scope: string, now = Date.now()): OfflineIntent[] { return read(scope, now).intents; }
export function queueOfflineIntent(scope: string, row: OfflineRow, action: OfflineAction, active: boolean, now = Date.now()): boolean {
  const state = read(scope, now);
  if (!Object.values(state.snapshots).some(s => s?.rows.some(r => r.id === row.id && r.kind === row.kind))) return false;
  const remaining = state.intents.filter(i => !(i.id === row.id && i.kind === row.kind && i.action === action));
  if (remaining.length >= MAX_INTENTS) return false;
  state.intents = [...remaining, { id: row.id, kind: row.kind, action, active, revision: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(now) + ':' + Math.random(), expires: now + INTENT_TTL }];
  return write(state);
}
export function acknowledgeOfflineIntent(scope: string, item: OfflineIntent, confirmed = false, now = Date.now()): boolean {
  const state = read(scope, now);
  if (confirmed) for (const snapshot of Object.values(state.snapshots)) {
    for (const row of snapshot?.rows ?? []) if (row.id === item.id && row.kind === item.kind)
      row[item.action === 'like' ? 'liked' : item.action === 'save' ? 'saved' : 'reposted'] = item.active;
  }
  state.intents = state.intents.filter(i => i.revision !== item.revision);
  return write(state);
}
export function offlineIntentPath(item: OfflineIntent): string {
  return `/api/${item.kind === 'reel' ? 'reels' : 'feed'}/${encodeURIComponent(item.id)}/offline-actions/${item.action}`;
}
