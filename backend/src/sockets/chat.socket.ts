import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { chatService } from '../services/chat.service';
import { notificationService } from '../services/notification.service';
import { callSessionService } from '../services/call-session.service';
import { canRelayVideo, requestVideoUpgrade, resolveVideoUpgrade, validCallDescription } from '../services/call-video-consent';
import { presenceRegistry } from '../services/push/presence-registry';
import { pushNotificationService } from '../services/push/push-notification.service';
import { prisma } from '../prisma';
import { observeRoomPresence, PresenceTransitions } from '../services/realtime-presence';

let chatIO: Server | null = null;

function addConnection(userId: string, socketId: string) {
  return presenceRegistry.addConnection(userId, socketId);
}

function removeConnection(userId: string, socketId: string) {
  return presenceRegistry.removeConnection(userId, socketId);
}

/** Broadcast presence only to the audience allowed by the account owner's privacy settings. */
async function emitPresenceToAudience(
  io: Server,
  userId: string,
  mode: unknown,
  event: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const visibility = String(mode || 'everyone').toLowerCase();
  if (visibility === 'nobody' || visibility === 'noone' || visibility === 'none') return;
  if (visibility === 'followers' || visibility === 'following') {
    const followers = await prisma.follow.findMany({
      where: { followingId: userId },
      select: { followerId: true },
    });
    const rooms = [...new Set(followers.map(item => item.followerId))].map(id => `user_${id}`);
    if (rooms.length) io.to(rooms).emit(event, payload);
    return;
  }
  io.emit(event, payload);
}

async function broadcastPresenceChange(io: Server, userId: string, isOnline: boolean, lastActive: Date): Promise<void> {
  try {
    const settings = await prisma.userSettings.findUnique({
      where: { userId },
      select: { onlineStatus: true, lastSeen: true },
    });
    await emitPresenceToAudience(io, userId, settings?.onlineStatus, 'user_status', {
      userId, status: isOnline ? 'online' : 'offline',
    });
    await emitPresenceToAudience(io, userId, settings?.onlineStatus, 'presence:changed', {
      userId, isOnline,
    });
    await emitPresenceToAudience(io, userId, settings?.lastSeen, 'presence:changed', {
      userId, lastActive,
    });
  } catch (error) {
    // Fail closed: a database/settings lookup failure must not turn a private
    // presence event into a global broadcast.
    console.error('[chat] presence privacy broadcast failed:', error);
  }
}

/**
 * Resolve the OTHER participant id of a private 1-to-1 conversation, or null
 * when the conversation is missing, the caller is not a participant, or the
 * conversation is a group/channel. Calling is intentionally limited to private
 * direct chats only.
 */
async function getDirectCallPeer(conversationId: string, userId: string): Promise<string | null> {
  try {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { participants: { select: { userId: true } } },
    });
    if (!conversation || conversation.isGroup || conversation.type === "GROUP" || conversation.type === "CHANNEL") {
      return null;
    }
    const ids = conversation.participants.map(p => p.userId);
    if (!ids.includes(userId)) return null;
    return ids.find(id => id !== userId) || null;
  } catch {
    return null;
  }
}

