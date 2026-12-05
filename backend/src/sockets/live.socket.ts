import { sweepSuspendedLiveAccess } from '../services/suspension-live.service';
import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { prisma } from '../prisma';
import { liveService, giftService } from '../services';
import { LIVE_SESSION_SWEEP_INTERVAL_MS } from '../services/live.service';
import { liveKitService } from '../services/livekit.service';
import { GuestInvitations } from '../services/live-guest-invitations';
import { LivePresenceQueue, hasOtherViewer, withLivePresenceLock } from '../services/live-presence';
import { liveRateLimiter, type LiveRateAction } from '../security/liveRateLimiter';

// In-process stream → hostId cache (set when a host opens the control room). Used
// for guaranteed real-time delivery to the host's `user_` room so comments/gift
// events always reach them even if their socket left a stream room on reconnect.
const streamHosts = new Map<string, string>();

// In-process stream → { hostId, approvedGuests } cache, so we can classify a
// departing socket as a genuine viewer vs the host or a stage guest WITHOUT an
// extra DB round-trip on every leave/reconnect. This is the root-cause guard for
// the "Host left live"/"guest left live" false alarms: a host opening their own
// stream as a viewer (preview/moderation), or a guest switching viewer sockets,
// must NEVER broadcast a spurious `viewer_left`/`live_event('left')` to everyone.
const streamRoles = new Map<string, { hostId: string; approvedGuests: Set<string> }>();

/** Resolve (and cache) the host + stage-guest ids for a stream, or null. */
async function getStreamRoles(streamId: string): Promise<{ hostId: string; approvedGuests: Set<string> } | null> {
  const cached = streamRoles.get(streamId);
  if (cached) return cached;
  try {
    const stream = await prisma.liveStream.findUnique({
      where: { id: streamId },
      select: { id: true, hostId: true, approvedGuests: true },
    });
    if (!stream) return null;
    let guests = new Set<string>();
    try {
      const parsed = stream.approvedGuests ? JSON.parse(stream.approvedGuests) : [];
      if (Array.isArray(parsed)) guests = new Set(parsed.map(String));
    } catch {
      /* malformed JSON → treat as no stage guests */
    }
    const roles = { hostId: stream.hostId, approvedGuests: guests };
    streamRoles.set(streamId, roles);
    return roles;
  } catch {
    return null;
  }
}

/** Forget the cached roles for a stream (called whenever host/guest state changes). */
function invalidateStreamRoles(streamId: string) {
  streamRoles.delete(streamId);
}

/**
 * Classify a user's relationship to a stream for join/leave broadcast purposes.
 * A user that is the host or an approved stage guest is NOT a "viewer" in the
 * social sense — their control-studio socket / guest sockets joining or leaving
 * must not be announced as a viewer joining/leaving, nor counted against the
 * viewer roster the same way. Only genuine viewers announce + count.
 */
async function getStreamRole(streamId: string, userId: string): Promise<'host' | 'guest' | 'viewer'> {
  const roles = await getStreamRoles(streamId);
  if (!roles) return 'viewer';
  if (userId === roles.hostId) return 'host';
  if (roles.approvedGuests.has(userId)) return 'guest';
  return 'viewer';
}

/** Emit a lightweight typed activity event (system messages) to the room + host. */
function emitActivity(io: Server, streamId: string, type: string, payload: Record<string, unknown>) {
  const hostId = streamHosts.get(streamId);
  const event = { streamId, type, ...payload, at: new Date().toISOString() };
  io.to(hostId ? [`stream_${streamId}`, `user_${hostId}`] : `stream_${streamId}`).emit('live_event', event);
}

/** Fetch a user's public identity for event payloads. */
async function getUserIdentity(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, username: true, fullName: true, avatar: true, verified: true } });
  return user
    ? { id: user.id, username: user.username, displayName: user.fullName || user.username, avatar: user.avatar, verified: !!user.verified }
    : { id: userId, username: userId.slice(0, 8), displayName: 'User', avatar: null, verified: false };
}

