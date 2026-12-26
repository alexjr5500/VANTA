'use client';


import { blockSuspendedAction } from '@/lib/suspensionActions';
/**
 * VANTA Live Viewer
 * -----------------
 * Opens an active live stream as a full-screen mobile experience.
 *
 * The real host video (LiveKit) fills the entire viewport; a polished editorial
 * header floats over the top (leave control, host avatar + handle + LIVE/time,
 * viewer count), the bottom-left clusters pinned message + live
 * chat + quick reactions, and a bottom-right vertical action rail keeps
 * Like / Chat / Gift / Share / More one thumb-tap away. Comments, gifts,
 * reactions and viewer-join notices stream in as live overlays through the
 * existing live Socket.IO channels — nothing here is mocked.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import chrome from '@/components/live/liveRoomChrome.module.css';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDown,
  Check,
  Ellipsis,
  Eye,
  Flag,
  Gift,
  Heart,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  Pin,
  RefreshCw,
  Send,
  Share2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { ConnectionState } from 'livekit-client';
import { useAuth } from '@/context/AuthContext';
import { apiGet, apiPost } from '@/lib/apiClient';
import { useLiveKit, getLiveKitToken } from '@/lib/hooks/useLiveKit';
import { LIVE_FULL_FRAME_FIT } from '@/lib/liveVideoQuality';
import { subscribeLiveAppLifecycle } from '@/lib/liveAppLifecycle';
import { useLiveCamera, type LiveCameraError } from '@/lib/hooks/useLiveCamera';
import { lockVantaPortrait, unlockVantaPortrait } from '@/lib/orientationLock';
import { createSocket, type Socket } from '@/lib/socketClient';
import { cn, formatNumber } from '@/lib/utils';
import { useToast } from '@/components/ui/Toast';
import Avatar from '@/components/ui/Avatar';
import VerificationBadge from '@/components/ui/VerificationBadge';
import type { VerificationType } from '@/types/verification';
import GiftPicker from '@/components/social/GiftPicker';
import GiftPickerBoundary from '@/components/social/GiftPickerBoundary';
import { normalizeGiftCatalog, type GiftCatalogItem } from '@/lib/giftCatalog';
import GiftAnimationOverlay from '@/components/gifts/GiftAnimationOverlay';
import { useLiveGiftAnimationQueue } from '@/components/gifts/useGiftAnimationQueue';
import { clearAcknowledgedDraft, applyLiveViewerChange, liveGiftTransactionId } from '@/lib/liveEngagement';
import { useLiveTransientItems } from '@/lib/hooks/useLiveTransientItems';
import LiveParticipantGrid, { type StageParticipant } from '@/components/live/LiveParticipantGrid';
import { reconcileLiveMedia } from '@/lib/liveMediaIdentity';
import { reconcileLiveChat, type ChatLineLike } from '@/lib/liveChatDedupe';
import { renderTextWithLinks } from '@/lib/linkify';
import { MentionSuggestions, useMentionSuggestions } from '@/components/social/MentionSuggestions';
import { MentionTextarea } from '@/components/social/MentionTextarea';

type ViewerPhase = 'LOADING' | 'LIVE' | 'ENDED' | 'ERROR';
type SheetId = 'none' | 'chat' | 'viewers' | 'more' | 'gift';

interface Host {
  id: string;
  username: string;
  fullName?: string | null;
  avatar?: string | null;
  verified?: boolean;
  verificationType?: VerificationType | null;
}

interface StreamDetail {
  id: string;
  title: string;
  description?: string | null;
  thumbnailUrl?: string | null;
  viewerCount: number;
  liveKitRoom?: string | null;
  status: string;
  active: boolean;
  categoryName?: string | null;
  allowGifts?: boolean;
  allowGuests?: boolean;
  startedAt?: string | null;
  host: Host;
  _count?: { viewers?: number; giftEvents?: number };
}

interface ChatMessage {
  id: string;
  message: string;
  createdAt?: string;
  kind?: 'comment' | 'system';
  meta?: { icon?: string; type?: string };
  user?: { id: string; username: string; avatar?: string | null; verified?: boolean; verificationType?: VerificationType | null } | null;
}

function viewerEventLine(d: any): string | null {
  const u = d?.user;
  const name = u?.username ? `@${u.username}` : 'Someone';
  switch (d?.type) {
    case 'joined': return `${name} joined the live`;
    case 'left': return `${name} left the live`;
    case 'liked': return '';
    case 'shared': return `${name} shared the live`;
    case 'followed': return `${name} started following`;
    case 'gift': return `${name} sent ${d.giftName || 'a gift'}${d.quantity && d.quantity > 1 ? ` × ${d.quantity}` : ''}`;
    default: return '';
  }
}

function toChatMessage(raw: any): ChatMessage {
  const user = raw?.user
    ? { id: raw.user.id || String(raw.user._id), username: raw.user.username || 'user', avatar: raw.user.profile?.avatarUrl || raw.user.avatarUrl || raw.user.avatar, verified: !!raw.user.verified }
    : { id: raw?.userId || 'user', username: raw?.username || 'user', avatar: raw?.avatar, verified: false };
  return {
    id: raw?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    message: raw?.message || raw?.text || '',
    createdAt: raw?.createdAt,
    kind: 'comment',
    user,
  };
}

// Shared reconcile options for the viewer chat. Dedup anchors on the stable
// server message id first; when a message has no id we fall back to an
// author+text fingerprint so a duplicated server-un-ids delivery can never
// render twice. (Comments normally always carry a server id, this is a safety
// net for malformed/legacy payloads.)
const CHAT_RECONCILE: { idOf: (l: ChatLineLike) => unknown; fingerprintOf: (l: ChatLineLike) => string } = {
  idOf: (l) => (l as ChatMessage).id,
  fingerprintOf: (l) => {
    const m = l as ChatMessage;
    return `${m.user?.id ?? ''}\u0000${m.kind ?? ''}\u0000${m.message}`;
  },
};

/** Attaches a MediaStream (remote host video + audio) to a <video>. */
function ViewerVideo({ stream, muted = false }: { stream: MediaStream | null; muted?: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!stream) {
      video.pause();
      if (video.srcObject) video.srcObject = null;
      return;
    }
    if (video.srcObject !== stream) video.srcObject = stream;
    video.muted = muted;
    video.play().catch(() => undefined);
  }, [stream, muted]);
  useEffect(() => {
    // Browsers defer audible autoplay until the first interaction. On any
    // pointer/touch/key, retry the deferred remote audio (mirrors Reels).
    const retry = () => {
      const video = videoRef.current;
      if (video?.paused && stream && !document.hidden) void video.play().catch(() => undefined);
    };
    window.addEventListener('pointerdown', retry);
    window.addEventListener('touchstart', retry);
    window.addEventListener('keydown', retry);
    return () => {
      window.removeEventListener('pointerdown', retry);
      window.removeEventListener('touchstart', retry);
      window.removeEventListener('keydown', retry);
    };
  }, [stream, muted]);
  return (
    <>
      <video
        ref={videoRef}
        playsInline
        autoPlay
        muted={muted}
        className={`absolute inset-0 h-full w-full bg-[#050505] ${LIVE_FULL_FRAME_FIT}`}
        aria-label="Live stream"
      />
    </>
  );
}