export async function broadcastMessageEvent(conversationId: string, event: string, payload: unknown, legacyEvent?: string) {
  if (!chatIO) return;
  const participants = await chatService.getParticipantIds(conversationId);
  const raw = payload && typeof payload === 'object' ? payload as { id?: string; replyTo?: { id?: string } } : null;
  const post = raw?.id && ['message:new', 'message:updated'].includes(event)
    ? await prisma.message.findUnique({ where: { id: raw.id }, select: { deletedFor: true, hiddenBy: { select: { userId: true } }, replyTo: { select: { deletedFor: true, hiddenBy: { select: { userId: true } }, deletedAt: true, moderationRemovedAt: true } } } }) : null;
  const hidden = new Set(post?.hiddenBy.map(hide => hide.userId) || []);
  const hiddenReply = new Set(post?.replyTo?.hiddenBy.map(hide => hide.userId) || []);
  for (const participantId of participants) {
    if (!hidden.has(participantId) && post?.deletedFor !== participantId) {
      const hideReply = post?.replyTo && (post.replyTo.deletedAt || post.replyTo.moderationRemovedAt || post.replyTo.deletedFor === participantId || hiddenReply.has(participantId));
      const safePayload = raw ? { ...raw, ...(hideReply ? { replyTo: null } : {}) } as Record<string, unknown> : payload;
      if (safePayload && typeof safePayload === 'object') {
        delete (safePayload as Record<string, unknown>).deletedFor;
        delete (safePayload as Record<string, unknown>).hiddenBy;
      }
      chatIO.to(`user_${participantId}`).emit(event, safePayload);
      if (legacyEvent) chatIO.to(`user_${participantId}`).emit(legacyEvent, safePayload);
    }
    chatIO.to(`user_${participantId}`).emit('conversations:refresh', { conversationId });
  }
  // Edits, reactions and pins cannot change unread counts. Reads only change
  // the reader's count, not every participant's count.
  if (event === 'message:new' || event === 'message:deleted') {
    await emitChatUnreadCounts(conversationId, participants);
  } else if (event === 'messages:read' && payload && typeof payload === 'object' && 'readerId' in payload) {
    const readerId = payload.readerId;
    if (typeof readerId === 'string' && participants.includes(readerId)) await emitChatUnreadCounts(conversationId, [readerId]);
  }
}

export async function emitLocalMessageHidden(conversationId: string, messageId: string, userId: string) {
  if (!chatIO) return;
  chatIO.to(`user_${userId}`).emit('message:deleted', { id: messageId, conversationId, deletedAt: new Date().toISOString() });
  chatIO.to(`user_${userId}`).emit('conversations:refresh', { conversationId });
  await emitChatUnreadCounts(conversationId, [userId]);
}

/**
 * Emits the authoritative total-unread-message count to a conversation's
 * participants. Single realtime source of truth for the Chat badge; clients
 * apply the value directly so duplicate events can never double-count.
 */
export async function emitChatUnreadCounts(conversationId: string, knownParticipants?: readonly string[]) {
  if (!chatIO) return;
  try {
    const participantIds = knownParticipants ?? await chatService.getParticipantIds(conversationId);
    // Bound database concurrency rather than launching two queries for every
    // member of a large channel simultaneously.
    for (let offset = 0; offset < participantIds.length; offset += 16) {
      await Promise.all(participantIds.slice(offset, offset + 16).map(async participantId => {
        const count = await chatService.getUnreadCount(participantId);
        chatIO.to(`user_${participantId}`).emit('chat_unread_count', { count });
      }));
    }
  } catch (error) {
    console.error('[chat] emitChatUnreadCounts failed:', error);
  }
}

