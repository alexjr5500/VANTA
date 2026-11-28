import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { rememberNotificationId, mergeNotificationRows } from './notificationIdentity';

describe('notification identity', () => {
  it('accepts a server event once and bounds memory', () => {
    const seen = new Set<string>();
    expect(rememberNotificationId(seen, 'a', 2)).toBe(true);
    expect(rememberNotificationId(seen, 'a', 2)).toBe(false);
    expect(rememberNotificationId(seen, 'b', 2)).toBe(true);
    expect(rememberNotificationId(seen, 'c', 2)).toBe(true);
    expect([...seen]).toEqual(['b', 'c']);
  });
  it('merges overlaps without suppressing distinct events with equal text', () => {
    const rows = [{ id: 'a', message: 'same', read: false }];
    expect(mergeNotificationRows(rows, [{ id: 'a', message: 'same', read: true }, { id: 'b', message: 'same', read: false }])).toEqual([
      { id: 'a', message: 'same', read: true },
      { id: 'b', message: 'same', read: false },
    ]);
  });
  it('does not automatically replay a refresh POST or accept obsolete notification results', () => {
    const auth = readFileSync(new URL('./authApi.ts', import.meta.url), 'utf8');
    const page = readFileSync(new URL('../app/notifications/page.tsx', import.meta.url), 'utf8');
    expect(auth).toContain("'/api/auth/refresh', payload, undefined, undefined, { noRetry: true }");
    expect(page).toContain('version === requestVersion.current');
    expect(page).toContain('getAccessToken() === token');
    expect(page).toContain('activeRequest.current?.abort()');
  });
});