export default function LiveViewerPage() {
  const params = useParams<{ streamId: string }>();
  const streamId = params?.streamId ?? '';
  const router = useRouter();
  const toast = useToast();
  const { token, user } = useAuth();

  const { room, connect, disconnect, connectionState, isMicrophoneOn, toggleMicrophone, activeSpeakers } = useLiveKit();
  // Same media lifecycle as Go-Live: when the host accepts the join request the
  // viewer acquires camera/mic through useLiveCamera and hands the verified
  // preview stream to LiveKit's publish pipeline (see joinStage below).
  const cam = useLiveCamera();
  // Referentially-stable handle to the camera teardown so the memoized socket
  // setup can release the camera without depending on the per-render `cam`
  // object (which would recreate `loadStream` and re-fetch the stream).
  const camStopRef = useRef(cam.stopAll);

  const [phase, setPhase] = useState<ViewerPhase>('LOADING');
  const [stream, setStream] = useState<StreamDetail | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [remoteVideo, setRemoteVideo] = useState<MediaStream | null>(null);
  const [viewers, setViewers] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [comment, setComment] = useState('');
  const [chatEditing, setChatEditing] = useState(false);
  const liveChatRef = useRef<HTMLTextAreaElement>(null);
  const liveMentions = useMentionSuggestions({ value: comment, onChange: setComment, token, inputRef: liveChatRef });
  const [sendingComment, setSendingComment] = useState(false);
  const sendingCommentRef = useRef(false);
  const [sheet, setSheet] = useState<SheetId>('none');
  const [chatPaused, setChatPaused] = useState(false);
  useEffect(() => { if (sheet !== 'none' || phase !== 'LIVE') setChatEditing(false); }, [sheet, phase]);

  const [giftGifts, setGiftGifts] = useState<GiftCatalogItem[]>([]);
  const [giftBalance, setGiftBalance] = useState(0);
  const [giftLoading, setGiftLoading] = useState(false);
  const giftRequest = useRef<AbortController | null>(null);
  const [giftLoadError, setGiftLoadError] = useState<string | null>(null);

  const { giftAnimations, enqueueGiftAnimation } = useLiveGiftAnimationQueue();
  const giftSocketRef = useRef<Socket | null>(null);

  // Guest stage (kept functional — opened via the More sheet).
  const [guestStatus, setGuestStatus] = useState<'idle' | 'pending' | 'live' | 'denied'>('idle');
  const [guestInvitation, setGuestInvitation] = useState<{ id: string; streamId: string; expiresAt: number; host?: { username?: string } } | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [guestRoster, setGuestRoster] = useState<{ id: string; username: string; avatar?: string | null }[]>([]);
  const [guestCapacity, setGuestCapacity] = useState({ count: 0, limit: 4 });

  // Reactions + viewer roster + join notices + pin + report.
  // dx/rot are decorative per-burst motion characteristics (never fake state).
  const [reactions, addReaction] = useLiveTransientItems<{ id: string; emoji: string; dx: number; rot: number }>(streamId, 12, 2600);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [viewersList, setViewersList] = useState<{ id: string; username: string; avatar?: string | null }[]>([]);
  const [joinNotices, addJoinNotice] = useLiveTransientItems<{ id: string; username: string; joined: boolean }>(streamId, 1, 2600);
  const joinNotice = joinNotices[0] ?? null;
  const [pinnedMessage, setPinnedMessage] = useState<{ id: string; username: string | null; message: string } | null>(null);
  const [actionFor, setActionFor] = useState<ChatMessage | null>(null);
  useEffect(() => {
    if (sheet !== 'none' || guestInvitation || actionFor) {
      if (document.activeElement instanceof HTMLTextAreaElement || document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      setChatEditing(false);
      setEmojiOpen(false);
    }
  }, [sheet, guestInvitation, actionFor]);
  const [reportBusy, setReportBusy] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const cleanupRef = useRef<() => void>(() => undefined);
  const streamIdRef = useRef(streamId);
  // Guards against a duplicate `guest_accepted` event racing into a second
  // connect/publish while the first stage-join is still in flight.
  const joiningStageRef = useRef(false);
  const stageGenerationRef = useRef(0);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatStickRef = useRef(true);
  const [chatStuck, setChatStuck] = useState(true);
  const phaseRef = useRef<ViewerPhase>('LOADING');
  const guestStatusRef = useRef(guestStatus);
  const loadStreamRef = useRef<() => Promise<void>>(async () => undefined);
  const loadGenerationRef = useRef(0);
  const backgroundRef = useRef(false);
  const resumeViewerRef = useRef(false);

  const EMOJI_PALETTE = ['❤️', '💜', '🔥', '💙', '😂', '😍', '🎉', '👍', '🙌', '👏', '😭', '🥳', '✨', '💎', '🚀'];

  useEffect(() => { streamIdRef.current = streamId; }, [streamId]);
  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { guestStatusRef.current = guestStatus; }, [guestStatus]);

  // The live elapsed-time clock. It MUST stay up here with the other hooks:
  // React requires every render of a component to call exactly the same hooks
  // in the same order, and this page has four early returns below (sign-in,
  // LOADING, ERROR, ENDED). If this useState/useEffect sat under those returns,
  // the LIVE render would invoke more hooks than the previous render and React
  // would abort the page with "Rendered more hooks than during the previous
  // render" — surfacing as the generic "Unable to load this content" screen.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const startedAt = stream?.startedAt ? new Date(stream.startedAt).getTime() : 0;
    if (phase !== 'LIVE' || !startedAt) return;
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [phase, stream?.startedAt]);

  // Chat keep-at-bottom: the mere presence of a new message must never yank a
  // viewer who scrolled up to read. We follow only while the scroller is within
  // ~90px of the bottom and offer a jump-down pill otherwise. All of these live
  // above the early returns (same rules as the elapsed clock) so the LIVE block
  // below can attach them to the chat sheet freely.
  const handleChatScroll = useCallback(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    chatStickRef.current = atBottom;
    setChatStuck(atBottom);
  }, []);

  const jumpToChatBottom = useCallback(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    chatStickRef.current = true;
    setChatStuck(true);
    el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    if (sheet !== 'chat') return;
    if (!chatStickRef.current) return;
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sheet]);

  useEffect(() => {
    if (sheet !== 'chat') { chatStickRef.current = true; setChatStuck(true); return; }
    const el = chatScrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => { if (chatStickRef.current) el.scrollTop = el.scrollHeight; });
    observer.observe(el);
    return () => observer.disconnect();
  }, [sheet]);

  const burstReaction = useCallback((emoji: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const dx = Math.round((Math.random() - 0.5) * 44);
    const rot = Math.round((Math.random() - 0.5) * 24);
    addReaction({ id, emoji, dx, rot });
  }, [addReaction]);

  const sendReaction = useCallback((emoji: string) => {
    if (blockSuspendedAction()) return;
    if (!socketRef.current?.connected) return;
    burstReaction(emoji);
    socketRef.current.emit('reaction', { streamId: streamIdRef.current, emoji });
  }, [burstReaction]);

  // TikTok-style double-tap like: a second tap within 300ms on the stage sends
  // the existing heart reaction (optimistic local burst + socket emit) and
  // spawns a heart at the tap point.
  const lastStageTapRef = useRef(0);
  const [tapHearts, addTapHeart] = useLiveTransientItems<{ id: string; x: number; y: number; rot: number }>(streamId, 8, 900);
  const handleStageTap = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const now = Date.now();
    if (now - lastStageTapRef.current > 300) {
      lastStageTapRef.current = now;
      return;
    }
    lastStageTapRef.current = 0;
    const rect = e.currentTarget.getBoundingClientRect();
    const id = `${now}-${Math.random().toString(36).slice(2, 7)}`;
    const rot = Math.round((Math.random() - 0.5) * 36);
    addTapHeart({ id, x: e.clientX - rect.left, y: e.clientY - rect.top, rot });
    sendReaction('❤️');
  }, [addTapHeart, sendReaction]);

  const noticeJoin = useCallback((username: string, joined: boolean) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    addJoinNotice({ id, username, joined });
  }, [addJoinNotice]);

  const appendMessage = useCallback((raw: any) => {
    const line = toChatMessage(raw);
    // Reconcile by stable server id: the same message can arrive via history +
    // live push and (for a host) via the dedicated user_ room, so it must be
    // shown exactly once. Non-matching older lines are returned as overflow so
    // full chat can still surface them — never destructively deleted.
    setMessages((prev) => reconcileLiveChat(prev, [line], { maxVisible: 80, ...CHAT_RECONCILE }).visible as ChatMessage[]);
  }, []);

  const handleStreamEnded = useCallback(() => {
    ++stageGenerationRef.current;
    phaseRef.current = 'ENDED';
    guestStatusRef.current = 'idle';
    setGuestStatus('idle');
    camStopRef.current();
    ++loadGenerationRef.current;
    cleanupRef.current?.();
    cleanupRef.current = () => undefined;
    socketRef.current = null;
    giftSocketRef.current = null;
    void disconnect();
    setRemoteVideo(null);
    setPhase('ENDED');
  }, [disconnect]);

  // ---- Guest stage (request → accept → publish as guest) ----
  const requestToJoin = useCallback(() => {
    if (blockSuspendedAction()) return;
    socketRef.current?.emit('request_join', { streamId: streamIdRef.current });
  }, []);

  const cancelJoin = useCallback(() => {
    socketRef.current?.emit('cancel_request', { streamId: streamIdRef.current });
    setGuestStatus('idle');
  }, []);

  // ENSURE the camera/microphone tracks are LIVE before the room is joined.
  // Viewers watch WITHOUT a camera, so media is only acquired once the host has
  // accepted — `getUserMedia` resolves when the device+permission round-trip
  // completes, so a slightly delayed camera simply waits here instead of
  // failing the publish pre-check with a false "Camera track is not live".
  // Uses the same useLiveCamera lifecycle as Go-Live (no duplicate stream is
  // created when the viewer already holds a live one).
  //
  // The microphone is requested once per stage-join. If the user denies the
  // mic permission (or no mic exists), the guest still joins CAMERA-ONLY: the
  // "Allow microphone" control in the More sheet can request and publish the
  // mic inside a later user gesture.
  const ensureGuestMedia = useCallback(async (): Promise<{ media: MediaStream; micLive: boolean; micDeviceId?: string }> => {
    const hasLiveVideo = cam.getStream()?.getVideoTracks().some((t) => t.readyState === 'live');
    if (!hasLiveVideo) await cam.startPreview(false);
    const hasLiveAudio = cam.getStream()?.getAudioTracks().some((t) => t.readyState === 'live');
    if (!hasLiveAudio) {
      try {
        await cam.addMicrophone();
      } catch {
        /* mic permission denied / no device — camera-only stage join below */
      }
    }

    const media = cam.getStream();
    const videoTrack = media?.getVideoTracks()[0];
    const audioTrack = media?.getAudioTracks()[0];
    if (!media || !videoTrack || videoTrack.readyState !== 'live') {
      const e: LiveCameraError = { code: 'CAMERA_INITIALIZATION_FAILED', message: 'VANTA could not start a live camera track. Check that no other app is using the camera and try again.' };
      throw e;
    }
    const micLive = !!audioTrack && audioTrack.readyState === 'live';
    const micDeviceId = typeof audioTrack?.getSettings === 'function' ? audioTrack.getSettings()?.deviceId : undefined;
    return { media, micLive, micDeviceId };
  }, [cam]);

  const releaseGuestSlot = useCallback(async (rid: string) => {
    const socket = socketRef.current;
    if (!socket?.connected) return;
    try { await socket.timeout(5000).emitWithAck('guest_leave', { streamId: rid }); } catch { /* restore playback even if acknowledgement is lost */ }
  }, []);

  const joinStage = useCallback(async (token: string, roomName: string, signalingUrl?: string) => {
    // Duplicate acceptance (double-tap or a re-sent event) must never trigger a
    // second connect/publish — one participant, one media stream, one room.
    if (backgroundRef.current || joiningStageRef.current || guestStatusRef.current === 'live' || phaseRef.current !== 'LIVE') return;
    joiningStageRef.current = true;
    const rid = streamIdRef.current;
    const generation = ++stageGenerationRef.current;
    const current = () => generation === stageGenerationRef.current && rid === streamIdRef.current && phaseRef.current === 'LIVE';
    setGuestStatus('pending');
    try {
      // 1. Media lifecycle: camera must exist and be LIVE. The mic joins when
      //    its permission was granted; a denied/absent mic degrades gracefully
      //    to a camera-only stage join instead of blocking the guest.
      const { media, micLive, micDeviceId } = await ensureGuestMedia();
      const previewDeviceId = media.getVideoTracks()[0]?.getSettings?.().deviceId;
      if (!current()) { cam.stopAll(); return; }
      await disconnect();
      if (!current()) { cam.stopAll(); return; }

      // 2. Connect/join the stage AND publish: the verified preview stream is
      //    handed to the existing LiveKit pipeline, which stops the preview and
      //    re-acquires the SAME camera/mic, then confirms the published tracks
      //    are live — exactly like the Go-Live flow. The granted mic's deviceId
      //    is carried through so the published mic is the SAME device the user
      //    approved (not the OS default).
      await connect(token, roomName, {
        camera: true,
        microphone: micLive,
        cameraDeviceId: previewDeviceId || undefined,
        microphoneDeviceId: micDeviceId || undefined,
        mediaStream: media,
      }, signalingUrl);

      // 3. Confirmed live → update the joined-stage UI. The preview stream is
      //    already consumed by the publish path; the self-tile now shows the
      //    LiveKit-published track (see stageTiles).
      if (!current()) { cam.stopAll(); return; }
      const socket = socketRef.current;
      if (!socket?.connected) throw new Error('Guest signaling disconnected');
      const ready = await socket.timeout(5000).emitWithAck('guest_ready', { streamId: rid });
      if (!ready?.ok) throw new Error(ready?.error || 'Guest media is not ready');
      if (!current()) { cam.stopAll(); return; }
      cam.stopAll();
      guestStatusRef.current = 'live';
      setGuestStatus('live');
      toast.success('You are on stage!');
      if (!micLive) toast.info('Camera only', 'Enable your microphone in More if you want to talk.');
    } catch (err: any) {
      if (!current()) return;
      console.error('Failed to join the stage:', err);
      guestStatusRef.current = 'idle';
      setGuestStatus('idle');
      // Tear down a half-connected room / acquired media so no broken
      // participant or lingering camera stays behind after a genuine failure.
      try { await disconnect(); } catch { /* noop */ }
      cam.stopAll();
      await releaseGuestSlot(rid);
      if (current()) void loadStreamRef.current();
      toast.error('Could not join the stage', err?.message || 'Please try again.');
    } finally {
      joiningStageRef.current = false;
    }
  }, [cam, connect, disconnect, ensureGuestMedia, releaseGuestSlot, toast]);

  const leaveStage = useCallback(async () => {
    const rid = streamIdRef.current;
    const generation = ++stageGenerationRef.current;
    guestStatusRef.current = 'idle';
    setGuestStatus('idle');
    await disconnect();
    cam.stopAll();
    await releaseGuestSlot(rid);
    if (generation === stageGenerationRef.current && rid === streamIdRef.current && phaseRef.current === 'LIVE') void loadStreamRef.current();
  }, [cam, disconnect, releaseGuestSlot]);

  const joinStageRef = useRef(joinStage);
  useEffect(() => { joinStageRef.current = joinStage; }, [joinStage]);

  const setupSocket = useCallback((rid: string, t: string) => {
    try {
      const socket = createSocket(t);
      socket.connect();
      socketRef.current = socket;
      socket.on('connect', () => socket.emit('join_stream', rid));
      socket.on('new_comment', (d: any) => {
        if (d?.streamId === rid && d?.message) appendMessage(d.message);
      });
      socket.on('chat_paused', (d: any) => {
        if (d?.streamId === rid) setChatPaused(Boolean(d.paused));
      });
      // Gifts via the REST economy publish `gift_received` here — animate it.
      socket.on('gift_received', (payload: any) => {
        if (!liveGiftTransactionId(payload, rid)) return;
        const tx = payload?.transaction || payload;
        enqueueGiftAnimation({
          ...tx, senderId: tx?.senderId || payload?.senderId, senderName: tx?.senderName || payload?.senderName,
          giftId: tx?.giftId || payload?.giftId, giftName: tx?.giftName || payload?.giftName,
          amount: payload?.amount ?? tx?.amount, quantity: tx?.quantity || payload?.quantity || 1,
          thumbnailUrl: tx?.thumbnailUrl, animationUrl: tx?.animationUrl, animationType: tx?.animationType,
          glowColor: tx?.glowColor, particleColor: tx?.particleColor, animationDuration: tx?.animationDuration,
          isLegendary: tx?.isLegendary, tier: tx?.tier, rarity: tx?.rarity, impactLevel: tx?.impactLevel,
          artworkType: tx?.artworkType, id: tx?.id,
        });
      });
      socket.on('viewer_count', (d: any) => {
        if (d?.streamId === rid && Number.isFinite(Number(d?.viewers))) setViewers(Number(d.viewers));
      });
      socket.on('stream_ended', (d: any) => {
        if (d?.streamId === rid) handleStreamEnded();
      });
      socket.on('stream_state', (d: any) => {
        if (d?.streamId === rid && (d?.state === 'ENDED' || d?.state === 'FAILED')) handleStreamEnded();
      });
      socket.on('reaction', (d: any) => {
        if (d?.streamId === rid && d?.emoji) burstReaction(d.emoji);
      });
      socket.on('live_event', (d: any) => {
        if (d?.streamId !== rid) return;
        const line = viewerEventLine(d);
        if (!line) return;
        const sys: ChatMessage = { id: `ev-${d.at}-${d.type}-${Math.random().toString(36).slice(2, 6)}`, message: line, kind: 'system', meta: { type: d.type }, createdAt: d.at };
        setMessages((prev) => reconcileLiveChat(prev, [sys], { maxVisible: 80, ...CHAT_RECONCILE }).visible as ChatMessage[]);
      });
      socket.on('message_pinned', (d: any) => {
        if (d?.streamId === rid && d?.pinned) setPinnedMessage({ id: d.pinned.id, username: d.pinned.username, message: d.pinned.message });
      });
      socket.on('message_unpinned', (d: any) => {
        if (d?.streamId === rid) setPinnedMessage(null);
      });
      socket.on('message_deleted', (d: any) => {
        if (d?.streamId === rid && d?.messageId) setMessages((prev) => prev.filter((m) => m.id !== d.messageId));
      });
      socket.on('chat_cleared', (d: any) => {
        if (d?.streamId === rid) setMessages([]);
      });
      socket.on('guest_request_sent', () => setGuestStatus('pending'));
      socket.on('guest_error', (d: any) => {
        if (guestStatusRef.current !== 'live' && !joiningStageRef.current) setGuestStatus('idle');
        if (d?.error) toast.error('Request to join', d.error);
      });
      socket.on('guest_rejected', (d: any) => {
        if (d?.streamId === rid) {
          setGuestStatus('idle');
          toast.info('Request declined', 'The host declined your request to join.');
        }
      });
socket.on('guest_state', (d: any) => {
        if (d?.streamId !== rid) return;
        setGuestRoster((Array.isArray(d.guests) ? d.guests : []).map((g: any) => ({ id: g.id, username: g.username, avatar: g.avatar })));
        setGuestCapacity({ count: Number(d.guestCount) || 0, limit: Number(d.guestLimit) || 4 });
      });
      socket.on('guest_invited', (d: any) => {
        if (d?.streamId === rid && typeof d.id === 'string' && d.expiresAt > Date.now() && guestStatusRef.current !== 'live' && !joiningStageRef.current) setGuestInvitation(d);
      });
      socket.on('guest_accepted', (d: any) => {
        if (d?.streamId !== rid || !d?.token || !d?.roomName) return;
        setGuestInvitation(null);
        void joinStageRef.current(d.token, d.roomName, d.signalingUrl);
      });
      socket.on('guest_removed', (d: any) => {
        if (d?.streamId === rid && guestStatusRef.current !== 'idle') {
          ++stageGenerationRef.current;
          guestStatusRef.current = 'idle';
          setGuestStatus('idle');
          toast.info('Removed from stage', 'You are returning to watching.');
          camStopRef.current();
          void loadStreamRef.current();
        }
      });
      socket.on('viewer_joined', (d: any) => {
        if (d?.streamId !== rid) return;
        if (Number.isFinite(Number(d?.viewers))) setViewers(Number(d.viewers));
        setViewersList(prev => applyLiveViewerChange(prev, d, true));
        if (d?.role !== 'guest' && d?.username && d?.userId !== (user as any)?.id) noticeJoin(d.username, true);
      });
      socket.on('viewer_left', (d: any) => {
        if (d?.streamId !== rid) return;
        setViewersList(prev => applyLiveViewerChange(prev, d, false));
        if (Number.isFinite(Number(d?.viewers))) setViewers(Number(d.viewers));
      });
      socket.on('viewers_list', (d: any) => {
        if (d?.streamId === rid && Array.isArray(d?.viewers)) setViewersList(d.viewers);
      });
      socket.on('banned_from_stream', (d: any) => {
        if (d?.streamId === rid) {
          toast.error('You were removed', 'You can no longer chat in this live.');
          handleStreamEnded();
        }
      });
      socket.on('chat_error', (d: any) => {
        if (d?.error) toast.error('Chat', d.error);
      });

      cleanupRef.current = () => {
        try { socket.emit('leave_stream', rid); } catch { /* noop */ }
        socket.disconnect();
      };

      // Dedicated /gifts namespace channel (queue de-dupes by id).
      try {
        const giftSocket = createSocket(t, '/gifts');
        giftSocket.connect();
        giftSocket.on('connect', () => giftSocket.emit('join:stream', rid));
        giftSocket.on('gift:received', (payload: any) => {
          if (liveGiftTransactionId(payload, rid)) {
            enqueueGiftAnimation({ ...payload, senderId: payload.senderId, senderName: payload.senderName, giftId: payload.giftId, giftName: payload.giftName, amount: payload.amount, quantity: payload.comboCount || 1 });
          }
        });
        giftSocketRef.current = giftSocket;
        const prevCleanup = cleanupRef.current;
        cleanupRef.current = () => {
          prevCleanup();
          try { giftSocket.emit('leave:stream', rid); } catch { /* noop */ }
          giftSocket.disconnect();
        };
      } catch { /* gift channel is optional */ }
    } catch (err) {
      console.error('Socket setup failed:', err);
    }
  }, [appendMessage, handleStreamEnded, toast, burstReaction, noticeJoin, user, enqueueGiftAnimation]);
  const setupSocketRef = useRef(setupSocket);
  useEffect(() => { setupSocketRef.current = setupSocket; }, [setupSocket]);
  // Load stream only on a route/auth change or an explicit retry, not chat rerenders.
  const loadStream = useCallback(async () => {
    if (!token || !streamIdRef.current || backgroundRef.current) return;
    const rid = streamIdRef.current;
    const generation = ++loadGenerationRef.current;
    const current = () => generation === loadGenerationRef.current && streamIdRef.current === rid;
    cleanupRef.current?.();
    cleanupRef.current = () => undefined;
    socketRef.current = null;
    giftSocketRef.current = null;
    setRemoteVideo(null);
    setPhase('LOADING');
    setConnectError(null);
    try {
      await disconnect();
      if (!current()) return;
      const data = await apiGet<StreamDetail>(`/api/live/${rid}`, token, { skipCache: true });
      if (!current()) return;
      setStream(data);
      if (!data || !data.active || data.status !== 'LIVE' || !data.liveKitRoom) {
        setPhase('ENDED');
        return;
      }
      setViewers(data.viewerCount ?? data._count?.viewers ?? 0);

      const viewerConnection = await getLiveKitToken(rid, token, 'viewer');
      if (!current()) return;
      await connect(viewerConnection.token, data.liveKitRoom, { camera: false, microphone: false }, viewerConnection.signalingUrl);
      if (!current()) return;

      apiGet<any>(`/api/live/${rid}/chat`, token, { skipCache: true })
        .then((d) => {
          if (!current()) return;
          const messagesRaw =
            (Array.isArray(d?.messages) ? d.messages : undefined) ??
            (Array.isArray(d?.messages?.items) ? d.messages.items : undefined) ??
            [];
          setMessages((prev) => reconcileLiveChat(prev, (messagesRaw as any[]).map(toChatMessage).reverse(), { maxVisible: 80, ...CHAT_RECONCILE }).visible as ChatMessage[]);
        })
        .catch(() => undefined);

      apiGet<any>(`/api/live/${rid}/guests`, token, { skipCache: true })
        .then((d) => {
          if (!current() || !d) return;
          setGuestRoster((Array.isArray(d.guests) ? d.guests : []).map((g: any) => ({ id: g.id, username: g.username, avatar: g.avatar })));
          setGuestCapacity({ count: Number(d.guestCount) || 0, limit: Number(d.guestLimit) || 4 });
        })
        .catch(() => undefined);

      if (user?.status !== 'SUSPENDED') setupSocketRef.current(rid, token);
      setPhase('LIVE');
    } catch (err: any) {
      if (!current()) return;
      console.error('Viewer load failed:', err);
      setConnectError(err?.message || 'Unable to connect to the live stream');
      setPhase('ERROR');
    }
  }, [token, connect, disconnect, user?.status]);

  useEffect(() => { loadStreamRef.current = loadStream; }, [loadStream]);
  useEffect(() => {
    streamIdRef.current = streamId;
    void loadStreamRef.current();
    return () => {
      ++stageGenerationRef.current;
      ++loadGenerationRef.current;
      cleanupRef.current?.();
      cleanupRef.current = () => undefined;
      socketRef.current = null;
      giftSocketRef.current = null;
      void disconnect();
    };
  }, [streamId, token, disconnect, user?.status]);

  useEffect(() => {
    const suspend = () => {
      if (backgroundRef.current) return;
      backgroundRef.current = true;
      resumeViewerRef.current = phaseRef.current === 'LIVE' || phaseRef.current === 'LOADING';
      ++stageGenerationRef.current;
      ++loadGenerationRef.current;
      if (guestStatusRef.current !== 'idle' || joiningStageRef.current) {
        socketRef.current?.emit('guest_leave', { streamId: streamIdRef.current });
      }
      guestStatusRef.current = 'idle';
      setGuestStatus('idle');
      setGuestInvitation(null);
      camStopRef.current();
      cleanupRef.current?.();
      cleanupRef.current = () => undefined;
      socketRef.current = null;
      giftSocketRef.current = null;
      setRemoteVideo(null);
      void disconnect();
      if (resumeViewerRef.current) { phaseRef.current = 'LOADING'; setPhase('LOADING'); }
    };
    const resume = () => {
      backgroundRef.current = false;
      if (resumeViewerRef.current) {
        resumeViewerRef.current = false;
        void loadStreamRef.current(); // Viewer token only; never restore guest capture.
      }
    };
    const unsubscribe = subscribeLiveAppLifecycle(suspend, resume);
    const restorePage = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', restorePage);
    return () => {
      unsubscribe();
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', restorePage);
    };
  }, [disconnect]);

  // Attach the host's remote video AND audio tracks once the room is connected.
  // The combined MediaStream is handed to a <video> element, whose browser
  // pipeline plays both. (Previously only videoTrackPublications were captured,
  // so viewers received video with no audible track — Task 4.)
  useEffect(() => {
    if (!room || phase !== 'LIVE') return;
    const lkRoom = room as any;
    const collect = () => {
      const tracks: MediaStreamTrack[] = [];
      lkRoom.remoteParticipants?.forEach((p: any) => {
        p.videoTrackPublications?.forEach((pub: any) => {
          if (pub?.track?.mediaStreamTrack) tracks.push(pub.track.mediaStreamTrack);
        });
        p.audioTrackPublications?.forEach((pub: any) => {
          if (pub?.track?.mediaStreamTrack) tracks.push(pub.track.mediaStreamTrack);
        });
      });
      setRemoteVideo(current => reconcileLiveMedia(current, tracks));
    };
    const onSub = () => collect();
    lkRoom.on('trackSubscribed', onSub);
    lkRoom.on('trackUnsubscribed', onSub);
    lkRoom.on('participantDisconnected', onSub);
    collect();
    const timer = window.setInterval(collect, 500);
    const stopPolling = window.setTimeout(() => window.clearInterval(timer), 8000);
    return () => {
      window.clearTimeout(stopPolling);
      window.clearInterval(timer);
      lkRoom.off('trackSubscribed', onSub);
      lkRoom.off('trackUnsubscribed', onSub);
      lkRoom.off('participantDisconnected', onSub);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, phase]);

  // Keep the live screen portrait while the stream is open (no-op where the
  // platform does not support the Screen Orientation lock).
  useEffect(() => {
    if (phase === 'LIVE') void lockVantaPortrait();
  }, [phase]);

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      void unlockVantaPortrait();
      cleanupRef.current?.();
      if (socketRef.current) {
        try { socketRef.current.emit('leave_stream', streamIdRef.current); } catch { /* noop */ }
        try { socketRef.current.disconnect(); } catch { /* noop */ }
      }
      if (giftSocketRef.current) {
        try { giftSocketRef.current.emit('leave:stream', streamIdRef.current); } catch { /* noop */ }
        try { giftSocketRef.current.disconnect(); } catch { /* noop */ }
      }
      disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
const sendComment = useCallback(async () => {
    if (blockSuspendedAction()) return;
    const draft = comment;
    const text = draft.trim();
    const rid = streamIdRef.current;
    const socket = socketRef.current;
    if (!text || sendingCommentRef.current || chatPaused || !rid) return;
    if (!socket?.connected) { toast.error('Chat reconnecting', 'Your message is saved. Try again when connected.'); return; }
    sendingCommentRef.current = true;
    setSendingComment(true);
    try {
      const ack = await socket.timeout(8000).emitWithAck('send_comment', { streamId: rid, comment: text });
      if (!ack?.ok) throw new Error(ack?.error || 'Message not confirmed');
      if (streamIdRef.current === rid) setComment(current => clearAcknowledgedDraft(current, draft));
    } catch (error: any) { toast.error('Chat', error?.message || 'Delivery unconfirmed. Check chat before retrying.'); }
    finally { sendingCommentRef.current = false; setSendingComment(false); }
  }, [comment, chatPaused, toast]);

  const openGift = useCallback(async () => {
    if (blockSuspendedAction()) return;
    if (!token || giftRequest.current) return;
    setSheet('gift');
    setGiftLoading(true);
    setGiftLoadError(null);
    const controller = new AbortController();
    giftRequest.current = controller;
    try {
      const [g, w] = await Promise.all([
        apiGet<any[]>('/api/monetization/gifts', token, { cacheTTL: 30_000, signal: controller.signal }),
        apiGet<any>('/api/monetization/wallet', token, { skipCache: true, signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      const bal = Number(w?.coinBalance);
      if (!Number.isSafeInteger(bal) || bal < 0) throw new Error('Wallet balance unavailable.');
      setGiftGifts(normalizeGiftCatalog(g));
      setGiftBalance(bal);
    } catch (err: any) {
      if (!controller.signal.aborted) setGiftLoadError(err?.message || 'Gifts could not be loaded.');
    } finally {
      if (giftRequest.current === controller) {
        giftRequest.current = null;
        setGiftLoading(false);
      }
    }
  }, [token]);

  const closeGift = useCallback(() => {
    giftRequest.current?.abort();
    giftRequest.current = null;
    setGiftLoading(false);
    setSheet('none');
  }, []);

  useEffect(() => () => {
    giftRequest.current?.abort();
    giftRequest.current = null;
  }, [token, streamId]);

  const reportMessage = useCallback(async (msg: ChatMessage) => {
    if (!token || reportBusy) return;
    setReportBusy(true);
    setActionFor(null);
    try {
      const reason = `Reported message from ${msg.user?.username || 'a viewer'}: "${msg.message.slice(0, 80)}"`;
      await apiPost<any>(`/api/live/${streamIdRef.current}/report`, { reason, description: `Live chat message ${msg.id}` }, token);
      toast.success('Reported', 'Thanks — our team will review this message.');
    } catch (err: any) {
      toast.error('Could not report', err?.message || 'Please try again.');
    } finally {
      setReportBusy(false);
    }
  }, [token, reportBusy, toast]);

  const handleLeave = useCallback(() => {
    if (socketRef.current) {
      try { socketRef.current.emit('leave_stream', streamIdRef.current); } catch { /* noop */ }
      try { socketRef.current.disconnect(); } catch { /* noop */ }
    }
    if (giftSocketRef.current) {
      try { giftSocketRef.current.emit('leave:stream', streamIdRef.current); } catch { /* noop */ }
      try { giftSocketRef.current.disconnect(); } catch { /* noop */ }
      giftSocketRef.current = null;
    }
    disconnect();
    router.replace('/live');
  }, [disconnect, router]);

  const shareLive = useCallback(async () => {
    const rid = streamIdRef.current;
    const url = `${window.location.origin}/live/${rid}`;
    const body = `Join ${stream?.host?.username || 'this'} live on VANTA!`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'VANTA Live', text: body, url });
        if (socketRef.current?.connected && streamIdRef.current === rid) socketRef.current.emit('live_share', { streamId: rid });
      } catch { /* user cancelled */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      if (socketRef.current?.connected && streamIdRef.current === rid) socketRef.current.emit('live_share', { streamId: rid });
      toast.success('Link copied', 'Share it with your friends.');
    } catch {
      toast.error('Could not share');
    }
  }, [stream?.host?.username, toast]);

  // Guest stage tiles for the multi-participant grid view. Both camera and
  // microphone tracks are attached to each tile (Task 5), and the memo is
  // invalidated the moment a remote track is subscribed so a participant's
  // tile appears as soon as the real media exists (no stale avatar placeholders).
  const [stageTick, setStageTick] = useState(0);
  useEffect(() => {
    if (!room || phase !== 'LIVE') return;
    const lkRoom = room as any;
    const bump = () => setStageTick((t) => t + 1);
    lkRoom.on('trackSubscribed', bump);
    lkRoom.on('trackUnsubscribed', bump);
    lkRoom.on('participantConnected', bump);
    lkRoom.on('participantDisconnected', bump);
    lkRoom.on('trackMuted', bump);
    lkRoom.on('trackUnmuted', bump);
    lkRoom.on('localTrackPublished', bump);
    lkRoom.on('localTrackUnpublished', bump);
    lkRoom.on('reconnected', bump);
    return () => {
      lkRoom.off('trackSubscribed', bump);
      lkRoom.off('trackUnsubscribed', bump);
      lkRoom.off('participantConnected', bump);
      lkRoom.off('participantDisconnected', bump);
      lkRoom.off('trackMuted', bump);
      lkRoom.off('trackUnmuted', bump);
      lkRoom.off('localTrackPublished', bump);
      lkRoom.off('localTrackUnpublished', bump);
      lkRoom.off('reconnected', bump);
    };
  }, [room, phase]);

  const stageTiles = useMemo(() => {
    const items: StageParticipant[] = [];
    (room as any)?.remoteParticipants?.forEach((p: any) => {
      const vids: MediaStreamTrack[] = [];
      const auds: MediaStreamTrack[] = [];
      (p.videoTrackPublications || new Set())?.forEach((pub: any) => {
        if (!pub?.isMuted && pub?.track?.mediaStreamTrack?.readyState === 'live') vids.push(pub.track.mediaStreamTrack);
      });
      (p.audioTrackPublications || new Set())?.forEach((pub: any) => {
        if (!pub?.isMuted && pub?.track?.mediaStreamTrack?.readyState === 'live') auds.push(pub.track.mediaStreamTrack);
      });
      const isHost = p.identity === stream?.host?.id;
      const isKnownGuest = guestRoster.some((g) => g.id === p.identity);
      // Only host + approved guests (or anyone publishing media) become tiles.
      // Anonymous view-only participants publish nothing and must never render
      // as a second/third grid tile.
      if (!isHost && (!isKnownGuest || (vids.length === 0 && auds.length === 0 && !p.videoTrackPublications?.size && !p.audioTrackPublications?.size))) return;
      const rosterGuest = guestRoster.find((g) => g.id === p.identity);
      items.push({
        id: p.identity,
        username: isHost ? (stream?.host?.username || 'Host') : (rosterGuest?.username || p.identity),
        avatar: isHost ? stream?.host?.avatar : rosterGuest?.avatar,
        verified: isHost ? !!stream?.host?.verified : false,
        isHost,
        stream: vids.length || auds.length ? new MediaStream([...vids, ...auds]) : null,
        cameraOn: vids.length > 0,
        micOn: auds.length > 0,
        speaking: activeSpeakers.includes(p.identity),
      });
    });
    if (guestStatus === 'live') {
      // Self-tile mirrors the remote-tile logic and uses the LIVE published
      // track from LiveKit (the preview stream was stopped once the publish
      // pipeline re-acquired the camera). The self tile stays muted so the
      // participant never hears their own mic echo.
      const localPart = (room as any)?.localParticipant;
      const vids: MediaStreamTrack[] = [];
      const auds: MediaStreamTrack[] = [];
      (localPart?.videoTrackPublications || new Set())?.forEach((pub: any) => {
        if (!pub?.isMuted && pub?.track?.mediaStreamTrack?.readyState === 'live') vids.push(pub.track.mediaStreamTrack);
      });
      (localPart?.audioTrackPublications || new Set())?.forEach((pub: any) => {
        if (!pub?.isMuted && pub?.track?.mediaStreamTrack?.readyState === 'live') auds.push(pub.track.mediaStreamTrack);
      });
      items.push({
        id: (user as any)?.id || 'me',
        username: (user as any)?.username || 'You',
        avatar: undefined,
        verified: false,
        stream: vids.length || auds.length ? new MediaStream([...vids, ...auds]) : null,
        cameraOn: vids.length > 0,
        micOn: auds.length > 0,
        speaking: activeSpeakers.includes(String((user as any)?.id)),
        muted: true,
      });
    }
    const hostIndex = items.findIndex((t) => t.isHost);
    if (hostIndex > 0) { const host = items[hostIndex]; items.splice(hostIndex, 1); items.unshift(host); }
    return items.slice(0, 5);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, stream, guestRoster, guestStatus, stageTick, activeSpeakers]);

  const stageActive = guestStatus === 'live' || stageTiles.length > 1;

  useEffect(() => {
    if (!guestInvitation) return;
    const timer = window.setTimeout(() => setGuestInvitation(null), Math.max(0, guestInvitation.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [guestInvitation]);
  useEffect(() => { setGuestInvitation(null); }, [streamId, phase]);
  const answerGuestInvitation = async (accept: boolean) => {
    if (!guestInvitation || inviteBusy || !socketRef.current?.connected) return;
    setInviteBusy(true);
    try {
      const result = await socketRef.current.timeout(5000).emitWithAck('guest_invite_response', { streamId: guestInvitation.streamId, invitationId: guestInvitation.id, accept });
      if (!result?.ok) throw new Error(result?.error || 'Invitation unavailable');
    } catch (error: any) { toast.error('Guest invitation', error?.message || 'Try again.'); }
    finally { setInviteBusy(false); setGuestInvitation(null); }
  };

  if (!token) {
    return (
      <main className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-[#050505] px-6 text-center text-white">
        <AlertTriangle className="text-theme-accent-classic" size={26} />
        <h2 className="mt-3 text-base font-semibold text-white">Sign in to watch live</h2>
        <p className="mt-1 max-w-xs text-sm text-white/50">Create an account or sign in to join this live stream.</p>
        <button type="button" onClick={() => router.push('/login')} className="mt-5 rounded-full bg-[#F5F5F5] px-6 py-3 text-sm font-bold text-black transition hover:bg-white">
          Sign in
        </button>
      </main>
    );
  }

  if (phase === 'LOADING') {
    return (
      <main className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-5 overflow-hidden bg-[#050505] px-6 text-center text-white">
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="live-ambient-orb animate-live-aurora -left-24 top-1/3 h-96 w-96 bg-theme-accent-base/[0.09]" />
          <div className="live-ambient-orb animate-live-aurora right-[-6rem] top-1/4 h-80 w-80 bg-[#FF5CA8]/[0.06]" />
          <div className="live-ambient-orb animate-live-aurora left-1/3 -top-20 h-72 w-72 bg-[#3BA9FF]/[0.07]" />
        </div>
        <div className="relative grid h-16 w-16 place-items-center rounded-full border border-theme-accent-light/25 bg-white/[0.03] shadow-xl">
          <Loader2 size={26} className="animate-spin text-theme-accent-light" />
        </div>
        <div>
          <p className="text-base font-semibold text-white">Connecting to VANTA Live&hellip;</p>
          <p className="mt-1 text-sm text-white/45">Good Vibes &bull; Real People &bull; Big Dreams</p>
        </div>
      </main>
    );
  }

  if (phase === 'ERROR') {
    return (
      <main className="fixed inset-0 z-40 flex flex-col items-center justify-center overflow-hidden bg-[#050505] px-6 text-center text-white">
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="live-ambient-orb -left-24 top-1/3 h-96 w-96 bg-theme-accent-base/[0.08]" />
          <div className="live-ambient-orb right-[-6rem] top-1/4 h-80 w-80 bg-[#FF5CA8]/[0.05]" />
        </div>
        <div className="relative grid h-14 w-14 place-items-center rounded-full bg-rose-500/15">
          <AlertTriangle size={26} className="text-rose-400" />
        </div>
        <h2 className="relative mt-4 text-lg font-semibold text-white">Unable to connect to the live stream</h2>
        <p className="relative mt-1 max-w-xs text-sm text-white/50">{connectError || 'The stream may have ended or connection was lost.'}</p>
        <div className="relative mt-6 flex items-center gap-3">
          <button type="button" onClick={() => void loadStream()} className="inline-flex items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-5 py-3 text-sm font-medium text-white transition hover:bg-white/[0.08]">
            <RefreshCw size={15} /> Retry
          </button>
          <button type="button" onClick={() => router.replace('/live')} className="rounded-full bg-[#F5F5F5] px-6 py-3 text-sm font-bold text-black transition hover:bg-white">
            Back to Live
          </button>
        </div>
      </main>
    );
  }

  if (phase === 'ENDED' || !stream) {
    return (
      <main className="fixed inset-0 z-40 flex flex-col items-center justify-center overflow-hidden bg-[#050505] px-6 text-center text-white">
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="live-ambient-orb animate-live-aurora -left-24 top-1/3 h-96 w-96 bg-theme-accent-base/[0.08]" />
          <div className="live-ambient-orb animate-live-aurora right-[-6rem] top-1/4 h-80 w-80 bg-[#3BA9FF]/[0.06]" />
          <div className="live-ambient-orb animate-live-aurora left-1/3 -top-20 h-72 w-72 bg-theme-accent-base/[0.05]" />
        </div>
        <div className="relative grid h-14 w-14 place-items-center rounded-full bg-emerald-500/15">
          <Check size={26} className="text-emerald-400" />
        </div>
        <h2 className="relative mt-4 text-lg font-semibold text-white">VANTA Live has ended</h2>
        <p className="relative mt-1 max-w-xs text-sm text-white/50">{stream?.title || 'The stream you were watching has ended.'}</p>
        <button type="button" onClick={() => router.replace('/live')} className="relative mt-6 rounded-full bg-gradient-to-r from-theme-accent-light to-theme-accent-base px-7 py-3 text-sm font-bold text-black shadow-[0_8px_28px_rgb(var(--theme-accent-base-rgb)/0.25)] transition hover:brightness-110">
          Return to VANTA
        </button>
      </main>
    );
  }

  const viewerCount = viewers ?? stream?.viewerCount ?? stream?._count?.viewers ?? 0;
  const isOwn = user?.id === stream.host.id;
  const isConnecting = connectionState === ConnectionState.Reconnecting;
  const eSecs = elapsed % 60;
  const eMins = Math.floor(elapsed / 60) % 60;
  const eHrs = Math.floor(elapsed / 3600);
  const streamClock = `${eHrs > 0 ? `${eHrs}:` : ''}${String(eMins).padStart(2, '0')}:${String(eSecs).padStart(2, '0')}`;

  return (
    <MotionConfig reducedMotion="user">
    <main data-dark-surface className="fixed inset-0 z-40 overflow-hidden bg-black text-white">
      {/* The live video is the primary interface — full screen. */}
      <div className="absolute inset-0 z-[2]" onClick={handleStageTap}>
        {stageActive ? (
          <LiveParticipantGrid participants={stageTiles} />
        ) : remoteVideo ? (
          <ViewerVideo stream={remoteVideo} muted={isOwn} />
        ) : (
          <div className="relative flex h-full w-full items-center justify-center bg-[#050505]">
            <span className="pointer-events-none flex flex-col items-center gap-3">
              <span className="grid h-16 w-16 place-items-center rounded-full border border-theme-accent-light/25 bg-black/45 shadow-xl">
                <Loader2 size={24} className="animate-spin text-theme-accent-light" />
              </span>
              <span className="rounded-full border border-white/10 bg-black/45 px-3.5 py-1.5 text-[11px] font-semibold text-white/80 shadow">
                Connecting to {stream.host.username}&apos;s live&hellip;
              </span>
            </span>
          </div>
        )}
      </div>

      {/* Subtle gradient keeps controls readable without covering the stage. */}
      <div className="pointer-events-none absolute inset-0 z-[6] bg-gradient-to-b from-black/55 via-transparent to-black/65" />

      {/* Floating join notice */}
      <AnimatePresence>
        {joinNotice && !isConnecting && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="pointer-events-none absolute left-1/2 top-[calc(var(--vanta-edge-safe-top,env(safe-area-inset-top))+120px)] z-20 max-w-[85%] -translate-x-1/2 truncate rounded-full border border-white/15 bg-black/75 px-3.5 py-1.5 text-[11px] font-semibold text-white/90"
          >
            {joinNotice.joined ? <><span className="text-emerald-300">●</span> {joinNotice.username} joined</> : <><span className="text-white/40">○</span> {joinNotice.username} left</>}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating reactions — burst upward along the right edge, gently drifting */}
      <div className="pointer-events-none absolute inset-0 z-[70]">
        <AnimatePresence>
          {reactions.map((r) => (
            <motion.span
              key={r.id}
              initial={{ opacity: 0, y: 0, scale: 0.5, x: 0, rotate: 0 }}
              animate={{ opacity: [0, 1, 1, 0], y: -190, x: r.dx, scale: [0.5, 1.25, 1.45, 1.05], rotate: r.rot }}
              exit={{ opacity: 0 }}
              transition={{ duration: 2.3, times: [0, 0.15, 0.75, 1], ease: 'easeOut' }}
              className="absolute bottom-[30%] right-10 text-[34px] drop-shadow-[0_4px_18px_rgba(0,0,0,0.55)]"
              aria-hidden
            >
              {r.emoji}
            </motion.span>
          ))}
        </AnimatePresence>
      </div>

      {/* Double-tap hearts at the tap point */}
      <div className="pointer-events-none absolute inset-0 z-[71] overflow-hidden" aria-hidden>
        <AnimatePresence>
          {tapHearts.map((h) => (
            <motion.span
              key={h.id}
              initial={{ opacity: 0, scale: 0.3, rotate: h.rot }}
              animate={{ opacity: [0, 1, 1, 0], scale: [0.3, 1.3, 1.1, 1.5], y: -70, rotate: h.rot }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.85, times: [0, 0.2, 0.7, 1], ease: 'easeOut' }}
              className="absolute -ml-9 -mt-9 text-[72px] leading-none drop-shadow-[0_6px_20px_rgba(0,0,0,0.5)]"
              style={{ left: h.x, top: h.y }}
            >
              ❤️
            </motion.span>
          ))}
        </AnimatePresence>
      </div>

      {guestInvitation && (
        <div className={chrome.dialog}>
        <div className="absolute inset-0 bg-black/60" aria-hidden="true" />
        <div role="dialog" aria-modal="true" aria-label="Guest invitation" className={cn(chrome.dialogPanel, "relative w-full max-w-[360px] rounded-2xl border border-theme-accent-classic/30 bg-black/95 p-4 text-white")}>
          <p className="text-base font-semibold">Join the live stage?</p>
          <p className="mt-2 text-sm text-white/70">@{guestInvitation.host?.username || 'Host'} invited you to share your camera and microphone. You can decline and keep watching.</p>
          <div className="mt-4 flex gap-2">
            <button type="button" disabled={inviteBusy} onClick={() => void answerGuestInvitation(false)} className="flex-1 rounded-xl border border-white/20 py-2 text-sm">Decline</button>
            <button type="button" disabled={inviteBusy} onClick={() => void answerGuestInvitation(true)} className="flex-1 rounded-xl bg-theme-accent-classic py-2 text-sm font-bold text-black">Accept</button>
          </div>
        </div>
        </div>
      )}

      {/* Gift animations from any viewer */}
      <GiftAnimationOverlay events={giftAnimations} live />

      <div className={chrome.chrome} aria-label="Live room controls">
      <header className={chrome.header}>
        <div className="flex min-w-0 items-center gap-2">
          <button type="button" onClick={() => router.push(`/profile/${stream.host.username}`)} aria-label={`View ${stream.host.username}'s profile`} className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-white/10 bg-black/65 p-1.5 text-left focus-visible:outline focus-visible:outline-theme-accent-classic">
            <span className="shrink-0"><Avatar userId={stream.host.id} name={stream.host.fullName || stream.host.username} src={stream.host.avatar} alt={stream.host.username} size="sm" /></span>
            <span className="min-w-0 flex-1 pr-1">
              <span className="flex min-w-0 items-center gap-1"><span className="truncate text-sm font-bold text-white">@{stream.host.username}</span>{stream.host.verified && stream.host.verificationType && <VerificationBadge type={stream.host.verificationType} size="xs" />}</span>
              <span className="flex items-center gap-1.5 text-[10px] font-semibold tabular-nums text-white/70"><span className="rounded bg-theme-accent-classic px-1.5 py-0.5 text-[9px] font-extrabold text-black">LIVE</span>{streamClock || '0:00'}</span>
            </span>
          </button>
          <button type="button" onClick={() => setSheet('viewers')} aria-label={`${formatNumber(viewerCount)} viewers`} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-black/65 px-3 text-xs font-bold tabular-nums text-white focus-visible:outline focus-visible:outline-theme-accent-classic"><Eye size={15} className="text-theme-accent-light" /> {formatNumber(viewerCount)}</button>
          <button type="button" onClick={handleLeave} aria-label="Leave live" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/15 bg-black/65 text-white focus-visible:outline focus-visible:outline-theme-accent-classic"><X size={20} strokeWidth={2.5} /></button>
        </div>
        <div className="mt-2 flex min-w-0 items-start justify-between gap-2">
          <span className="min-w-0 max-w-[70%] truncate rounded-full bg-black/60 px-3 py-1.5 text-xs font-medium text-white/90">{stream.title}</span>
          <button type="button" onClick={() => setSheet('more')} aria-label="More options" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/15 bg-black/65 text-white focus-visible:outline focus-visible:outline-theme-accent-classic"><Ellipsis size={20} /></button>
        </div>
        {isConnecting && <div role="status" aria-live="polite" className="mt-2 flex justify-center"><span className="inline-flex items-center gap-2 rounded-full border border-theme-accent-classic/30 bg-black/80 px-3 py-1.5 text-xs font-semibold text-theme-accent-light"><Loader2 size={13} className="motion-safe:animate-spin" /> Reconnecting…</span></div>}
      </header>

      <div className={chrome.dock}>
      <div className={chrome.activity}>
      <div className={chrome.feedColumn}>
      {/* Pinned message (compact overlay above the live chat) */}
      <AnimatePresence>
        {pinnedMessage && !chatEditing && !emojiOpen && !guestInvitation && sheet === 'none' && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="pointer-events-none shrink-0 min-w-0 rounded-xl border border-theme-accent-classic/25 bg-black/75 px-3 py-1.5 [overflow-wrap:anywhere]"
          >
            <span className="flex items-start gap-1.5 text-[11px] leading-snug">
              <Pin size={11} className="mt-0.5 shrink-0 text-theme-accent-classic" />
              <span className="min-w-0 line-clamp-2"><b className="text-theme-accent-light">{pinnedMessage.username || 'host'}</b> <span className="text-white/90">{renderTextWithLinks(pinnedMessage.message, 'linkify', { mentions: true, hashtags: true })}</span></span>
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating live chat feed — real messages with an enter/stay/fade lifecycle */}
      <LiveChatFeed key={streamId} messages={messages} hostId={stream.host.id} hidden={chatEditing || sheet !== 'none' || emojiOpen || !!guestInvitation} />
      </div>

      {/* Bottom-right: floating glass action cluster */}
      <div className={cn(chrome.rail, (chatEditing || sheet !== "none" || emojiOpen || !!guestInvitation) && "!hidden")}>
        <RailButton onPress={() => sendReaction('❤️')} label="Like">
          <Heart size={20} />
        </RailButton>
        <RailButton onPress={() => setSheet('chat')} label="Chat" badge={messages.filter((m) => m.kind !== 'system').length}>
          <MessageCircle size={20} />
        </RailButton>
        <RailButton onPress={() => void openGift()} label="Gift" active>
          <Gift size={20} />
        </RailButton>
        <RailButton onPress={() => void shareLive()} label="Share">
          <Share2 size={20} />
        </RailButton>
      </div>

      </div>
      {/* Bottom composer — always available, keyboard-aware */}
      {sheet === 'none' && !guestInvitation && <div className={chrome.composer}>
        <AnimatePresence>
          {emojiOpen && (
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.16 }}
              className="live-glass-strong absolute bottom-[calc(100%+8px)] left-1/2 w-full max-w-[304px] -translate-x-1/2 rounded-2xl p-2"
              role="toolbar"
              aria-label="Emoji picker"
            >
              <div className={chrome.emojiGrid}>
                {EMOJI_PALETTE.map((e) => (
                  <button key={e} type="button" disabled={chatPaused} onClick={() => setComment((c) => (c + e).slice(0, 500))} aria-label={`Add ${e} to message`} className="grid h-9 w-9 place-items-center rounded-lg text-lg transition hover:bg-white/10 active:scale-90">
                    {e}
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="relative mx-auto w-full max-w-[720px]">
          <div className="absolute bottom-full left-0 right-0 mb-2 z-[90] pointer-events-auto"><MentionSuggestions mention={liveMentions} className="rounded-2xl" /></div>
        <div className="flex w-full items-center gap-1.5 rounded-full border border-white/15 bg-black/80 p-1.5">
          <button
            type="button"
            onClick={() => { liveChatRef.current?.blur(); setChatEditing(false); setEmojiOpen((v) => !v); }}
            aria-label={emojiOpen ? 'Close emoji picker' : 'Open emoji picker'}
            aria-expanded={emojiOpen}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-xl transition hover:bg-white/10 active:scale-95"
          >
            😊
          </button>
          <MentionTextarea
            ref={liveChatRef}
            rows={1}
            onFocus={() => { setChatEditing(true); setEmojiOpen(false); }}
            onBlur={() => setChatEditing(false)}
            maxLength={500}
            enterKeyHint="send"
            mirrorTextColor="white"
            value={comment}
            onChange={(e) => { setComment(e.target.value); liveMentions.syncCaret(e.currentTarget); }}
            onClick={e => liveMentions.syncCaret(e.currentTarget)}
            onKeyUp={e => liveMentions.syncCaret(e.currentTarget)}
            onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (liveMentions.onKeyDown(e)) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendComment(); } }}
            disabled={chatPaused}
            placeholder={chatPaused ? 'Chat is paused by the host' : `Message ${stream.host.username}'s live…`}
            aria-label="Send a message to the live chat"
            className="min-h-10 max-h-10 w-full resize-none overflow-y-auto bg-transparent py-2 text-base leading-6 text-white outline-none placeholder:text-white/50"
          />
          <button
              type="button"
              onPointerDown={(e) => e.preventDefault()}
              onClick={sendComment}
              disabled={!comment.trim() || chatPaused || sendingComment}
              aria-label="Send comment"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-theme-accent-light to-theme-accent-base text-black shadow-[0_4px_18px_rgb(var(--theme-accent-base-rgb)/0.35)] transition active:scale-95 disabled:opacity-40"
            >
              <Send size={17} />
            </button>
        </div>
        </div>
      </div>}
      </div>
      </div>
      {/* Viewers sheet */}
      <AnimatePresence>
        {sheet === 'viewers' && (
          <div className={chrome.sheet} onClick={() => setSheet('none')}>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/60" />
            <motion.div
              initial={{ y: 40, opacity: 0.6 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog" aria-modal="true" aria-label="Viewers" className={cn(chrome.sheetPanel, "relative mx-auto w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl border-t border-white/10 bg-[#101013] pb-[calc(var(--vanta-visible-safe-bottom,env(safe-area-inset-bottom))+12px)] text-white")}
            >
              <div className="mx-auto mb-1 mt-2 h-1 w-10 rounded-full bg-white/20" />
              <div className="flex items-center justify-between px-4 py-2">
                <h2 className="text-sm font-bold">Viewers <span className="text-white/40">({formatNumber(viewerCount)})</span></h2>
                <button type="button" onClick={() => setSheet('none')} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-full bg-white/[0.06] text-white/60"><X size={15} /></button>
              </div>
              <div className="max-h-[42vh] overflow-y-auto px-2 pb-2">
                {viewersList.length === 0 ? (
                  <p className="py-10 text-center text-sm text-white/40">No viewers yet.</p>
                ) : (
                  viewersList.map((v) => (
                    <div key={`${v.id}-${v.username}`} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-white/[0.04]">
                      <Avatar userId={v.id} src={v.avatar} alt={v.username} size="sm" />
                      <span className="truncate text-sm text-white/90">{v.username}</span>
                      {v.id === stream.host.id && <span className="ml-auto rounded-full bg-theme-accent-classic/15 px-2 py-0.5 text-[10px] font-semibold text-theme-accent-light">Host</span>}
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
{/* Chat sheet */}
      <AnimatePresence>
        {sheet === 'chat' && (
          <div className={chrome.sheet} onClick={() => setSheet('none')}>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/60" />
            <motion.div
              initial={{ y: 60, opacity: 0.6 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog" aria-modal="true" aria-label="Live chat" className={cn(chrome.sheetPanel, "relative mx-auto flex h-[min(70dvh,var(--vanta-vh,100dvh))] min-h-0 w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-white/10 bg-[#0d0d0f] pb-[calc(var(--vanta-visible-safe-bottom,var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom)))+8px)] text-white")}
            >
              <div className="mx-auto mb-1 mt-2 h-1 w-10 rounded-full bg-white/20" />
              <div className="flex items-center justify-between px-4 pb-2">
                <h2 className="text-sm font-bold">Live chat {chatPaused && <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">Paused</span>}</h2>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => setSheet('viewers')} aria-label="Viewers" className="grid h-11 w-11 place-items-center rounded-full bg-white/[0.06] text-white/70"><Users size={15} /></button>
                  <button type="button" onClick={() => setSheet('none')} aria-label="Close chat" className="grid h-11 w-11 place-items-center rounded-full bg-white/[0.06] text-white/70"><X size={15} /></button>
                </div>
              </div>

              <AnimatePresence>
                {pinnedMessage && (
                  <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="mx-3 mb-2 flex items-start gap-2 rounded-xl border border-theme-accent-classic/25 bg-black/55 px-3 py-2">
                    <Pin size={13} className="mt-0.5 shrink-0 text-theme-accent-classic" />
                    <div className="min-w-0 flex-1 text-[11px] leading-snug">
                      <span className="font-semibold text-theme-accent-light">{pinnedMessage.username || 'host'}</span>
                      <span className="text-white/90"> {renderTextWithLinks(pinnedMessage.message, 'linkify', { mentions: true, hashtags: true })}</span>
                    </div>
                    <button type="button" onClick={() => setPinnedMessage(null)} aria-label="Dismiss pinned message" className="shrink-0 text-white/50 hover:text-white"><X size={13} /></button>
                  </motion.div>
                )}
              </AnimatePresence>

              <div ref={chatScrollRef} onScroll={handleChatScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-2 [scrollbar-width:none]">
                {messages.length === 0 ? (
                  <p className="py-8 text-center text-xs text-white/40">No messages yet — say something!</p>
                ) : (
                  messages.map((m) =>
                    m.kind === 'system' ? (
                      <div key={m.id} className="my-1 flex justify-center">
                        <span className="max-w-full truncate rounded-full bg-white/[0.05] px-2.5 py-1 text-[10.5px] text-white/55">{m.message}</span>
                      </div>
                    ) : (
                      <div key={m.id} className="group mb-1.5 flex items-start gap-2 text-[12px] leading-snug">
                        <Avatar userId={m.user?.id} src={m.user?.avatar} alt={m.user?.username || 'u'} size="xs" />
                        <div className="min-w-0 flex-1">
                          <span className="inline-flex items-center gap-1 font-semibold text-theme-accent-classic">
                            {m.user?.username || 'user'}
                            {m.user?.id === stream.host.id && <span className="rounded bg-theme-accent-classic/20 px-1 text-[8px] font-bold uppercase tracking-wide text-theme-accent-light">Streamer</span>}
                            {m.user?.verified && m.user?.verificationType && <VerificationBadge type={m.user.verificationType} size="xs" />}
                          </span>
                          <span className="ml-1 break-words text-white/90">{renderTextWithLinks(m.message, 'linkify', { mentions: true, hashtags: true })}</span>
                        </div>
                        <button type="button" onClick={() => setActionFor(m)} aria-label={`Report message from ${m.user?.username || 'user'}`} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/50 hover:bg-white/10 hover:text-white/90">
                          <Flag size={11} />
                        </button>
                      </div>
                    ),
                  )
                )}
              </div>


              <AnimatePresence>
                {!chatStuck && (
                  <motion.button
                    type="button"
                    onClick={jumpToChatBottom}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="mr-3 mt-1 inline-flex min-h-8 shrink-0 self-end items-center gap-1 rounded-full border border-white/15 bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white"
                  >
                    New messages <ArrowDown size={13} />
                  </motion.button>
                )}
              </AnimatePresence>

              <div className="mt-2 flex shrink-0 items-center gap-2 px-3 pt-1">
                <button type="button" onClick={() => sendReaction('❤️')} aria-label="Send heart" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/12 bg-black/55 text-lg shadow-md transition active:scale-110">❤️</button>
                <input
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.keyCode !== 229 && e.key === 'Enter') { e.preventDefault(); sendComment(); } }}
                  maxLength={500}
                  enterKeyHint="send"
                  disabled={chatPaused}
                  placeholder={chatPaused ? 'Chat is paused' : 'Say something…'}
                  aria-label="Comment"
                  className="min-w-0 flex-1 rounded-full border border-white/12 bg-white/[0.05] px-4 py-2.5 text-base text-white outline-none placeholder:text-white/50 focus:border-theme-accent-classic/50"
                />
                <button type="button" onPointerDown={(e) => e.preventDefault()} onClick={sendComment} disabled={!comment.trim() || chatPaused || sendingComment} aria-label="Send comment" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-theme-accent-classic text-black shadow-md transition active:scale-95 disabled:opacity-40">
                  <Send size={17} />
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
{/* Report message dialog */}
      <AnimatePresence>
        {actionFor && (
          <div className={cn(chrome.dialog, "bg-black/60")} onClick={() => setActionFor(null)}>
            <motion.div
              className="w-full max-w-sm rounded-2xl border border-white/[0.08] bg-[#161618] p-4"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
            >
              <p className="text-sm font-semibold text-white">Report this message?</p>
              <p className="mt-1 line-clamp-2 text-xs text-white/55">“{actionFor.message}”</p>
              <div className="mt-4 flex items-center gap-2">
                <button type="button" onClick={() => setActionFor(null)} className="h-10 flex-1 rounded-lg border border-white/[0.1] bg-white/[0.04] text-sm font-medium text-white transition hover:bg-white/[0.08]">
                  Cancel
                </button>
                <button type="button" onClick={() => void reportMessage(actionFor)} disabled={reportBusy} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-500/90 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50">
                  {reportBusy ? <Loader2 size={14} className="animate-spin" /> : <Flag size={14} />}
                  Report
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* More sheet */}
      <AnimatePresence>
        {sheet === 'more' && (
          <div className={chrome.sheet} onClick={() => setSheet('none')}>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/55" />
            <motion.div
              initial={{ y: 60, opacity: 0.6 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog" aria-modal="true" data-vanta-origin-menu aria-label="More options" className={cn(chrome.sheetPanel, "relative mx-auto w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl border-t border-white/10 bg-[#101013] px-4 pb-[calc(var(--vanta-visible-safe-bottom,env(safe-area-inset-bottom))+12px)] pt-2 text-white shadow-2xl")}
            >
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/20" />
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">More options</h2>
                <button type="button" onClick={() => setSheet('none')} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-full bg-white/[0.06] text-white/70"><X size={15} /></button>
              </div>
              <div className="mt-3 space-y-1.5">
                {!isOwn && guestStatus === 'idle' && (
                  <button type="button" onClick={requestToJoin} disabled={guestCapacity.count >= guestCapacity.limit || stream.allowGuests === false} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-sm text-white/90 transition active:scale-[0.99] disabled:opacity-50">
                    <span className="grid h-9 w-9 place-items-center rounded-full border border-theme-accent-classic/40 bg-theme-accent-classic/10 text-theme-accent-light"><Mic size={16} /></span>
                    <span className="flex-1 text-left">
                      <span className="block text-sm font-semibold">{stream.allowGuests === false ? 'Guests are off' : 'Join the live stage'}</span>
                      <span className="block text-[11px] text-white/50">{stream.allowGuests === false ? 'The host has guests turned off for this live' : guestCapacity.count >= guestCapacity.limit ? 'Guest stage is full' : 'Request to speak on camera with the host'}</span>
                    </span>
                  </button>
                )}
                {!isOwn && guestStatus === 'pending' && (
                  <button type="button" onClick={cancelJoin} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-sm text-white/90">
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-amber-500/15 text-amber-300"><Loader2 size={16} className="animate-spin" /></span>
                    <span className="flex-1 text-left text-sm font-semibold">Request sent — waiting for {stream.host.username}…</span>
                  </button>
                )}
                {!isOwn && guestStatus === 'live' && (
                  <button type="button" onClick={() => void toggleMicrophone()} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-sm text-white/90 transition active:scale-[0.99]">
                    <span className={cn('grid h-9 w-9 place-items-center rounded-full', isMicrophoneOn ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300')}>
                      {isMicrophoneOn ? <MicOff size={16} /> : <Mic size={16} />}
                    </span>
                    <span className="flex-1 text-left text-sm font-semibold">{isMicrophoneOn ? 'Mute microphone' : 'Unmute microphone'}</span>
                  </button>
                )}
                {!isOwn && guestStatus === 'live' && (
                  <button type="button" onClick={leaveStage} className="flex w-full items-center gap-3 rounded-2xl bg-rose-500/10 px-3 py-2.5 text-sm text-rose-300">
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-rose-500/15"><MicOff size={16} /></span>
                    <span className="flex-1 text-left text-sm font-semibold">Leave the stage</span>
                  </button>
                )}
<button type="button" onClick={() => setSheet('chat')} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-sm text-white/90 transition active:scale-[0.99]">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-white/70"><MessageCircle size={16} /></span>
                  <span className="flex-1 text-left text-sm font-semibold">Open full chat</span>
                </button>
                <button type="button" onClick={() => setSheet('viewers')} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-sm text-white/90 transition active:scale-[0.99]">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-white/70"><Users size={16} /></span>
                  <span className="flex-1 text-left text-sm font-semibold">Viewers ({formatNumber(viewerCount)})</span>
                </button>
                <button type="button" onClick={() => void shareLive()} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-sm text-white/90 transition active:scale-[0.99]">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-white/70"><Share2 size={16} /></span>
                  <span className="flex-1 text-left text-sm font-semibold">Share this live</span>
                </button>
                <button type="button" onClick={() => router.push(`/profile/${stream.host.username}`)} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-sm text-white/90 transition active:scale-[0.99]">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-white/70"><UserPlus size={16} /></span>
                  <span className="flex-1 text-left text-sm font-semibold">View {stream.host.username}’s profile</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Gift picker */}
      <AnimatePresence>
        {sheet === 'gift' && (
          <GiftPickerBoundary onClose={closeGift}>
            <GiftPicker
              live
              gifts={giftGifts}
              balance={giftBalance}
              recipient={{ id: stream.host.id, username: stream.host.username, avatar: stream.host.avatar || undefined }}
              token={token}
              streamId={streamId}
              loading={giftLoading}
              loadError={giftLoadError || undefined}
              onRetry={() => void openGift()}
              onClose={closeGift}
              onSent={(sentBalance, sentAmount) => {
                setGiftBalance(sentBalance);
                closeGift();
                toast.success('Gift sent!', `${stream.host.username} loved your gift (+${sentAmount} coins).`);
              }}
            />
          </GiftPickerBoundary>
        )}
      </AnimatePresence>
    </main>
    </MotionConfig>
  );
}

/* -------------------------------------------------------------------------
 * Small presentational helpers
 * ------------------------------------------------------------------------- */
/**
 * LiveChatFeed — floating live-chat overlay.
 *
 * Real messages (already reconciled/deduped by the page) are shown with a
 * lightweight lifecycle: slide+fade in, stay, fade out, removed. Timers are
 * tracked and cleared on unmount; the visible stack is capped to avoid
 * clutter and never covers the video.
 */
function LiveChatFeed({ messages, hostId, hidden }: { messages: ChatMessage[]; hostId: string | undefined; hidden: boolean }) {
  const [visible, setVisible] = useState<{ key: string; m: ChatMessage }[]>([]);
  const seenRef = useRef(new Set<string>());
  const timersRef = useRef(new Map<string, number>());

  useEffect(() => {
    const ids = new Set(messages.map(m => m.id));
    const fresh = messages.filter(m => !seenRef.current.has(m.id)).slice(-4);
    // Mark all current messages as seen, not just the rendered tail.
    seenRef.current = ids;
    for (const [id, timer] of timersRef.current) {
      if (!ids.has(id)) { window.clearTimeout(timer); timersRef.current.delete(id); }
    }
    const retained = [...timersRef.current.keys(), ...fresh.map(m => m.id)].slice(-4);
    const keep = new Set(retained);
    for (const [id, timer] of timersRef.current) {
      if (!keep.has(id)) { window.clearTimeout(timer); timersRef.current.delete(id); }
    }
    setVisible(prev => [...prev.filter(x => ids.has(x.key) && keep.has(x.key)), ...fresh.map(m => ({ key: m.id, m }))].slice(-4));
    for (const m of fresh) {
      const timer = window.setTimeout(() => {
        setVisible(cur => cur.filter(x => x.key !== m.id));
        timersRef.current.delete(m.id);
      }, 9000);
      timersRef.current.set(m.id, timer);
    }
  }, [messages]);

  useEffect(() => () => {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    timersRef.current.clear();
  }, []);

  if (hidden || !visible.length) return null;
  return (
    <div
      className={chrome.feed}
      aria-live="polite"
      aria-label="Live chat feed"
    >
      <AnimatePresence initial={false}>
        {visible.map(({ key, m }) => (
          <motion.div
            key={key}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="max-w-full overflow-hidden rounded-xl border border-white/10 bg-black/65 px-3 py-2"
          >
            {m.kind === 'system' ? (
              <p className="text-[11px] font-medium leading-snug text-white/60">{m.message}</p>
            ) : (
              <p className="text-[12.5px] leading-snug">
                <span className="font-bold text-theme-accent-light">{m.user?.username || 'Viewer'}</span>
                {m.user?.id === hostId && (
                  <span className="ml-1 rounded bg-theme-accent-classic/25 px-1 py-px text-[8px] font-bold uppercase tracking-wide text-theme-accent-light">Streamer</span>
                )}
                {m.user?.verified && m.user?.verificationType && (
                  <span className="ml-1 inline-flex align-middle"><VerificationBadge type={m.user.verificationType} size="xs" /></span>
                )}
                <span className="ml-1 break-words text-white/90">{renderTextWithLinks(m.message, 'linkify', { mentions: true, hashtags: true })}</span>
              </p>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function RailButton({ onPress, label, badge, active, children }: { onPress: () => void; label: string; badge?: number; active?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={onPress}
        aria-label={label}
        data-active={active ? 'true' : undefined}
        className={cn(
          'relative grid h-11 w-11 place-items-center rounded-full border bg-black/65 transition-colors focus-visible:outline focus-visible:outline-theme-accent-classic',
          active ? 'border-theme-accent-classic/60 bg-black/80 text-theme-accent-light' : 'border-white/15 text-white',
        )}
      >
        {children}
        {!!badge && badge > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-[18px] place-items-center rounded-full bg-gradient-to-r from-theme-accent-base to-theme-accent-light px-1 text-[9px] font-extrabold text-black tabular-nums shadow-md">
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </button>
      <span className="text-[9.5px] font-semibold uppercase tracking-wide text-white/70 drop-shadow">{label}</span>
    </div>
  );
}
