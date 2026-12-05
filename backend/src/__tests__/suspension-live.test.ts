import { beforeEach, describe, expect, jest, test } from '@jest/globals';
jest.mock('../prisma', () => ({ prisma: { liveStream: { findMany: jest.fn(), updateMany: jest.fn() }, user: { findUnique: jest.fn(), findMany: jest.fn() } } }));
jest.mock('../services/livekit.service', () => ({ liveKitService: { closeRoomStrict: jest.fn(), listParticipantsStrict: jest.fn(), removeParticipantStrict: jest.fn(), supportsCloudTokenRevocation: jest.fn() } }));
jest.mock('../services/cache.service', () => ({ cacheService: { del: jest.fn() }, CACHE_KEYS: { LIVE_STREAMS: 'live', LIVE_STREAM: (id: string) => id } }));
import { prisma } from '../prisma';
import { liveKitService } from '../services/livekit.service';
import { mustEvictSuspendedParticipant, revokeSuspendedLiveAccess } from '../services/suspension-live.service';
describe('suspended LiveKit permission enforcement', () => {
  test('keeps subscribe-only participants but rejects media or data publishing', () => {
    expect(mustEvictSuspendedParticipant({ identity: 'viewer', permission: { canPublish: false, canPublishData: false } })).toBe(false);
    expect(mustEvictSuspendedParticipant({ identity: 'host', permission: { canPublish: true, canPublishData: true } })).toBe(true);
    expect(mustEvictSuspendedParticipant({ identity: 'legacy-viewer', permission: { canPublish: false, canPublishData: true } })).toBe(true);
    expect(mustEvictSuspendedParticipant({ identity: 'unknown' })).toBe(true);
  });
});

describe('suspension provider enforcement orchestration', () => {
  const room = { id: 'stream', hostId: 'host', liveKitRoom: 'qa-room', startedAt: null, duration: null };
  beforeEach(() => {
    jest.clearAllMocks();
    (liveKitService.supportsCloudTokenRevocation as jest.Mock).mockReturnValue(false);
    (prisma.liveStream.findMany as jest.Mock).mockResolvedValue([room]);
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ status: 'ACTIVE' });
    (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'guest' }]);
    (liveKitService.listParticipantsStrict as jest.Mock).mockResolvedValue([{ identity: 'guest', permission: { canPublish: true, canPublishData: true } }, { identity: 'viewer', permission: { canPublish: false, canPublishData: false } }]);
  });
  test('evicts a restricted publisher without removing unrelated participants', async () => {
    await revokeSuspendedLiveAccess('guest');
    expect(liveKitService.removeParticipantStrict).toHaveBeenCalledWith('qa-room', 'guest');
    expect(liveKitService.removeParticipantStrict).toHaveBeenCalledTimes(1);
    expect(liveKitService.closeRoomStrict).not.toHaveBeenCalled();
  });
  test('requests strict cloud revocation even for a disconnected suspended participant', async () => {
    (liveKitService.supportsCloudTokenRevocation as jest.Mock).mockReturnValue(true);
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ status: 'SUSPENDED' });
    await revokeSuspendedLiveAccess('guest');
    expect(liveKitService.removeParticipantStrict).toHaveBeenCalledWith('qa-room', 'guest');
    expect(liveKitService.listParticipantsStrict).not.toHaveBeenCalled();
  });
  test('closes the room of a suspended host before updating stream state', async () => {
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ status: 'SUSPENDED' });
    await revokeSuspendedLiveAccess('host');
    expect(liveKitService.closeRoomStrict).toHaveBeenCalledWith('qa-room');
    expect(prisma.liveStream.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ active: false, status: 'SUSPENDED' }) }));
  });
  test('does not claim stream termination after a failed provider call', async () => {
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ status: 'SUSPENDED' });
    (liveKitService.closeRoomStrict as jest.Mock).mockRejectedValueOnce(new Error('provider unavailable'));
    await revokeSuspendedLiveAccess('host');
    expect(prisma.liveStream.updateMany).not.toHaveBeenCalled();
  });
});
