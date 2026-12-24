import { beforeEach, describe, expect, it, vi } from 'vitest';
import { offlineScope, matchesOfflineScope, saveOfflinePreview, readOfflinePreview, queueOfflineIntent, pendingOfflineIntents, acknowledgeOfflineIntent, offlineIntentPath, clearOfflineHome, type OfflineRow } from './offlineHome';

const jwt = (userId: string, sessionId: string) => 'x.' + btoa(JSON.stringify({ userId, sessionId, type: 'access' })).replace(/=/g, '') + '.x';
const adult = { id: 'a', status: 'ACTIVE', ageEligibility: 'adult' };
const scope = offlineScope(jwt('a', 'one'), adult)!;
const row: OfflineRow = { id: 'post1', kind: 'post', authorId: 'creator', username: 'creator', text: 'Public text', liked: false, saved: false, reposted: false };
const now = 100000;
beforeEach(() => {
  const map = new Map<string, string>();
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => map.get(k) || null, setItem: (k: string, v: string) => map.set(k,v), removeItem: (k: string) => map.delete(k) });
});
describe('offline home', () => {
  it('fences previews and intents by account and exact session; refuses ineligible viewers', () => {
    expect(offlineScope(jwt('a', 'one'), {...adult, ageEligibility: 'underage'})).toBeNull();
    expect(offlineScope(jwt('b', 'one'), adult)).toBeNull();
    expect(matchesOfflineScope(jwt('a', 'two'), scope)).toBe(false);
    saveOfflinePreview(scope, 'forYou', [row], now);
    queueOfflineIntent(scope, row, 'like', true, now);
    const other = offlineScope(jwt('a', 'two'), adult)!;
    expect(readOfflinePreview(other, 'forYou', now)).toEqual([]);
    expect(pendingOfflineIntents(other, now)).toEqual([]);
    clearOfflineHome();
    expect(readOfflinePreview(scope, 'forYou', now)).toEqual([]);
  });
  it('whitelists fields, limits rows and expires previews', () => {
    saveOfflinePreview(scope, 'forYou', Array.from({length: 14}, () => ({...row, mediaUrl: 'private', secret: 'token'})), now);
    const rows = readOfflinePreview(scope, 'forYou', now);
    expect(rows).toHaveLength(12);
    expect(rows[0]).toEqual(row);
    expect(readOfflinePreview(scope, 'forYou', now + 900001)).toEqual([]);
    expect(queueOfflineIntent(scope, row, 'save', true, now + 900001)).toBe(false);
  });
  it('coalesces intents, preserves a newer revision on delayed acknowledgement and expires replay', () => {
    saveOfflinePreview(scope, 'latest', [row], now);
    expect(queueOfflineIntent(scope, row, 'like', true, now)).toBe(true);
    const first = pendingOfflineIntents(scope, now)[0];
    expect(offlineIntentPath(first)).toBe('/api/feed/post1/offline-actions/like');
    queueOfflineIntent(scope, row, 'like', false, now + 1);
    expect(pendingOfflineIntents(scope, now + 1)).toHaveLength(1);
    acknowledgeOfflineIntent(scope, first, true, now + 1);
    expect(readOfflinePreview(scope, 'latest', now + 1)[0].liked).toBe(false);
    const newer = pendingOfflineIntents(scope, now + 1)[0];
    expect(newer.active).toBe(false);
    acknowledgeOfflineIntent(scope, newer, true, now + 1);
    expect(pendingOfflineIntents(scope, now + 1)).toEqual([]);
    queueOfflineIntent(scope, row, 'repost', true, now + 2);
    expect(pendingOfflineIntents(scope, now + 86400003)).toEqual([]);
  });
});
