import { describe, expect, jest, test } from '@jest/globals';
jest.mock('../prisma', () => ({ prisma: {} }));
jest.mock('../services/livekit.service', () => ({ liveKitService: {} }));
jest.mock('../services/cache.service', () => ({ cacheService: {}, CACHE_KEYS: {} }));
import { mustEvictSuspendedParticipant } from '../services/suspension-live.service';
describe('suspended LiveKit permission enforcement', () => {
  test('keeps subscribe-only participants but rejects media or data publishing', () => {
    expect(mustEvictSuspendedParticipant({ identity: 'viewer', permission: { canPublish: false, canPublishData: false } })).toBe(false);
    expect(mustEvictSuspendedParticipant({ identity: 'host', permission: { canPublish: true, canPublishData: true } })).toBe(true);
    expect(mustEvictSuspendedParticipant({ identity: 'legacy-viewer', permission: { canPublish: false, canPublishData: true } })).toBe(true);
    expect(mustEvictSuspendedParticipant({ identity: 'unknown' })).toBe(true);
  });
});
