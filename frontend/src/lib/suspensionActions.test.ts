import { describe, expect, it } from 'vitest';
import { isInteractiveMutation, isOwnSuspensionError } from './suspensionActions';

describe('suspension interaction feedback', () => {
  it('distinguishes the suspended viewer from a suspended target profile', () => {
    expect(isOwnSuspensionError(403, { code: 'ACCOUNT_SUSPENDED', accountStatus: 'SUSPENDED' })).toBe(true);
    expect(isOwnSuspensionError(403, { code: 'ACCOUNT_SUSPENDED' })).toBe(false);
    expect(isOwnSuspensionError(401, { code: 'ACCOUNT_SUSPENDED', accountStatus: 'SUSPENDED' })).toBe(false);
    expect(isOwnSuspensionError(403, null)).toBe(false);
  });
  it('does not surface dialogs for browsing, appeals, or passive background requests', () => {
    for (const [method, path] of [
      ['GET', '/api/feed/home'], ['POST', '/api/appeals'],
      ['POST', '/api/reels/a/views?source=feed'], ['PUT', '/api/messages/a/read'],
      ['PUT', '/api/notifications/read-all'], ['POST', '/api/analytics/events'],
      ['POST', '/api/push/register'], ['POST', '/api/auth/logout'],
    ]) expect(isInteractiveMutation(method, path)).toBe(false);
  });
  it('recognizes interactive writes across social, chat, account and live features', () => {
    for (const [method, path] of [
      ['POST', '/api/feed/a/like'], ['POST', '/api/reels/a/comments'],
      ['POST', '/api/messages/send'], ['PUT', '/api/profiles/me'],
      ['PUT', '/api/settings/privacy'], ['POST', '/api/gifts/send'],
      ['POST', '/api/live/start'], ['DELETE', '/api/feed/a'],
    ]) expect(isInteractiveMutation(method, path)).toBe(true);
  });
});
