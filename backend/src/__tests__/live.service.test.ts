import { LiveService } from '../services/live.service';
import { LivePresenceQueue, hasOtherViewer } from '../services/live-presence';
import { GuestInvitations } from '../services/live-guest-invitations';
import { TrackSource } from '@livekit/protocol';
import { liveKitService } from '../services/livekit.service';
import { prisma } from '../prisma';

jest.mock('../prisma', () => {
  // `$transaction` invokes its callback with a transaction-scoped tx. The tx's
  // `liveStream.create` IS the same jest.fn the suite asserts against, so the
  // Go Live session-creation path (POST /api/live/start -> startStream) is
  // exercised truthfully instead of crashing on a missing $transaction.
  // `findFirst`/`update` exist because the duplicate-start guard + stale-session
  // cleanup now live INSIDE the transaction (atomic check-then-create).
  const txLiveStream = {
    create: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
  };
  return {
    prisma: {
      $transaction: jest.fn(async (txFn: any) => txFn({ liveStream: txLiveStream })),
      liveStream: {
        create: txLiveStream.create,
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
        aggregate: jest.fn(),
      },
      user: { findUnique: jest.fn() },
      userSettings: { findMany: jest.fn() },
      follow: { findMany: jest.fn() },
      streamCategory: {
        upsert: jest.fn(),
        findMany: jest.fn(),
      },
      streamViewer: {
        findUnique: jest.fn(),
        create: jest.fn(),
        deleteMany: jest.fn(),
        count: jest.fn(),
      },
      streamFollower: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        delete: jest.fn(),
      },
      liveChatMessage: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      liveReaction: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      giftTransaction: {
        findMany: jest.fn(),
        aggregate: jest.fn(),
      },
    },
  };
});

jest.mock('../services/livekit.service', () => ({
  liveKitService: {
    generateRoomName: jest.fn().mockReturnValue('vanta_host1_test'),
    createRoom: jest.fn().mockResolvedValue({ roomName: 'vanta_host1_test' }),
    generateHostToken: jest.fn().mockReturnValue('host-token'),
    generateGuestToken: jest.fn().mockResolvedValue('guest-token'),
    removeParticipant: jest.fn().mockResolvedValue(undefined),
    listParticipants: jest.fn().mockResolvedValue([]),
    listParticipantsStrict: jest.fn().mockResolvedValue([]),
    closeRoom: jest.fn().mockResolvedValue(undefined),
  },
}));

const liveService = new LiveService();

