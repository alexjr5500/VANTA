import { describe, expect, it } from 'vitest';
import { consistentSession, sameSessionIdentity, sessionIdentity } from './sessionSnapshot';
const token = (userId: string, sessionId: string, type = 'access') => 'e30.' + btoa(JSON.stringify({ userId, sessionId, type })).replace(/=+$/, '') + '.test';
describe('cross-tab session consistency', () => {
  it('rejects mixed account or session snapshots', () => {
    const a = token('alice', 'one');
    expect(consistentSession(a, token('alice', 'one', 'refresh'), { id: 'alice' })).toBe(true);
    expect(consistentSession(a, token('bob', 'one', 'refresh'), { id: 'alice' })).toBe(false);
    expect(consistentSession(a, token('alice', 'two', 'refresh'), { id: 'alice' })).toBe(false);
    expect(consistentSession(a, null, { id: 'bob' })).toBe(false);
    expect(consistentSession('invalid', null, { id: 'alice' })).toBe(false);
    expect(sessionIdentity(a, 'refresh')).toBeNull();
    expect(sameSessionIdentity(a, token('alice', 'two'))).toBe(false);
    expect(sameSessionIdentity(a, token('alice', 'one'))).toBe(true);
  });
});