export const handleLiveSocket = (io: Server, scheduleSweep?: (work: () => Promise<void>, intervalMs: number) => void) => {
  const invitations = new GuestInvitations();
  const presence = new LivePresenceQueue();
  io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) return next(new Error('Authentication error'));

    if (!process.env.JWT_SECRET) {
      return next(new Error('Server configuration error'));
    }
    jwt.verify(token, process.env.JWT_SECRET, (err: any, decoded: any) => {
      if (err) return next(new Error('Authentication error'));
      socket.data.userId = decoded.userId;
      next();
    });
  });

  io.on('connection', (socket: Socket) => {
    const userId = socket.data.userId;
    socket.data.streamId = null;

    /**
     * Real-time event rate limiting (per authenticated user, per action).
     * Rejects floods before they reach the DB write path or the room broadcast.
     * `errorEvent` is the existing per-feature error channel (chat_error,
     * stream_error, gift_error, guest_error…) so clients keep surfacing these
     * as normal recoverable errors instead of an unexpected generic event.
     */
    const rateLimit = (action: LiveRateAction, errorEvent: string, message?: string): boolean => {
      const result = liveRateLimiter.check(userId, action);
      if (!result.ok) {
        socket.emit(errorEvent, {
          error: message || 'Too many requests. Please slow down.',
          retryAfterMs: result.retryAfterMs,
        });
        return false;
      }
      return true;
    };

    // Socket transitions must be ordered even when a user joins/leaves rapidly.
    let transition: Promise<unknown> = Promise.resolve();
    const serialize = <T>(work: () => Promise<T>): Promise<T> => {
      const next = transition.catch(() => undefined).then(work);
      transition = next;
      return next;
    };
    const leaveCurrentStream = async () => {
      const current = socket.data.streamId as string | null;
      if (!current) return;
      const counted = socket.data.liveViewer === true;
      if (!counted) {
        socket.data.streamId = null;
        socket.data.liveViewer = false;
        await socket.leave(`stream_${current}`);
        return;
      }
      await presence.run(current, async () => {
        const result = await withLivePresenceLock(prisma, current, async tx => {
          socket.data.streamId = null;
          socket.data.liveViewer = false;
          await socket.leave(`stream_${current}`);
          // Query only this authenticated account's sockets, not the entire broadcast.
          const peers = await io.in(`user_${userId}`).fetchSockets();
          if (hasOtherViewer(peers, socket.id, userId, current)) return null;
          return liveService.leaveStream(current, userId, tx);
        });
        if (result === null) return;
        const count = result;
        io.to(`stream_${current}`).emit('viewer_count', { streamId: current, viewers: count });
        // Roster changes apply to guests too; social notices only to viewers.
        const role = await getStreamRole(current, userId);
        io.to(`stream_${current}`).emit('viewer_left', { streamId: current, userId, viewers: count });
        if (role === 'viewer') emitActivity(io, current, 'left', { user: await getUserIdentity(userId) });
      });
    };

    socket.on('join_stream', (streamId: string) => {
      void serialize(async () => {
        try {
          if (typeof streamId !== 'string' || streamId.length > 128) throw new Error('Invalid stream');
          if (!rateLimit('join', 'stream_error') || !socket.connected) return;
          if (socket.data.streamId === streamId) return;
          await leaveCurrentStream();
          await presence.run(streamId, async () => {
            if (!socket.connected) return;
            const joined = await withLivePresenceLock(prisma, streamId, async tx => {
            if (!socket.connected) return null;
            // Every counted socket enters its account room before its stream room.
            // The predicate still checks stream identity and counted viewer status.
            await socket.join(`user_${userId}`);
            if (!socket.connected) return null;
            const peers = await io.in(`user_${userId}`).fetchSockets();
            const alreadyPresent = hasOtherViewer(peers, socket.id, userId, streamId);
            const count = await liveService.joinStream(streamId, userId, tx);
            const owner = await tx.liveStream.findUniqueOrThrow({ where: { id: streamId }, select: { hostId: true, approvedGuests: true } });
            const approved = owner.approvedGuests ? JSON.parse(owner.approvedGuests) : [];
            const role = owner.hostId === userId ? 'host' : Array.isArray(approved) && approved.includes(userId) ? 'guest' : 'viewer';
            if (!socket.connected) {
              if (!alreadyPresent && role !== 'host') await liveService.leaveStream(streamId, userId, tx);
              return null;
            }
            await socket.join(`stream_${streamId}`);
            socket.data.streamId = streamId;
            socket.data.liveViewer = role !== 'host';
            return { count, role, alreadyPresent };
            }).catch(async error => {
              // Roll back the local room attachment if the database commit failed.
              socket.data.streamId = null;
              socket.data.liveViewer = false;
              await socket.leave(`stream_${streamId}`);
              throw error;
            });
            if (!joined) return;
            const { count, role, alreadyPresent } = joined;
            io.to(`stream_${streamId}`).emit('viewer_count', { streamId, viewers: count });
            if (!alreadyPresent && role !== 'host') {
              const user = await getUserIdentity(userId);
              io.to(`stream_${streamId}`).emit('viewer_joined', { streamId, userId, username: user.username, avatar: user.avatar, viewers: count, role });
              if (role === 'viewer') emitActivity(io, streamId, 'joined', { user });
            }
            const members = await prisma.streamViewer.findMany({
              where: { streamId },
              include: { user: { select: { id: true, username: true, avatar: true } } },
              take: 250,
            });
            socket.emit('viewers_list', { streamId, viewers: members.map(m => m.user) });
          });
        } catch (err) {
          console.error('Error joining stream:', err);
          socket.emit('stream_error', { error: err instanceof Error ? err.message : 'Unable to join the stream' });
        }
      });
    });

    socket.on('leave_stream', (streamId: string) => {
      void serialize(async () => {
        if (socket.data.streamId === streamId) await leaveCurrentStream();
      }).catch(err => console.error('Error leaving stream:', err));
    });

    socket.on('send_comment', async (data, ack?: (result: { ok: boolean; error?: string }) => void) => {
      const { streamId, comment } = data || {};
      try {
        if (socket.data.streamId !== streamId || typeof comment !== 'string') throw new Error('Invalid chat request');
        // Real-time flood protection: 30 comments / 30s per user max. Rejected
        // comments never reach the DB write path nor the room broadcast.
        if (!rateLimit('comment', 'chat_error', 'Commenting too fast. Please slow down.')) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Commenting too fast. Please slow down.' });
          return;
        }
        const chatMessage = await liveService.postChatMessage(streamId, userId, comment);
        // Broadcast to the whole room (viewers + host) AND to the host's personal
        // `user_` room so comments always reach the host even if their socket
        // failed to rejoin a stream room after a reconnect.
        const hostId = streamHosts.get(streamId);
        io.to(hostId ? [`stream_${streamId}`, `user_${hostId}`] : `stream_${streamId}`).emit('new_comment', { streamId, message: chatMessage });
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err: any) {
        console.error('Error sending comment:', err);
        const error = err.message || 'Unable to send comment';
        if (typeof ack === 'function') ack({ ok: false, error });
        else socket.emit('chat_error', { error });
      }
    });

    socket.on('reaction', async (data) => {
      const { streamId, emoji } = data || {};
      try {
        if (socket.data.streamId !== streamId || typeof emoji !== 'string') throw new Error('Invalid reaction request');
        // Realtime flood protection: 60 taps / 10s per user. A rapid human tapper
        // stays comfortably under this; a scripted wave is throttled before it
        // hits the DB increment or fans out 60 broadcast events to every viewer.
        if (!rateLimit('reaction', 'chat_error', 'Reacting too fast. Please slow down.')) return;
        // A LIKE is an ephemeral live interaction — it is NOT a chat message.
        // addReaction aggregates the like into the stream's `likes` counter (and
        // persists at most one deduped LiveReaction marker per user+emoji), so
        // rapid taps never create per-tap chat rows or per-tap DB records.
        const reaction = await liveService.addReaction(streamId, userId, emoji);
        // Broadcast the lightweight floating-heart event to every viewer in the
        // room AND to the host's personal `user_` room so the streamer always
        // receives likes in realtime. No `live_event` is emitted for a like, so
        // it can never be rendered as a chat/activity line.
        const reactionEvent = { streamId, userId, emoji, totalLikes: reaction.totalLikes };
        const hostId = streamHosts.get(streamId);
        io.to(hostId ? [`stream_${streamId}`, `user_${hostId}`] : `stream_${streamId}`).except(socket.id).emit('reaction', reactionEvent);
      } catch (err) {
        console.error('Error sending reaction:', err);
      }
    });

    socket.on('send_gift', async (data) => {
      const { streamId, giftId, quantity, requestId, expectedPrice } = data || {};
      try {
        if (socket.data.streamId !== streamId || typeof giftId !== 'string') throw new Error('Invalid gift request');
        // Wallet churn protection: at most 5 live gifts per 15s per user. Gift
        // sends are wallet transactions — throttling here protects the atomic
        // send path and the recipient's coin conversion from scripted floods.
        if (!rateLimit('gift', 'gift_error', 'Sending gifts too fast. Please slow down.')) return;
        if (quantity !== undefined && quantity !== 1) throw new Error('Gift quantity is not supported');
        if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) throw new Error('A valid requestId is required');
        const stream = await liveService.getStream(streamId);
        if (!stream) throw new Error('Stream not found');
        
        const tx = await giftService.sendGift(userId, stream.hostId, giftId, streamId, { requestId, expectedPrice, requireExpectedPrice: true });
        // GiftService is the single publisher for normalized room events. Do
        // not emit a second, reduced payload here or viewers animate twice.
        socket.emit('gift_sent', tx);
        if (!('replayed' in tx && tx.replayed)) emitActivity(io, streamId, 'gift', { user: await getUserIdentity(userId), giftName: tx?.gift?.name || 'a gift', amount: tx?.amount, quantity: tx?.quantity || 1 });
      } catch (err) {
        console.error('Error sending gift:', err);
        socket.emit('gift_error', { error: err instanceof Error ? err.message : 'Failed to send gift' });
      }
    });

    // Host controls
    socket.on('end_stream', async (data) => {
      const { streamId } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        await liveService.endStream(streamId, userId);
        invalidateStreamRoles(streamId);
        io.to(`stream_${streamId}`).emit('stream_ended', { streamId });
        io.to(`stream_${streamId}`).emit('stream_state', { streamId, state: 'ENDED' });
        // Close LiveKit room in background
        const stream = await liveService.getStream(streamId);
        if (stream?.liveKitRoom) {
          liveKitService.closeRoom(stream.liveKitRoom).catch(() => {});
        }
      } catch (err) {
        console.error('Error ending stream:', err);
      }
    });

    // Host heartbeat — the studio sends this every ~10s while broadcasting.
    // The backend records `lastHostHeartbeat`; the server-side sweeper ends any
    // session whose heartbeat is missing for more than 30 seconds. This is the
    // fallback that catches closed tabs, crashed processes and lost networks.
    socket.on('live_heartbeat', async (data) => {
      const { streamId } = data || {};
      if (typeof streamId !== 'string' || streamId.length > 128) return;
      // Heartbeat cadence is ~10s; allow 12 per 30s so a reconnecting studio is
      // never cut off while a compromised client cannot ping the session alive.
      if (!rateLimit('heartbeat', 'stream_error')) return;
      try {
        const active = await liveService.recordHeartbeat(streamId, userId);
        if (!active) {
          socket.emit('stream_ended', { streamId, reason: 'session_expired' });
          socket.emit('stream_state', { streamId, state: 'ENDED' });
        } else {
          socket.emit('live_heartbeat_ack', { streamId, at: new Date().toISOString() });
        }
      } catch (err) {
        console.error('Error recording live heartbeat:', err);
      }
    });

    socket.on('stream_state', async (data) => {
      const { streamId, state } = data;
      try {
        if (socket.data.streamId !== streamId) return;
        const validStates = ['STARTING', 'LIVE', 'RECONNECTING', 'ENDED', 'FAILED'];
        if (!validStates.includes(state)) throw new Error('Invalid stream state');
        io.to(`stream_${streamId}`).emit('stream_state', { streamId, state });
      } catch (err) {
        console.error('Error updating stream state:', err);
      }
    });

    socket.on('mute_viewer', async (data) => {
      const { streamId, targetUserId } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        await liveService.muteViewer(streamId, userId, targetUserId);
        io.to(`stream_${streamId}`).emit('viewer_muted', { streamId, userId: targetUserId });
      } catch (err) {
        console.error('Error muting viewer:', err);
      }
    });

    socket.on('ban_viewer', async (data) => {
      const { streamId, targetUserId } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        await liveService.banViewer(streamId, userId, targetUserId);
        io.to(`stream_${streamId}`).emit('viewer_banned', { streamId, userId: targetUserId });
        // Also disconnect their socket from the room
        const sockets = await io.in(`stream_${streamId}`).fetchSockets();
        sockets.forEach(s => {
          if (s.data.userId === targetUserId) {
            s.leave(`stream_${streamId}`);
            s.emit('banned_from_stream', { streamId });
          }
        });
      } catch (err) {
        console.error('Error banning viewer:', err);
      }
    });

    socket.on('toggle_chat_pause', async (data) => {
      const { streamId } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        const stream = await liveService.toggleChatPause(streamId, userId);
        io.to(`stream_${streamId}`).emit('chat_paused', { 
          streamId, 
          paused: stream.chatPaused 
        });
      } catch (err) {
        console.error('Error toggling chat pause:', err);
      }
    });

    socket.on('toggle_slow_mode', async (data) => {
      const { streamId, interval } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        const stream = await liveService.toggleSlowMode(streamId, userId, interval);
        io.to(`stream_${streamId}`).emit('slow_mode', { 
          streamId, 
          enabled: stream.slowMode,
          interval: stream.slowModeInterval 
        });
      } catch (err) {
        console.error('Error toggling slow mode:', err);
      }
    });

    socket.on('update_stream_settings', async (data) => {
      const { streamId, settings } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        await liveService.updateStreamSettings(streamId, userId, settings);
        io.to(`stream_${streamId}`).emit('stream_settings_updated', { streamId, settings });
      } catch (err) {
        console.error('Error updating stream settings:', err);
      }
    });

    // Host joins the stream control room (no viewer-count impact) and receives
    // current chat history + moderation settings + pinned message.
    socket.on('host_room', (streamId: string) => {
      void serialize(async () => { try {
        if (typeof streamId !== 'string' || streamId.length > 128) throw new Error('Invalid stream');
        const stream = await liveService.getStream(streamId);
        if (!stream || !stream.active || stream.status !== 'LIVE' || stream.hostId !== userId) throw new Error('Not authorized');
        if (!socket.connected) return;
        if (socket.data.streamId !== streamId || socket.data.liveViewer) await leaveCurrentStream();
        if (!socket.connected) return;
        await socket.join(`stream_${streamId}`);
        socket.data.streamId = streamId;
        socket.data.liveViewer = false;
        streamHosts.set(streamId, userId);
        const chat = await liveService.getStreamChat(streamId, undefined, 100);
        const mod = await liveService.getStreamModeration(streamId, userId);
        const pinned = liveService.getPinnedMessage(streamId);
        socket.emit('viewer_count', { streamId, viewers: await liveService.countViewers(streamId) });
        socket.emit('host_chat_history', { streamId, messages: chat.items });
        socket.emit('host_settings', { streamId, settings: mod, pinned });
        const guestState = await liveService.getGuestState(streamId);
        socket.emit('guest_state', guestState);
      } catch (err) {
        console.error('Error joining host room:', err);
        socket.emit('stream_error', { error: err instanceof Error ? err.message : 'Unable to open studio chat' });
      } });
    });

    // Viewer shared the live — real-time system event to host + other viewers.
    socket.on('live_share', async (data) => {
      const { streamId } = data || {};
      try {
        if (typeof streamId !== 'string' || socket.data.streamId !== streamId) throw new Error('Invalid share request');
        if (!rateLimit('host_action', 'stream_error')) return;
        emitActivity(io, streamId, 'shared', { user: await getUserIdentity(userId) });
      } catch (err) {
        console.error('Error sharing stream:', err);
      }
    });

    // Viewer started following the host — real-time activity.
    socket.on('live_follow', async (data) => {
      const { streamId } = data || {};
      try {
        if (typeof streamId !== 'string' || socket.data.streamId !== streamId) throw new Error('Invalid follow request');
        emitActivity(io, streamId, 'followed', { user: await getUserIdentity(userId) });
      } catch (err) {
        console.error('Error following stream:', err);
      }
    });

    // --- Multi-guest stage -----------------------------------------------
    socket.on('guest_invite_candidates', async (data) => {
      try {
        if (!rateLimit('guest_action', 'guest_error')) return;
        const streamId = data?.streamId;
        if (typeof streamId !== 'string' || socket.data.streamId !== streamId) throw new Error('Invalid request');
        socket.emit('guest_invite_candidates', { streamId, viewers: await liveService.listGuestInvitationCandidates(streamId, userId) });
      } catch (err: any) { socket.emit('guest_error', { error: err.message }); }
    });
    socket.on('guest_invite', async (data, ack?: (result: { ok: boolean; error?: string }) => void) => {
      try {
        const { streamId, viewerId } = data || {};
        if (typeof streamId !== 'string' || typeof viewerId !== 'string' || socket.data.streamId !== streamId) throw new Error('Invalid invitation');
        if (!rateLimit('guest_action', 'guest_error')) throw new Error('Please retry shortly');
        await liveService.validateGuestInvitation(streamId, userId, viewerId);
        const offer = invitations.issue(streamId, userId, viewerId);
        io.to(`user_${viewerId}`).emit('guest_invited', { ...offer, host: await getUserIdentity(userId) });
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err: any) { if (typeof ack === 'function') ack({ ok: false, error: err.message }); }
    });
    socket.on('guest_invite_response', async (data, ack?: (result: { ok: boolean; error?: string }) => void) => {
      try {
        const { streamId, invitationId, accept } = data || {};
        if (typeof streamId !== 'string' || typeof invitationId !== 'string' || typeof accept !== 'boolean' || socket.data.streamId !== streamId) throw new Error('Invalid invitation response');
        if (!rateLimit('guest_request', 'guest_error')) throw new Error('Please retry shortly');
        const offer = invitations.consume(invitationId, streamId, userId);
        if (accept) {
          const { token, roomName } = await liveService.acceptGuestRequest(streamId, offer.hostId, userId, true);
          socket.emit('guest_accepted', { streamId, token, roomName, signalingUrl: liveKitService.getSignalingUrl() });
          invalidateStreamRoles(streamId);
          io.to(`stream_${streamId}`).emit('guest_state', await liveService.getGuestState(streamId));
        } else {
          io.to(`user_${offer.hostId}`).emit('guest_invite_declined', { streamId, viewerId: userId });
        }
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err: any) { if (typeof ack === 'function') ack({ ok: false, error: err.message }); }
    });
    socket.on('request_join', async (data) => {
      const { streamId } = data || {};
      try {
        if (typeof streamId !== 'string' || socket.data.streamId !== streamId) throw new Error('Invalid request');
        // Join-request spam protection: 4 requests / minute per user so a script
        // cannot fill the host's pending list with noise.
        if (!rateLimit('guest_request', 'guest_error', 'Requesting to join too often. Please wait.')) return;
        const result = await liveService.requestJoinGuest(streamId, userId);
        const requester = await getUserIdentity(userId);
        emitActivity(io, streamId, 'guest_request', { user: requester });
        socket.emit('guest_request_sent', result);
        const hostId = streamHosts.get(streamId);
        if (hostId) io.to(`user_${hostId}`).emit('guest_request', { streamId, user: requester });
      } catch (err: any) {
        socket.emit('guest_error', { error: err.message || 'Unable to request to join' });
      }
    });

    socket.on('cancel_request', async (data) => {
      const { streamId } = data || {};
      try {
        if (typeof streamId !== 'string') throw new Error('Invalid request');
        if (!rateLimit('guest_request', 'guest_error')) return;
        await liveService.cancelGuestRequest(streamId, userId);
        emitActivity(io, streamId, 'guest_cancelled', { user: { id: userId, username: (await getUserIdentity(userId)).username } });
        const hostId = streamHosts.get(streamId);
        const state = await liveService.getGuestState(streamId);
        io.to(`stream_${streamId}`).emit('guest_state', state);
        if (hostId) io.to(`user_${hostId}`).emit('guest_state', state);
      } catch (err) {
        console.error('Error cancelling guest request:', err);
      }
    });

    socket.on('guest_respond', async (data) => {
      const { streamId, viewerId, accept } = data || {};
      try {
        if (typeof streamId !== 'string' || typeof viewerId !== 'string') throw new Error('Invalid response');
        if (!rateLimit('guest_action', 'guest_error')) return;
        if (accept) {
          const { token, roomName } = await liveService.acceptGuestRequest(streamId, userId, viewerId);
          const guest = await getUserIdentity(viewerId);
          io.to(`user_${viewerId}`).emit('guest_accepted', { streamId, roomName, token, guest, signalingUrl: liveKitService.getSignalingUrl() });
          // Approval reserves a slot; announce joining only after publication.
        } else {
          await liveService.rejectGuestRequest(streamId, userId, viewerId);
          io.to(`user_${viewerId}`).emit('guest_rejected', { streamId });
          emitActivity(io, streamId, 'guest_rejected', { user: { id: viewerId, username: (await getUserIdentity(viewerId)).username } });
        }
        // Guest roster changed → refresh the host/guest role cache so join/leave
        // announcements classify the newly-approved/removed user correctly.
        invalidateStreamRoles(streamId);
        const guestState = await liveService.getGuestState(streamId);
        io.to(`stream_${streamId}`).emit('guest_state', guestState);
        io.to(`user_${userId}`).emit('guest_state', guestState);
      } catch (err: any) {
        socket.emit('guest_error', { error: err.message || 'Unable to respond to request' });
      }
    });

    socket.on('guest_ready', async (data, ack?: (result: { ok: boolean; error?: string }) => void) => {
      const { streamId } = data || {};
      try {
        if (typeof streamId !== 'string' || socket.data.streamId !== streamId) throw new Error('Invalid request');
        await liveService.confirmGuestReady(streamId, userId);
        const guest = await getUserIdentity(userId);
        emitActivity(io, streamId, 'guest_joined', { user: guest });
        io.to(`stream_${streamId}`).emit('guest_state', await liveService.getGuestState(streamId));
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err: any) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message || 'Guest media not ready' });
      }
    });

    socket.on('guest_remove', async (data) => {
      const { streamId, guestId } = data || {};
      try {
        if (typeof streamId !== 'string' || typeof guestId !== 'string') throw new Error('Invalid removal');
        if (!rateLimit('guest_action', 'guest_error')) return;
        await liveService.removeGuest(streamId, userId, guestId, true);
        invalidateStreamRoles(streamId);
        io.to(`user_${guestId}`).emit('guest_removed', { streamId });
        emitActivity(io, streamId, 'guest_removed', { user: { id: guestId, username: (await getUserIdentity(guestId)).username } });
        const guestState = await liveService.getGuestState(streamId);
        io.to(`stream_${streamId}`).emit('guest_state', guestState);
      } catch (err) {
        console.error('Error removing guest:', err);
      }
    });

    socket.on('guest_end_session', async (data) => {
      const { streamId, guestId } = data || {};
      try {
        if (typeof streamId !== 'string' || typeof guestId !== 'string') throw new Error('Invalid request');
        if (!rateLimit('guest_action', 'guest_error')) return;
        await liveService.endGuestSession(streamId, userId, guestId);
        invalidateStreamRoles(streamId);
        io.to(`user_${guestId}`).emit('guest_removed', { streamId });
        emitActivity(io, streamId, 'guest_removed', { user: { id: guestId, username: (await getUserIdentity(guestId)).username } });
        const guestState = await liveService.getGuestState(streamId);
        io.to(`stream_${streamId}`).emit('guest_state', guestState);
      } catch (err) {
        console.error('Error ending guest session:', err);
      }
    });

    socket.on('guest_leave', async (data, ack?: (result: { ok: boolean; error?: string }) => void) => {
      const { streamId } = data || {};
      try {
        if (typeof streamId !== 'string') throw new Error('Invalid request');
        if (!rateLimit('guest_action', 'guest_error')) return;
        await liveService.removeGuest(streamId, userId, userId, false);
        invalidateStreamRoles(streamId);
        emitActivity(io, streamId, 'guest_left', { user: { id: userId, username: (await getUserIdentity(userId)).username } });
        const guestState = await liveService.getGuestState(streamId);
        io.to(`stream_${streamId}`).emit('guest_state', guestState);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Unable to release guest slot' });
        console.error('Error leaving stage:', err);
      }
    });

    socket.on('guest_state_request', async (data) => {
      const { streamId } = data || {};
      try {
        if (typeof streamId !== 'string') throw new Error('Invalid request');
        const state = await liveService.getGuestState(streamId);
        socket.emit('guest_state', state);
      } catch (err) {
        console.error('Error fetching guest state:', err);
      }
    });

    // Host-only chat moderation.
    socket.on('delete_message', async (data) => {
      const { streamId, messageId } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        await liveService.deleteMessage(streamId, userId, messageId);
        io.to(`stream_${streamId}`).emit('message_deleted', { streamId, messageId });
      } catch (err) {
        console.error('Error deleting message:', err);
      }
    });

    socket.on('clear_chat', async (data) => {
      const { streamId } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        await liveService.clearChat(streamId, userId);
        io.to(`stream_${streamId}`).emit('chat_cleared', { streamId });
      } catch (err) {
        console.error('Error clearing chat:', err);
      }
    });

    socket.on('pin_message', async (data) => {
      const { streamId, messageId } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        const pinned = await liveService.pinMessage(streamId, userId, messageId);
        io.to(`stream_${streamId}`).emit('message_pinned', { streamId, pinned });
      } catch (err) {
        console.error('Error pinning message:', err);
      }
    });

    socket.on('unpin_message', async (data) => {
      const { streamId } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        await liveService.unpinMessage(streamId, userId);
        io.to(`stream_${streamId}`).emit('message_unpinned', { streamId });
      } catch (err) {
        console.error('Error unpinning message:', err);
      }
    });

    socket.on('unmute_viewer', async (data) => {
      const { streamId, targetUserId } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        await liveService.unmuteViewer(streamId, userId, targetUserId);
        io.to(`stream_${streamId}`).emit('viewer_unmuted', { streamId, userId: targetUserId });
      } catch (err) {
        console.error('Error unmuting viewer:', err);
      }
    });

    socket.on('unban_viewer', async (data) => {
      const { streamId, targetUserId } = data;
      try {
        if (!rateLimit('host_action', 'stream_error')) return;
        await liveService.unbanViewer(streamId, userId, targetUserId);
        io.to(`stream_${streamId}`).emit('viewer_unbanned', { streamId, userId: targetUserId });
      } catch (err) {
        console.error('Error unbanning viewer:', err);
      }
    });

    socket.on('disconnect', () => {
      void serialize(leaveCurrentStream).catch(err => console.error('Error releasing viewer:', err));
    });
  });

  // ---------------------------------------------------------------------------
  // Server-side stale-session sweeper (30-second heartbeat timeout).
  // ---------------------------------------------------------------------------
  // Runs on a fixed interval and is the AUTHORITATIVE cleanup path for a Live
  // whose host vanished without calling end_stream (browser closed, laptop
  // closed, network lost, process killed). Any session still marked active but
  // without a heartbeat for >30s is ended and viewers in the stream room are
  // told the Live is over. `beforeunload`/`pagehide` are explicitly NOT relied
  // on — they are unreliable, but the heartbeat timeout never is.
  const sweep = async (): Promise<void> => {
    try {
      invitations.prune();
      await sweepSuspendedLiveAccess().catch(() => console.warn('[LiveSweep] Suspension media enforcement will retry'));
      const ended = await liveService.sweepStaleLiveStreams();
      for (const stream of ended) {
        streamHosts.delete(stream.id);
        invalidateStreamRoles(stream.id);
        io.to(`stream_${stream.id}`).emit('stream_ended', { streamId: stream.id, reason: 'host_timeout' });
        io.to(`stream_${stream.id}`).emit('stream_state', { streamId: stream.id, state: 'ENDED' });
        io.to(`user_${stream.hostId}`).emit('stream_ended', { streamId: stream.id, reason: 'host_timeout' });
        // Notify the host (if they come back) with a copy of the live activity feed.
        emitActivity(io, stream.id, 'ended', { reason: 'host_timeout' });
      }
      for (const release of await liveService.sweepAbandonedGuestSlots()) {
        invalidateStreamRoles(release.streamId);
        for (const guestId of release.guestIds) io.to(`user_${guestId}`).emit('guest_removed', { streamId: release.streamId, reason: 'guest_timeout' });
        io.to(`stream_${release.streamId}`).emit('guest_state', await liveService.getGuestState(release.streamId));
      }
    } catch (err) {
      console.error('[LiveSweep] Sweep failed:', err);
    }
  };
  if (scheduleSweep) scheduleSweep(sweep, LIVE_SESSION_SWEEP_INTERVAL_MS);
  else {
    const sweepTimer = setInterval(sweep, LIVE_SESSION_SWEEP_INTERVAL_MS);
    sweepTimer.unref?.();
  }
};