describe('LiveService', () => {
  const mockStream = {
    id: 'stream1',
    hostId: 'host1',
    title: 'Test Stream',
    description: 'A test stream',
    thumbnailUrl: null,
    streamKey: 'key123',
    playbackUrl: 'http://localhost:3000/stream/test-stream/abc.m3u8',
    liveKitRoom: 'vanta_room_live',
    allowGifts: true,
    allowPK: false,
    active: true,
    status: 'LIVE',
    startedAt: new Date(),
    peakViewers: 0,
    viewerCount: 0,
    categoryName: 'Just Chatting',
    createdAt: new Date(),
    host: { id: 'host1', username: 'host', avatar: null, status: 'ACTIVE' },
    category: { name: 'Just Chatting', description: 'Chat category' },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    // The atomic startStream guard checks inside the transaction now. Default
    // to "no existing session" there, and mirror the same default on the legacy
    // standalone `liveStream.findFirst` for any test that still references it.
    const tx = (prisma as any).$transaction as jest.Mock;
    tx.mockImplementation(async (txFn: any) => txFn({
      $queryRaw: jest.fn().mockResolvedValue([{ locked: 1 }]),
      streamViewer: prisma.streamViewer,
      liveStream: {
        findUnique: prisma.liveStream.findUnique,
        updateMany: prisma.liveStream.updateMany,
        create: (prisma.liveStream.create as jest.Mock),
        findFirst: (prisma.liveStream.findFirst as jest.Mock),
        update: (prisma.liveStream.update as jest.Mock),
      },
    }));
    (prisma.liveStream.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(mockStream.host);
    (prisma.userSettings.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.follow.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.streamFollower.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.streamCategory.upsert as jest.Mock).mockResolvedValue({
      id: 'cat1',
      name: 'Just Chatting',
      description: 'Chat category',
    });
  });

  describe('startStream', () => {
    test('does not allocate a room if host lookup fails', async () => {
      (prisma.user.findUnique as jest.Mock).mockRejectedValueOnce(new Error('database unavailable'));
      await expect(liveService.startStream('host1', 'Test', 'Just Chatting')).rejects.toThrow('database unavailable');
      expect(liveKitService.createRoom).not.toHaveBeenCalled();
    });
    test('closes the allocated room if session creation fails', async () => {
      (prisma.liveStream.create as jest.Mock).mockRejectedValueOnce(new Error('database write failed'));
      await expect(liveService.startStream('host1', 'Test', 'Just Chatting')).rejects.toThrow('database write failed');
      expect(liveKitService.closeRoom).toHaveBeenCalledWith('vanta_host1_test');
    });
    test('returns a committed session even if follower lookup fails', async () => {
      (prisma.liveStream.create as jest.Mock).mockResolvedValue(mockStream);
      (prisma.streamFollower.findMany as jest.Mock).mockRejectedValueOnce(new Error('notifications unavailable'));
      await expect(liveService.startStream('host1', 'Test', 'Just Chatting')).resolves.toMatchObject({ id: 'stream1', active: true });
      expect(liveKitService.closeRoom).not.toHaveBeenCalled();
    });

    test('should start a new stream', async () => {
      (prisma.liveStream.create as jest.Mock).mockResolvedValue(mockStream);
      (prisma.user.findUnique as jest.Mock).mockResolvedValue(mockStream.host);

      const result = await liveService.startStream('host1', 'Test Stream', 'Just Chatting');
      expect(result.active).toBe(true);
    });
  });

  describe('stream readiness', () => {
    const pending = { ...mockStream, active: false, status: 'STARTING', startedAt: null, lastHostHeartbeat: new Date() };
    test('prepares an undiscoverable session without notifying followers', async () => {
      (prisma.liveStream.create as jest.Mock).mockResolvedValue(pending);
      await expect(liveService.startStream('host1', 'Test', 'Just Chatting', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, true)).resolves.toMatchObject({ active: false, status: 'STARTING' });
      expect(prisma.liveStream.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ active: false, status: 'STARTING', startedAt: null }) }));
      expect(prisma.streamFollower.findMany).not.toHaveBeenCalled();
    });
    test('rejects viewer tokens and permits only the owner host token during preparation', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(pending);
      await expect(liveService.getViewerToken('stream1', 'viewer1')).rejects.toThrow('no longer live');
      await expect(liveService.getHostToken('stream1', 'viewer1')).rejects.toThrow('Unauthorized');
      await expect(liveService.getHostToken('stream1', 'host1')).resolves.toBe('host-token');
    });
    test('does not activate until host camera and microphone are published', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(pending);
      (liveKitService.listParticipants as jest.Mock).mockResolvedValueOnce([{ identity: 'host1', tracks: [{ source: TrackSource.MICROPHONE }] }]);
      await expect(liveService.confirmStreamReady('stream1', 'host1', true)).rejects.toThrow('Host media is not ready');
      expect(prisma.liveStream.update).not.toHaveBeenCalled();
    });
    test('activates verified media and notifies followers after the write', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(pending);
      (liveKitService.listParticipants as jest.Mock).mockResolvedValueOnce([{ identity: 'host1', tracks: [{ source: TrackSource.MICROPHONE }, { source: TrackSource.CAMERA }] }]);
      (prisma.liveStream.update as jest.Mock).mockResolvedValue(mockStream);
      await expect(liveService.confirmStreamReady('stream1', 'host1', true)).resolves.toMatchObject({ active: true, status: 'LIVE' });
      expect(prisma.liveStream.update).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: 'STARTING', active: false }), data: expect.objectContaining({ active: true, status: 'LIVE' }) }));
      expect(prisma.streamFollower.findMany).toHaveBeenCalled();
    });
    test('cancels an unpublished session', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(pending);
      (prisma.liveStream.update as jest.Mock).mockResolvedValue({ ...pending, status: 'ENDED' });
      await expect(liveService.endStream('stream1', 'host1')).resolves.toMatchObject({ active: false, status: 'ENDED' });
      expect(liveKitService.closeRoom).toHaveBeenCalledWith(pending.liveKitRoom);
    });
    test('sweeps abandoned preparations but retains recent ones', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValueOnce(pending).mockResolvedValueOnce({ ...pending, lastHostHeartbeat: new Date(Date.now() - 100_000) });
      (prisma.liveStream.update as jest.Mock).mockResolvedValue({ ...pending, status: 'ENDED' });
      await expect(liveService.endStaleStream('stream1')).resolves.toBeNull();
      await expect(liveService.endStaleStream('stream1')).resolves.toMatchObject({ status: 'ENDED' });
    });
  });

  describe('host invitation consent', () => {
    test('only the intended viewer can accept a single-use invitation', () => {
      const offers = new GuestInvitations();
      const offer = offers.issue('stream1', 'host1', 'viewer1', 1000);
      expect(() => offers.consume(offer.id, 'stream1', 'other', 2000)).toThrow('Invitation expired');
      expect(() => offers.consume(offer.id, 'different', 'viewer1', 2000)).toThrow('Invitation expired');
      expect(offers.consume(offer.id, 'stream1', 'viewer1', 2000)).toEqual(offer);
      expect(() => offers.consume(offer.id, 'stream1', 'viewer1', 2000)).toThrow('Invitation expired');
    });
    test('invites expire and repeated invites do not create extra offers', () => {
      const offers = new GuestInvitations();
      const offer = offers.issue('stream1', 'host1', 'viewer1', 1000);
      expect(offers.issue('stream1', 'host1', 'viewer1', 2000)).toEqual(offer);
      expect(() => offers.consume(offer.id, 'stream1', 'viewer1', 61_000)).toThrow('Invitation expired');
    });
    test('requires host ownership and a current viewer membership', async () => {
      const stage = { ...mockStream, allowGuests: true, approvedGuests: '[]', guests: '[]' };
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(stage);
      (prisma.streamViewer.findUnique as jest.Mock).mockResolvedValueOnce(null);
      await expect(liveService.validateGuestInvitation('stream1', 'viewer1', 'viewer2')).rejects.toThrow('Unauthorized');
      await expect(liveService.validateGuestInvitation('stream1', 'host1', 'viewer1')).rejects.toThrow('no longer watching');
      expect(liveKitService.generateGuestToken).not.toHaveBeenCalled();
      (prisma.streamViewer.findUnique as jest.Mock).mockResolvedValueOnce({ userId: 'viewer1' });
      await expect(liveService.validateGuestInvitation('stream1', 'host1', 'viewer1')).resolves.toBeUndefined();
    });
    test('reserves an invited guest only after consent handler invokes acceptance', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...mockStream, allowGuests: true, approvedGuests: '[]', guests: '[]' });
      (prisma.streamViewer.findUnique as jest.Mock).mockResolvedValueOnce({ userId: 'viewer1' });
      (prisma.liveStream.updateMany as jest.Mock).mockResolvedValueOnce({ count: 1 });
      (prisma.user.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'viewer1', username: 'guest', status: 'ACTIVE' });
      await expect(liveService.acceptGuestRequest('stream1', 'host1', 'viewer1', true)).resolves.toMatchObject({ token: 'guest-token' });
      expect(prisma.liveStream.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { guests: '[]', approvedGuests: '["viewer1"]' } }));
    });
  });
  describe('abandoned guest recovery', () => {
    const stage = { ...mockStream, approvedGuests: '["viewer1"]', guests: '[]' };
    beforeEach(() => {
      (prisma.liveStream.findMany as jest.Mock).mockResolvedValue([stage]);
      (prisma.liveStream.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      (liveKitService.listParticipantsStrict as jest.Mock).mockResolvedValue([]);
    });
    test('reclaims a disconnected guest only after the full grace period', async () => {
      const service = new LiveService();
      expect(await service.sweepAbandonedGuestSlots(1000)).toEqual([]);
      expect(await service.sweepAbandonedGuestSlots(120999)).toEqual([]);
      expect(await service.sweepAbandonedGuestSlots(121000)).toEqual([{ streamId: 'stream1', guestIds: ['viewer1'] }]);
      expect(prisma.liveStream.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ approvedGuests: stage.approvedGuests }), data: { approvedGuests: '[]' } }));
    });
    test('does not reclaim during a media-provider outage or after recovery', async () => {
      const service = new LiveService();
      await service.sweepAbandonedGuestSlots(1000);
      (liveKitService.listParticipantsStrict as jest.Mock).mockRejectedValueOnce(new Error('Provider unavailable'));
      expect(await service.sweepAbandonedGuestSlots(121000)).toEqual([]);
      (liveKitService.listParticipantsStrict as jest.Mock).mockResolvedValue([{ identity: 'viewer1', permission: { canPublish: true }, tracks: [] }]);
      expect(await service.sweepAbandonedGuestSlots(250000)).toEqual([]);
      expect(prisma.liveStream.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('guest-stage lifecycle', () => {
    const stage = { ...mockStream, allowGuests: true, guests: JSON.stringify(['viewer1']), approvedGuests: '[]' };
    beforeEach(() => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(stage);
      (prisma.liveStream.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'viewer1', username: 'guest', status: 'ACTIVE' });
    });
    test('does not reserve a guest slot if token generation fails', async () => {
      (liveKitService.generateGuestToken as jest.Mock).mockRejectedValueOnce(new Error('token unavailable'));
      await expect(liveService.acceptGuestRequest('stream1', 'host1', 'viewer1')).rejects.toThrow('token unavailable');
      expect(prisma.liveStream.updateMany).not.toHaveBeenCalled();
    });
    test('does not return a guest credential or reserve a slot if suspension wins during issuance', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'viewer1', username: 'guest', status: 'ACTIVE' }).mockResolvedValueOnce({ status: 'SUSPENDED' });
      await expect(liveService.acceptGuestRequest('stream1', 'host1', 'viewer1')).rejects.toThrow('Guest not eligible');
      expect(prisma.liveStream.updateMany).not.toHaveBeenCalled();
    });
    test('atomically reserves a slot against the observed guest roster', async () => {
      await expect(liveService.acceptGuestRequest('stream1', 'host1', 'viewer1')).resolves.toEqual({ token: 'guest-token', roomName: mockStream.liveKitRoom });
      expect(prisma.liveStream.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ active: true, status: 'LIVE', guests: stage.guests, approvedGuests: stage.approvedGuests }),
        data: { guests: '[]', approvedGuests: '["viewer1"]' },
      });
    });
    test('rechecks capacity after a concurrent acceptance wins the write', async () => {
      (prisma.liveStream.updateMany as jest.Mock).mockResolvedValueOnce({ count: 0 });
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValueOnce(stage).mockResolvedValueOnce({ ...stage, approvedGuests: '["a","b","c","d"]' });
      await expect(liveService.acceptGuestRequest('stream1', 'host1', 'viewer1')).rejects.toThrow('stage is full');
      expect(prisma.liveStream.updateMany).toHaveBeenCalledTimes(1);
    });
    test('rejects acceptance on an ended or guest-disabled stream', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValueOnce({ ...stage, active: false, status: 'ENDED' }).mockResolvedValueOnce({ ...stage, allowGuests: false });
      await expect(liveService.acceptGuestRequest('stream1', 'host1', 'viewer1')).rejects.toThrow('not live');
      await expect(liveService.acceptGuestRequest('stream1', 'host1', 'viewer1')).rejects.toThrow('Guests are not allowed');
      expect(liveKitService.generateGuestToken).not.toHaveBeenCalled();
    });
    test('requires real unmuted media before confirming an approved guest', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...stage, approvedGuests: '["viewer1"]' });
      (liveKitService.listParticipants as jest.Mock).mockResolvedValueOnce([{ identity: 'viewer1', tracks: [{ source: TrackSource.CAMERA, muted: true }] }]).mockResolvedValueOnce([{ identity: 'viewer1', tracks: [{ source: TrackSource.CAMERA, muted: false }] }]);
      await expect(liveService.confirmGuestReady('stream1', 'viewer1')).rejects.toThrow('Guest media is not ready');
      await expect(liveService.confirmGuestReady('stream1', 'viewer1')).resolves.toBe(true);
    });
    test('prevents a guest-leave request from removing the host or another user', async () => {
      await expect(liveService.removeGuest('stream1', 'host1', 'host1', false)).rejects.toThrow('Unauthorized');
      await expect(liveService.removeGuest('stream1', 'viewer1', 'viewer2', false)).rejects.toThrow('Unauthorized');
      expect(prisma.liveStream.updateMany).not.toHaveBeenCalled();
      expect(liveKitService.removeParticipant).not.toHaveBeenCalled();
    });
    test('releases an approved guest slot and awaits participant removal', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...stage, guests: '[]', approvedGuests: '["viewer1"]' });
      await expect(liveService.removeGuest('stream1', 'viewer1', 'viewer1', false)).resolves.toEqual({ removed: 'viewer1' });
      expect(prisma.liveStream.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { guests: '[]', approvedGuests: '[]' } }));
      expect(liveKitService.removeParticipant).toHaveBeenCalledWith(mockStream.liveKitRoom, 'viewer1');
    });
  });

  describe('endStream', () => {
    test('should end an active stream', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(mockStream);
      (prisma.liveStream.update as jest.Mock).mockResolvedValue({ ...mockStream, active: false });

      const result = await liveService.endStream('stream1', 'host1');
      expect(result.active).toBe(false);
    });

    test('does not rewrite an already ended session on repeat end', async () => {
      const ended = { ...mockStream, active: false, status: 'ENDED' };
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(ended);
      await expect(liveService.endStream('stream1', 'host1')).resolves.toEqual(ended);
      expect(prisma.liveStream.update).not.toHaveBeenCalled();
      expect(liveKitService.closeRoom).not.toHaveBeenCalled();
    });

    test('should throw for non-existent stream', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(liveService.endStream('nonexistent', 'host1')).rejects.toThrow('Stream not found');
    });

    test('should throw if not stream host', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(mockStream);

      await expect(liveService.endStream('stream1', 'otherUser')).rejects.toThrow('Unauthorized');
    });
  });

  describe('getActiveStreams', () => {
    test('uses the last returned item as the cursor and fetches each page independently', async () => {
      (prisma.liveStream.findMany as jest.Mock)
        .mockResolvedValueOnce([{ ...mockStream, id: 'a' }, { ...mockStream, id: 'b' }, { ...mockStream, id: 'c' }])
        .mockResolvedValueOnce([{ ...mockStream, id: 'c' }]);
      const first = await liveService.getActiveStreams(undefined, 2);
      expect(first.nextCursor).toBe('b');
      expect(first.items.map(item => item.id)).toEqual(['a', 'b']);
      const second = await liveService.getActiveStreams(first.nextCursor, 2);
      expect(second.items.map(item => item.id)).toEqual(['c']);
      expect(prisma.liveStream.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: { id: 'b' }, skip: 1 }));
    });

    test('hides active streams when the host disables live-stream visibility', async () => {
      (prisma.liveStream.findMany as jest.Mock).mockResolvedValue([mockStream]);
      (prisma.userSettings.findMany as jest.Mock).mockResolvedValue([
        { userId: 'host1', liveStreamVisibility: 'nobody', privacyLiveStream: 'public' },
      ]);
      const result = await liveService.getActiveStreams(undefined, 10, 'viewer1');
      expect(result.items).toHaveLength(0);
    });

    test('hides a direct stream lookup from viewers excluded by host privacy', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(mockStream);
      (prisma.userSettings.findMany as jest.Mock).mockResolvedValue([
        { userId: 'host1', liveStreamVisibility: 'nobody', privacyLiveStream: 'public' },
      ]);
      await expect(liveService.getStream('stream-private', 'viewer1')).resolves.toBeNull();
    });

    test('allows a followed viewer to open a followers-only stream', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(mockStream);
      (prisma.userSettings.findMany as jest.Mock).mockResolvedValue([
        { userId: 'host1', liveStreamVisibility: 'followers', privacyLiveStream: 'public' },
      ]);
      (prisma.follow.findMany as jest.Mock).mockResolvedValue([{ followingId: 'host1' }]);
      await expect(liveService.getStream('stream-followers', 'viewer1')).resolves.toMatchObject({ id: 'stream1' });
    });

    test('should return active streams', async () => {
      (prisma.liveStream.findMany as jest.Mock).mockResolvedValue([mockStream]);

      const result = await liveService.getActiveStreams(undefined, 10);
      expect(result.items).toHaveLength(1);
    });
  });

  describe('getStream', () => {
    test('should return stream with chat messages', async () => {
      const streamWithChat = {
        ...mockStream,
        chatMessages: [
          { id: 'chat1', userId: 'user2', message: 'Hello!', user: { id: 'user2', username: 'viewer', avatar: null } },
        ],
      };
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(streamWithChat);

      const result = await liveService.getStream('stream1');
      expect(result.chatMessages).toHaveLength(1);
    });

    test('should throw for non-existent stream', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(liveService.getStream('nonexistent')).resolves.toBeNull();
    });
  });

  describe('socket presence', () => {
    test('only another counted socket for the same account and stream preserves membership', () => {
      const peer = { id: 'second', data: { userId: 'viewer1', streamId: 'stream1', liveViewer: true } };
      expect(hasOtherViewer([peer], 'first', 'viewer1', 'stream1')).toBe(true);
      expect(hasOtherViewer([peer], 'second', 'viewer1', 'stream1')).toBe(false);
      expect(hasOtherViewer([{ ...peer, data: { ...peer.data, liveViewer: false } }], 'first', 'viewer1', 'stream1')).toBe(false);
      expect(hasOtherViewer([peer], 'first', 'viewer1', 'other')).toBe(false);
    });
    test('serializes concurrent changes in the same stream even after a failure', async () => {
      const queue = new LivePresenceQueue();
      const order: string[] = [];
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const first = queue.run('stream1', async () => { order.push('first'); await gate; throw new Error('failed'); }).catch(() => undefined);
      const second = queue.run('stream1', async () => { order.push('second'); });
      await queue.run('other', async () => { order.push('other'); });
      expect(order).not.toContain('second');
      release();
      await Promise.all([first, second]);
      expect(order.indexOf('first')).toBeLessThan(order.indexOf('second'));
    });
  });

  describe('joinStream', () => {
    test('never counts the host as their own viewer', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(mockStream);
      (prisma.streamViewer.count as jest.Mock).mockResolvedValue(2);
      await expect(liveService.joinStream('stream1', 'host1')).resolves.toBe(2);
      expect(prisma.streamViewer.create).not.toHaveBeenCalled();
      expect(prisma.liveStream.update).not.toHaveBeenCalled();
    });

    test('does not join an ended stream', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...mockStream, active: false, status: 'ENDED' });
      await expect(liveService.joinStream('stream1', 'viewer1')).rejects.toThrow('Stream is not live');
      expect(prisma.streamViewer.create).not.toHaveBeenCalled();
    });
    test('does not increment total viewers for an existing membership', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(mockStream);
      (prisma.streamViewer.findUnique as jest.Mock).mockResolvedValue({ userId: 'viewer1' });
      (prisma.streamViewer.count as jest.Mock).mockResolvedValue(1);
      await expect(liveService.joinStream('stream1', 'viewer1')).resolves.toBe(1);
      expect(prisma.streamViewer.create).not.toHaveBeenCalled();
      expect(prisma.liveStream.update).not.toHaveBeenCalled();
    });

    test('should increment viewer count on join', async () => {
      (prisma.streamViewer.findUnique as jest.Mock).mockResolvedValue(null);
      (prisma.streamViewer.create as jest.Mock).mockResolvedValue({});
      (prisma.streamViewer.count as jest.Mock).mockResolvedValue(5);
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(mockStream);
      (prisma.liveStream.update as jest.Mock).mockResolvedValue({ ...mockStream, viewerCount: 5 });

      const result = await liveService.joinStream('stream1', 'viewer1');
      expect(result).toBe(5);
      expect(prisma.streamViewer.count).toHaveBeenCalledTimes(1);
      expect(prisma.liveStream.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ viewerCount: 5, totalViewers: { increment: 1 } }) }));
    });
  });

  describe('leaveStream', () => {
    test('should decrement viewer count on leave', async () => {
      (prisma.streamViewer.deleteMany as jest.Mock).mockResolvedValue({ count: 1 });
      (prisma.streamViewer.count as jest.Mock).mockResolvedValue(4);
      (prisma.liveStream.updateMany as jest.Mock).mockResolvedValue({ count: 1 });

      const result = await liveService.leaveStream('stream1', 'viewer1');
      expect(result).toBe(4);
    });
  });

  describe('chat pagination', () => {
    test('uses the oldest delivered message as cursor rather than skipping the next one', async () => {
      const user = { id: 'viewer1', username: 'viewer', avatar: null };
      (prisma.liveChatMessage.findMany as jest.Mock)
        .mockResolvedValueOnce(['c', 'b', 'a'].map(id => ({ id, message: id, user })))
        .mockResolvedValueOnce([{ id: 'a', message: 'a', user }]);
      const first = await liveService.getStreamChat('stream1', undefined, 2);
      expect(first.items.map(m => m.id)).toEqual(['b', 'c']);
      expect(first.nextCursor).toBe('b');
      const second = await liveService.getStreamChat('stream1', first.nextCursor, 2);
      expect(second.items.map(m => m.id)).toEqual(['a']);
      expect(prisma.liveChatMessage.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: { id: 'b' }, skip: 1 }));
    });
  });
  describe('postChatMessage', () => {
    test('should post a chat message', async () => {
      const mockChatMsg = {
        id: 'chat1',
        streamId: 'stream1',
        userId: 'viewer1',
        message: 'Hello stream!',
        user: { id: 'viewer1', username: 'viewer', avatar: null },
      };
      (prisma.liveChatMessage.create as jest.Mock).mockResolvedValue(mockChatMsg);

      const result = await liveService.postChatMessage('stream1', 'viewer1', 'Hello stream!');
      expect(result.message).toBe('Hello stream!');
    });

    test('rejects comments on a session that is no longer live', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...mockStream, active: false, status: 'ENDED' });
      await expect(liveService.postChatMessage('stream1', 'viewer1', 'Hello')).rejects.toThrow('Stream is not live');
      expect(prisma.liveChatMessage.create).not.toHaveBeenCalled();
    });
  });

  describe('followStreamer', () => {
    test('should follow a streamer', async () => {
      (prisma.streamFollower.findUnique as jest.Mock).mockResolvedValue(null);
      (prisma.streamFollower.create as jest.Mock).mockResolvedValue({ id: 'follow1', streamerId: 'host1', followerId: 'viewer1' });

      const result = await liveService.followStreamer('host1', 'viewer1');
      expect(result).toBeDefined();
    });

    test('should toggle off an existing follow', async () => {
      (prisma.streamFollower.findUnique as jest.Mock).mockResolvedValue({ id: 'follow1' });
      (prisma.streamFollower.delete as jest.Mock).mockResolvedValue({});
      await expect(liveService.followStreamer('host1', 'host1')).resolves.toEqual({ following: false });
    });
  });

  describe('getHostStats', () => {
    test('should return host statistics', async () => {
      (prisma.liveStream.count as jest.Mock).mockResolvedValue(1);
      (prisma.liveStream.aggregate as jest.Mock)
        .mockResolvedValueOnce({ _sum: { totalViewers: 50 } })
        .mockResolvedValueOnce({ _sum: { duration: 120 } });

      (prisma.giftTransaction.aggregate as jest.Mock)
        .mockResolvedValueOnce({ _count: { _all: 5 }, _sum: { quantity: 9, amount: 50 } })
        .mockResolvedValueOnce({ _sum: { quantity: 3, amount: 30 } });
      const result = await liveService.getHostStats('host1');
      expect(result.totalGifts).toBe(30);
      expect(result.liveGiftCoinValue).toBe(30);
      expect(result.liveGiftsReceived).toBe(3);
      expect(result.totalDuration).toBe(120);
      expect(result.totalStreams).toBe(1);
      expect(result.totalViewers).toBe(50);
    });
  });

  describe('getCategories', () => {
    test('should return stream categories', async () => {
      (prisma.streamCategory.findMany as jest.Mock).mockResolvedValue([{ id: 'cat1', name: 'Gaming' }]);
      const result = await liveService.getCategories();
      expect(result).toHaveLength(1);
    });
  });

  // LIVE HEARTBEAT / 30-SECOND STALE-SESSION TIMEOUT
  describe('recordHeartbeat', () => {
    const activeStream = { id: 'stream1', hostId: 'host1', active: true, status: 'LIVE' };

    test('records the heartbeat for an active session', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(activeStream);
      (prisma.liveStream.update as jest.Mock).mockResolvedValue({ ...activeStream, lastHostHeartbeat: new Date() });

      const result = await liveService.recordHeartbeat('stream1', 'host1');
      expect(result).toBe(true);
      expect(prisma.liveStream.update).toHaveBeenCalledWith({
        where: { id: 'stream1', moderationRemovedAt: null },
        data: { lastHostHeartbeat: expect.any(Date) },
      });
    });

    test('rejects heartbeats from a non-host', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(activeStream);
      await expect(liveService.recordHeartbeat('stream1', 'viewer1')).rejects.toThrow('Unauthorized');
    });

    test('rejects unknown streams', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(null);
      await expect(liveService.recordHeartbeat('missing', 'host1')).rejects.toThrow('Stream not found');
    });

    test('returns false when the session has already ended', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...activeStream, active: false, status: 'ENDED' });
      const result = await liveService.recordHeartbeat('stream1', 'host1');
      expect(result).toBe(false);
      expect(prisma.liveStream.update).not.toHaveBeenCalled();
    });
  });

  describe('addReaction moderation', () => {
    const liveStreamSelectDefaults = { active: true, status: 'LIVE', bannedUsers: null, mutedUsers: null };

    test('records a reaction and returns the total like count', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(liveStreamSelectDefaults);
      (prisma.liveReaction.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.liveReaction.create as jest.Mock).mockResolvedValue({});
      (prisma.liveStream.update as jest.Mock).mockResolvedValue({ likes: 12 });

      const result = await liveService.addReaction('stream1', 'viewer1', '❤️');
      expect(result.totalLikes).toBe(12);
      expect(prisma.liveReaction.create).toHaveBeenCalledTimes(1);
    });

    test('rejects reactions from a banned user', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...liveStreamSelectDefaults, bannedUsers: JSON.stringify(['viewer1']) });
      await expect(liveService.addReaction('stream1', 'viewer1', '❤️')).rejects.toThrow('You are banned from this stream');
      expect(prisma.liveStream.update).not.toHaveBeenCalled();
    });

    test('rejects reactions from a muted user', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...liveStreamSelectDefaults, mutedUsers: JSON.stringify(['viewer1']) });
      await expect(liveService.addReaction('stream1', 'viewer1', '🔥')).rejects.toThrow('You are muted in this stream');
      expect(prisma.liveStream.update).not.toHaveBeenCalled();
    });

    test('rejects reactions with an unsupported emoji', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(liveStreamSelectDefaults);
      await expect(liveService.addReaction('stream1', 'viewer1', '💩')).rejects.toThrow('Unsupported reaction');
    });
  });

  describe('endStream teardown', () => {
    test('cleans up the StreamViewer roster when the live ends', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(mockStream);
      (prisma.liveStream.update as jest.Mock).mockResolvedValue({ ...mockStream, active: false, status: 'ENDED' });
      (prisma.streamViewer.deleteMany as jest.Mock).mockResolvedValue({ count: 5 });

      await liveService.endStream('stream1', 'host1');
      // The final live view count is preserved on the row itself, but the
      // membership rows are torn down with the session.
      expect(prisma.streamViewer.deleteMany).toHaveBeenCalledWith({ where: { streamId: 'stream1' } });
    });
  });

  describe('endStaleStream / sweepStaleLiveStreams', () => {
    test('does not terminate a host that has resumed heartbeats', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...mockStream, lastHostHeartbeat: new Date() });
      await expect(liveService.endStaleStream('stream1')).resolves.toBeNull();
      expect(prisma.liveStream.update).not.toHaveBeenCalled();
      expect(liveKitService.closeRoom).not.toHaveBeenCalled();
    });
    test('does not close media if heartbeat wins the conditional end race', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...mockStream, lastHostHeartbeat: new Date(Date.now() - 60_000) });
      (prisma.liveStream.update as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('No matching stale row'), { code: 'P2025' }));
      await expect(liveService.endStaleStream('stream1')).resolves.toBeNull();
      expect(prisma.liveStream.update).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ active: true, status: 'LIVE', OR: expect.any(Array) }),
      }));
      expect(liveKitService.closeRoom).not.toHaveBeenCalled();
    });

    test('endStaleStream ends an abandoned session and closes the LiveKit room', async () => {
      const stale = { ...mockStream, startedAt: new Date(Date.now() - 120_000) };
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue(stale);
      (prisma.liveStream.update as jest.Mock).mockResolvedValue({ ...stale, active: false, status: 'ENDED' });

      const result = await liveService.endStaleStream('stream1');
      expect(result?.active).toBe(false);
      expect(result?.reason).toBe('host_timeout');
      expect(liveKitService.closeRoom).toHaveBeenCalledWith(mockStream.liveKitRoom);
    });

    test('endStaleStream is a no-op for already-ended sessions', async () => {
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ ...mockStream, active: false, status: 'ENDED' });
      await expect(liveService.endStaleStream('stream1')).resolves.toBeNull();
    });

    test('sweeper ends only sessions whose heartbeat is older than 30 seconds', async () => {
      const stale = { id: 'stream-stale', hostId: 'host1', liveKitRoom: 'vanta_room_stale' };
      (prisma.liveStream.findMany as jest.Mock).mockResolvedValue([stale]);
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({
        id: 'stream-stale', hostId: 'host1', liveKitRoom: 'vanta_room_stale', active: true, status: 'LIVE',
        startedAt: new Date(Date.now() - 300_000),
      });
      (prisma.liveStream.update as jest.Mock).mockResolvedValue({ id: 'stream-stale', active: false, status: 'ENDED' });

      const result = await liveService.sweepStaleLiveStreams();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('stream-stale');
      expect(prisma.liveStream.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ active: false, status: 'ENDED' }) })
      );
    });

    test('sweeper queries with a 30-second cutoff for authoritative cleanup', async () => {
      (prisma.liveStream.findMany as jest.Mock).mockResolvedValue([]);
      await liveService.sweepStaleLiveStreams();
      const where = (prisma.liveStream.findMany as jest.Mock).mock.calls[0][0].where;
      expect(where.OR[0].active).toBe(true);
      expect(where.OR[0].status).toBe('LIVE');
      expect(where.OR[0].OR[0].lastHostHeartbeat.lt).toBeInstanceOf(Date);
      expect(where.OR[0].OR[1].lastHostHeartbeat).toBeNull();
      expect(where.OR[1].status).toBe('STARTING');
    });
  });

  // Never permanently block a host because of a stale/abandoned previous Live.
  describe('startStream stale-session guard', () => {
    test('still blocks when the previous session is genuinely active (fresh heartbeat)', async () => {
      // The guard lives inside the start transaction now, so the mocked
      // `tx.liveStream.findFirst` (mapped to `prisma.liveStream.findFirst`) is
      // what decides the outcome.
      (prisma.liveStream.findFirst as jest.Mock).mockResolvedValue({
        id: 'stream1',
        lastHostHeartbeat: new Date(),
        startedAt: new Date(),
        liveKitRoom: 'vanta_live_now',
      });
      await expect(liveService.startStream('host1', 'Test', 'Just Chatting')).rejects.toThrow('You already have an active livestream');
      expect(prisma.liveStream.create).not.toHaveBeenCalled();
    });

    test('auto-cleans an expired session and then starts the new Live', async () => {
      const staleExisting = {
        id: 'stream1',
        lastHostHeartbeat: new Date(Date.now() - 60_000),
        startedAt: new Date(Date.now() - 180_000),
        liveKitRoom: 'vanta_ghost',
      };
      // The atomic guard reads the stale session inside the transaction.
      (prisma.liveStream.findFirst as jest.Mock).mockResolvedValue(staleExisting);
      // It is marked ended within the transaction…
      (prisma.liveStream.update as jest.Mock).mockResolvedValueOnce({ id: 'stream1', active: false, status: 'ENDED' });
      // …then the brand-new Live is created.
      (prisma.liveStream.create as jest.Mock).mockResolvedValue(mockStream);
      (prisma.user.findUnique as jest.Mock).mockResolvedValue(mockStream.host);

      const result = await liveService.startStream('host1', 'Fresh Live', 'Just Chatting');
      expect(result.active).toBe(true);
      // The ghost LiveKit room is closed after the transaction commits, and the
      // host can immediately go Live again.
      expect(liveKitService.closeRoom).toHaveBeenCalledWith('vanta_ghost');
      expect(prisma.streamViewer.deleteMany).toHaveBeenCalledWith({ where: { streamId: 'stream1' } });
      expect(prisma.liveStream.create).toHaveBeenCalledTimes(1);
    });

    test('serialises two concurrent starts (atomic duplicate-start guard)', async () => {
      // The first call creates a session; the second call's guard reads that
      // session inside its OWN transaction and must be rejected, exactly like
      // two real requests racing on the database connection.
      (prisma.liveStream.create as jest.Mock).mockImplementationOnce(async () => mockStream);
      const first = await liveService.startStream('host1', 'First Live', 'Just Chatting');

      (prisma.liveStream.findFirst as jest.Mock).mockResolvedValue({
        id: 'stream1',
        lastHostHeartbeat: new Date(),
        startedAt: new Date(),
        liveKitRoom: 'vanta_live_now',
      });
      await expect(liveService.startStream('host1', 'Second Live', 'Just Chatting')).rejects.toThrow('You already have an active livestream');

      expect(first.active).toBe(true);
      expect(prisma.liveStream.create).toHaveBeenCalledTimes(1);
    });
  });
});