export const handleChatSocket = (io: Server, cluster?: { ready: () => boolean }) => {
  chatIO = io;
  const transitions = new PresenceTransitions();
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

  io.on('connection', async (socket: Socket) => {
    const userId = socket.data.userId;
    const connectionCount = addConnection(userId, socket.id);
    const joined = Promise.resolve(socket.join(`user_${userId}`));

    // Register cleanup before awaiting I/O so even a fast disconnect is tracked.
    socket.on('disconnect', () => {
      const lastActive = new Date();
      removeConnection(userId, socket.id);
      void transitions.run(userId, async () => {
        if (presenceRegistry.count(userId) > 0) return;
        if (cluster) {
          const observed = await observeRoomPresence(io, userId, cluster.ready, () => presenceRegistry.count(userId));
          if (observed !== 'offline') return;
        }
        // Do not overwrite a newer online transition recorded while looking up peers.
        const updated = await prisma.userPresence.updateMany({
          where: { userId, isOnline: true, lastActive: { lte: lastActive } },
          data: { isOnline: false, lastActive },
        });
        if (updated.count > 0 && presenceRegistry.count(userId) === 0) {
          await broadcastPresenceChange(io, userId, false, lastActive);
        }
      }).catch(() => console.warn('[Presence] Offline transition unavailable'));
    });

    // Do not delay registration of chat/call handlers behind presence I/O.
    const lastActive = new Date();
    if (connectionCount === 1 || cluster) {
      void transitions.run(userId, async () => {
        await joined;
        if (!socket.connected && presenceRegistry.count(userId) === 0) return;
        await prisma.userPresence.upsert({
          where: { userId }, update: { isOnline: true, lastActive },
          create: { userId, isOnline: true, lastActive },
        });
        if (presenceRegistry.count(userId) > 0 && connectionCount === 1) {
          await broadcastPresenceChange(io, userId, true, lastActive);
        }
      }).catch(() => console.warn('[Presence] Online transition unavailable'));
    } else {
      void joined.catch(() => console.warn('[Presence] Room join unavailable'));
    }

    socket.on('join_conversation', async (conversationId: string) => {
      if (await chatService.isParticipant(conversationId, userId)) socket.join(`conversation_${conversationId}`);
    });
    socket.on('conversation:join', async (conversationId: string, ack?: (value: unknown) => void) => {
      const ok = await chatService.isParticipant(conversationId, userId);
      if (ok) socket.join(`conversation_${conversationId}`);
      ack?.({ ok });
    });

    socket.on('leave_conversation', async (conversationId: string) => {
      // Leaving a room must remain possible after membership has been revoked.
      if (typeof conversationId === 'string') socket.leave(`conversation_${conversationId}`);
    });

    socket.on('send_message', async (data) => {
      const { conversationId, content } = data;
      try {
        const message = await chatService.sendMessage(conversationId, userId, content);
        await broadcastMessageEvent(conversationId, 'message:new', message, 'receive_message');
        await chatService.dispatchRecipientNotifications(message);
        socket.emit('message_sent', message);
      } catch (error) {
        console.error('Error sending message via service:', error);
        socket.emit('message_error', { error: 'Failed to send message' });
      }
    });

    // Typing indicators respect the sender's "typing indicators" preference:
    // when disabled, the user's typing activity is never relayed to others.
    const canSignalTyping = async (): Promise<boolean> => {
      try {
        const settings = await prisma.userSettings.findUnique({
          where: { userId },
          select: { typingIndicators: true },
        });
        return settings?.typingIndicators !== false;
      } catch {
        return false;
      }
    };

    // Only current participants receive typing events, even if a removed
    // member still has a socket in the old conversation room.
    const emitTyping = async (conversationId: string, event: string, typing?: boolean) => {
      if (typeof conversationId !== 'string' || !await chatService.isParticipant(conversationId, userId) || !await canSignalTyping()) return;
      const rooms = (await chatService.getParticipantIds(conversationId)).filter(id => id !== userId).map(id => `user_${id}`);
      if (rooms.length) socket.to(rooms).emit(event, { conversationId, userId, ...(typing === undefined ? {} : { typing }) });
    };

    socket.on('typing', async (data) => {
      await emitTyping(data?.conversationId, 'user_typing').catch(() => undefined);
    });
    socket.on('typing:start', async (data) => { await emitTyping(data?.conversationId, 'typing:changed', true).catch(() => undefined); });
    socket.on('typing:stop', async (data) => { await emitTyping(data?.conversationId, 'typing:changed', false).catch(() => undefined); });

    socket.on('read_messages', async (data) => {
      const { conversationId } = data;
      try {
        const result = await chatService.markMessagesAsRead(conversationId, userId);
        if (!result.receiptsHidden && result.count > 0) {
          await broadcastMessageEvent(conversationId, 'messages:read', { conversationId, readerId: userId, count: result.count }, 'messages_read');
        } else {
          await emitChatUnreadCounts(conversationId, [userId]);
        }
        // Sync the recipient-side Notification badge with chat read state.
        await notificationService.markConversationNotificationsRead(userId, conversationId);
      } catch (error) {
        console.error('Error marking messages read via socket:', error);
      }
    });

    socket.on('call_user', (data) => {
      const { userToCall, signalData, from, name } = data;
      if (presenceRegistry.hasTarget(userToCall)) io.to(`user_${userToCall}`).emit('incoming_call', { signal: signalData, from, name });
    });

    socket.on('answer_call', (data) => {
      if (presenceRegistry.hasTarget(data.to)) io.to(`user_${data.to}`).emit('call_accepted', data.signal);
    });

    socket.on('end_call', (data) => {
      if (presenceRegistry.hasTarget(data.to)) io.to(`user_${data.to}`).emit('call_ended');
    });

    // ============================================================================
    // PRIVATE 1-TO-1 VOICE / VIDEO CALLING (WebRTC signaling relay)
    // ============================================================================
    // The server verifies the conversation is a private DIRECT chat and both
    // parties are participants, then relays the WebRTC offer/answer/ICE between
    // the caller and callee rooms. Media never transits the server — this is a
    // pure signaling path over the existing Socket.IO infrastructure. Groups and
    // channels always reject these events.

    // Caller -> server -> callee. Carries the initial SDP offer.
    socket.on('call:user', async (data: any, ack?: (result: { ok: boolean }) => void) => {
      const respond = (ok: boolean) => { if (typeof ack === 'function') ack({ ok }); };
      const { conversationId, callId, type, signalData } = data || {};
      if (typeof conversationId !== 'string' || typeof callId !== 'string') return respond(false);
      const calleeId = await getDirectCallPeer(conversationId, userId);
      if (!calleeId) return respond(false);

      const caller = await prisma.user.findUnique({
        where: { id: userId },
        select: { username: true, fullName: true, avatar: true },
      }).catch(() => null);
      const callType = type === 'video' ? 'video' : 'voice';
      if (!validCallDescription(signalData, 'offer', callType === 'video')) return respond(false);

      // Persist the call server-side so an OFFLINE callee can still be reached
      // via push and answer from a cold start (the offer is stored and served
      // back to the callee by GET /api/calls/:callId).
      try {
        await callSessionService.startCall({
          callId,
          conversationId,
          callerId: userId,
          calleeId,
          type: callType,
          offerSdp: typeof signalData === 'string' ? signalData : JSON.stringify(signalData || {}),
        });
      } catch (error) {
        console.error('[chat] failed to persist call session:', error?.message || error);
        // A rejected or unpersisted call must never ring or bypass call privacy.
        return respond(false);
      }

      // Realtime ring for online callees (existing in-app UX) — never blocks an
      // offline callee: the push below reaches them instead.
      io.to(`user_${calleeId}`).emit('incoming_call', {
        callId,
        conversationId,
        type: callType,
        from: userId,
        fromName: caller?.fullName || caller?.username || userId,
        avatar: caller?.avatar || null,
        signal: signalData,
      });

      // The caller releases buffered ICE only after the persisted offer is relayed.
      respond(true);

      // OS-level push: rings the callee's devices EVEN when the app is closed,
      // backgrounded, locked, or recently terminated.
      try {
        const deliveries = await pushNotificationService.notifyIncomingCall(calleeId, {
          callId,
          conversationId,
          callerId: userId,
          type: callType,
          callerName: caller?.fullName || caller?.username,
        });
        console.log(JSON.stringify({ event: 'incoming_call_push_result', callId, callerId: userId, calleeId,
          sent: deliveries.filter(delivery => delivery.status === 'SENT').length,
          failed: deliveries.filter(delivery => delivery.status === 'FAILED').length,
          skipped: deliveries.filter(delivery => delivery.status === 'SKIPPED').length,
          invalid: deliveries.filter(delivery => delivery.status === 'INVALID_TOKEN').length,
          targets: deliveries.length,
        }));
      } catch (error) {
        console.log(JSON.stringify({ event: 'incoming_call_push_failed', callId, callerId: userId, calleeId, error: (error as Error)?.message }));
      }
    });

    // Relay only ICE candidates; SDP must pass the authorized offer/answer paths.
    socket.on('call:signal', async (data: any) => {
      const { conversationId, callId, to, data: signal } = data || {};
      if (!to || !conversationId || !callId) return;
      const peer = await getDirectCallPeer(conversationId, userId);
      if (!peer || peer !== to) return;
      if (!signal || typeof signal.candidate !== 'string' || !signal.candidate || signal.candidate.length > 20000 || signal.type || signal.sdp) return;
      const candidate = {
        candidate: signal.candidate,
        sdpMid: typeof signal.sdpMid === 'string' ? signal.sdpMid : null,
        sdpMLineIndex: Number.isInteger(signal.sdpMLineIndex) ? signal.sdpMLineIndex : null,
        usernameFragment: typeof signal.usernameFragment === 'string' ? signal.usernameFragment : null,
      };
      // Buffer the caller's ICE candidates while the call is still ringing so an
      // offline callee can fetch them when answering from a cold-start push.
      if (signal && typeof signal === 'object' && (signal as any).candidate) {
        try {
          await callSessionService.bufferCallerCandidate(callId, to, JSON.stringify(candidate));
        } catch (error) {
          // Best-effort — realtime relay below still works.
        }
      }
      io.to(`user_${to}`).emit('call_signal', { callId, conversationId, data: candidate, from: userId });
    });

    // Callee accepted: relay the SDP answer back to the caller.
    socket.on('call:accept', async (data: any) => {
      const { conversationId, callId, to, signal } = data || {};
      if (!to || !conversationId || !callId) return;
      const peer = await getDirectCallPeer(conversationId, userId);
      if (!peer || peer !== to) return;
      // Authoritative transition: only a still-RINGING call can be answered, so
      // a push answer + an in-app answer racing each other never double-answer.
      const session = await callSessionService.getSession(callId).catch(() => null);
      if (!session || session.calleeId !== userId || session.callerId !== to || session.conversationId !== conversationId || session.expiresAt <= new Date()) return;
      if (!validCallDescription(signal, 'answer', session.type === 'VIDEO')) return;
      const result = await callSessionService.transition(callId, ['RINGING'], 'ANSWERED', { answeredBy: userId }).catch(() => null);
      if (result?.changed) {
        io.to(`user_${to}`).emit('call_accepted', { callId, conversationId, signal, by: userId });
        // Stop the ring on the callee's OTHER connected devices.
        io.to(`user_${userId}`).emit('call_ringing_stopped', { callId, conversationId, reason: 'answered' });
        void pushNotificationService.notifyCallResolution(userId, callId, 'call_answered').catch(() => undefined);
      }
    });

    // Callee declined.
    socket.on('call:decline', async (data: any) => {
      const { conversationId, callId, to } = data || {};
      if (!to || !conversationId || !callId) return;
      const peer = await getDirectCallPeer(conversationId, userId);
      if (!peer || peer !== to) return;
      const session = await callSessionService.getSession(callId).catch(() => null);
      if (!session || session.calleeId !== userId || session.callerId !== to || session.conversationId !== conversationId) return;
      const result = await callSessionService.transition(callId, ['RINGING'], 'DECLINED').catch(() => null);
      if (result?.changed) {
        io.to(`user_${to}`).emit('call_declined', { callId, conversationId, by: userId });
        io.to(`user_${userId}`).emit('call_ringing_stopped', { callId, conversationId, reason: 'declined' });
        void pushNotificationService.notifyCallResolution(userId, callId, 'call_declined').catch(() => undefined);
      }
    });

    // Caller cancelled before the callee answered.
    socket.on('call:cancel', async (data: any) => {
      const { conversationId, callId, to } = data || {};
      if (!to || !conversationId || !callId) return;
      const peer = await getDirectCallPeer(conversationId, userId);
      if (!peer || peer !== to) return;
      const session = await callSessionService.getSession(callId).catch(() => null);
      if (!session || session.conversationId !== conversationId || session.callerId !== userId || session.calleeId !== to) return;
      const result = await callSessionService.transition(callId, ['RINGING'], 'CANCELLED').catch(() => null);
      if (result?.changed) {
        io.to(`user_${to}`).emit('call_cancelled', { callId, conversationId, by: userId });
        // Notify the callee: the ringing notification must disappear everywhere.
        io.to(`user_${to}`).emit('call_ringing_stopped', { callId, conversationId, reason: 'cancelled' });
        void pushNotificationService.notifyCallResolution(to, callId, 'call_cancelled').catch(() => undefined);
      }
    });

    // Either side ended an established call.
    socket.on('call:end', async (data: any) => {
      const { conversationId, callId, to } = data || {};
      if (!to || !conversationId || !callId) return;
      const peer = await getDirectCallPeer(conversationId, userId);
      if (!peer || peer !== to) return;
      const session = await callSessionService.getSession(callId).catch(() => null);
      if (!session || session.conversationId !== conversationId ||
          !((session.callerId === userId && session.calleeId === to) || (session.calleeId === userId && session.callerId === to))) return;
      const result = await callSessionService.transition(callId, ['RINGING', 'ANSWERED'], 'ENDED', { endedBy: userId }).catch(() => null);
      if (result?.changed) {
        io.to(`user_${to}`).emit('call_ended', { callId, conversationId, by: userId });
        void pushNotificationService.notifyCallResolution(to, callId, 'call_ended').catch(() => undefined);
      }
    });

    // Explicit consent is authoritative across socket workers/devices.
    // The database atomically grants only one unexpired request in an answered
    // voice call, never an upgrade via the legacy one-way media-update event.
    socket.on('call:video-upgrade-request', async (data: any, ack?: (result: { ok: boolean }) => void) => {
      const respond = (ok: boolean) => { if (typeof ack === 'function') ack({ ok }); };
      const { conversationId, callId, to } = data || {};
      if (typeof conversationId !== 'string' || typeof callId !== 'string' || typeof to !== 'string') return respond(false);
      try {
        const peer = await getDirectCallPeer(conversationId, userId);
        if (!peer || peer !== to) return respond(false);
        const request = await requestVideoUpgrade({ conversationId, callId, userId, peerId: to });
        if (!request) return respond(false);
        io.to([`user_${userId}`, `user_${to}`]).emit('call_video_upgrade_requested', { callId, conversationId, ...request });
        respond(true);
      } catch { respond(false); }
    });

    socket.on('call:video-upgrade-resolve', async (data: any, ack?: (result: { ok: boolean }) => void) => {
      const respond = (ok: boolean) => { if (typeof ack === 'function') ack({ ok }); };
      const { conversationId, callId, to, requestId, decision } = data || {};
      if (typeof conversationId !== 'string' || typeof callId !== 'string' || typeof to !== 'string' ||
          typeof requestId !== 'string' || !['accept', 'decline', 'cancel'].includes(decision)) return respond(false);
      try {
        const peer = await getDirectCallPeer(conversationId, userId);
        if (!peer || peer !== to) return respond(false);
        const changed = await resolveVideoUpgrade({ conversationId, callId, userId, peerId: to }, requestId, decision);
        if (!changed) return respond(false);
        io.to([`user_${userId}`, `user_${to}`]).emit('call_video_upgrade_resolved', { callId, conversationId, requestId, decision, by: userId });
        respond(true);
      } catch { respond(false); }
    });

    // Old clients cannot grant themselves video by sending media-update.
    // Camera on/off is local to each participant after consent.
    socket.on('call:media-update', () => { /* Legacy notice intentionally ignored. */ });

    socket.on('call:renegotiate', async (data: any) => {
      const { conversationId, callId, to, data: signal } = data || {};
      if (typeof conversationId !== 'string' || typeof callId !== 'string' || typeof to !== 'string') return;
      if (!validCallDescription(signal, 'offer', true) && !validCallDescription(signal, 'answer', true)) return;
      try {
        const peer = await getDirectCallPeer(conversationId, userId);
        if (!peer || peer !== to || !await canRelayVideo({ conversationId, callId, userId, peerId: to })) return;
        io.to(`user_${to}`).emit('call_renegotiate', { callId, conversationId, data: signal, from: userId });
      } catch { /* Privacy fails closed. Existing voice media is unaffected. */ }
    });

  });
};
