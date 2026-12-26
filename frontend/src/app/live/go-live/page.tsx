'use client';


import { blockSuspendedAction } from '@/lib/suspensionActions';
/**
 * VANTA GO LIVE — full-screen capture + live room
 * ----------------------------------------------
 * The Go-Live and LIVE-room experience rebuilt to match the product references:
 *
 *   IDLE → REQUESTING_PERMISSIONS → CAMERA_PREVIEW → CONFIGURING_LIVE
 *        → CONNECTING_TO_LIVE (start stream → host token → LiveKit publish)
 *        → LIVE → ENDING_LIVE → LIVE_ENDED
 *
 * The real device camera fills the entire viewport under every control layer.
 * The stream is only marked LIVE after the backend created the session, the
 * LiveKit host token was issued, the room connected and camera/mic tracks were
 * actually published and verified.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import chrome from '@/components/live/liveRoomChrome.module.css';
import HostLiveChatHistory from '@/components/live/HostLiveChatHistory';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Check,
  ChevronRight,
  Clock,
  Coins,
  Crown,
  Ellipsis,
  Eye,
  Flag,
  FlipVertical2,
  Gamepad2,
  Gift,
  Heart,
  Languages,
  Loader2,
  MessageCircle,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  Radio,
  RefreshCw,
  Repeat2,
  Send,
  Settings,
  Share2,
  SlidersHorizontal,
  Trophy,
  LayoutGrid,
  Shield,
  Ban,
  Trash2,
  Timer,
  UserPlus,
  Users,
  Video,
  X,
  Zap,
} from 'lucide-react';
import { ConnectionState, Track } from 'livekit-client';
import { useAuth } from '@/context/AuthContext';
import { apiGet, apiPost, apiPut, apiUpload } from '@/lib/apiClient';
import { captureLivePreviewFrame } from '@/lib/livePreviewFrame';
import { API_BASE_URL, authHeaders } from '@/lib/api';
import { createSocket, type Socket } from '@/lib/socketClient';
import { useLiveKit, getLiveKitToken } from '@/lib/hooks/useLiveKit';
import { LIVE_FULL_FRAME_FIT } from '@/lib/liveVideoQuality';
import { subscribeLiveAppLifecycle } from '@/lib/liveAppLifecycle';
import { useLiveCamera, type LiveCameraError } from '@/lib/hooks/useLiveCamera';
import { lockVantaPortrait, unlockVantaPortrait } from '@/lib/orientationLock';
import { useContentCreation } from '@/components/create/ContentCreationContext';
import Avatar from '@/components/ui/Avatar';
import VerificationBadge from '@/components/ui/VerificationBadge';
import { useToast } from '@/components/ui/Toast';
import { cn, formatNumber } from '@/lib/utils';
import GiftAnimationOverlay from '@/components/gifts/GiftAnimationOverlay';
import { useLiveGiftAnimationQueue } from '@/components/gifts/useGiftAnimationQueue';
import { clearAcknowledgedDraft, liveGiftTransactionId } from '@/lib/liveEngagement';
import { useLiveTransientItems } from '@/lib/hooks/useLiveTransientItems';
import LiveParticipantGrid, { type StageParticipant } from '@/components/live/LiveParticipantGrid';
import { reconcileLiveMedia } from '@/lib/liveMediaIdentity';
import { reconcileLiveChat } from '@/lib/liveChatDedupe';
import { renderTextWithLinks } from '@/lib/linkify';
import { MentionSuggestions, useMentionSuggestions } from '@/components/social/MentionSuggestions';
import { MentionTextarea } from '@/components/social/MentionTextarea';

type Phase =
  | 'IDLE'
  | 'REQUESTING_PERMISSIONS'
  | 'CAMERA_PREVIEW'
  | 'CONFIGURING_LIVE'
  | 'CONNECTING_TO_LIVE'
  | 'LIVE'
  | 'ENDING_LIVE'
  | 'LIVE_ENDED'
  | 'ERROR';

type LiveMode = 'voice' | 'camera' | 'gaming';
type GoalChoice = 'none' | 'followers' | 'gifts' | 'duration';
type SheetId =
  | 'none'
  | 'settings'
  | 'category'
  | 'guests'
  | 'guest-settings'
  | 'chat'
  | 'goal'
  | 'more'
  | 'end';

const MAX_TITLE = 60;

interface StreamDetail {
  id: string;
  title?: string;
  liveKitRoom?: string | null;
  viewerCount?: number;
  status?: string;
  active?: boolean;
}

interface ChatLine {
  id: string;
  message: string;
  createdAt?: string;
  kind?: 'comment' | 'system';
  meta?: { icon?: string; type?: string };
  user?: { id: string; username: string; avatar?: string | null; verified?: boolean } | null;
}

interface LiveSummary {
  duration: number;
  peakViewers: number;
  totalViewers: number;
  newFollowers: number;
  messages: number;
  reactions: number;
  giftCount: number;
  estimatedEarnings: number;
}

interface GuestUser {
  id: string;
  username: string;
  fullName?: string | null;
  avatar?: string | null;
  verified?: boolean;
}

interface GuestStage {
  guests: GuestUser[];
  pending: GuestUser[];
  guestCount: number;
  guestLimit: number;
  allowGuests: boolean;
}

const FALLBACK_CATEGORIES = [
  'Just Chatting', 'Music', 'Gaming', 'Education', 'Technology',
  'Lifestyle', 'Sports', 'Art', 'Cooking', 'Other',
];

const QUALITY_PRESETS: { id: 'auto' | '480p' | '720p' | '1080p'; label: string }[] = [
  { id: 'auto', label: 'Auto (highest)' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
  { id: '480p', label: '480p' },
];

const MODES: { id: LiveMode; label: string; sub: string; icon: typeof Mic }[] = [
  { id: 'voice', label: 'Voice chat', sub: 'Live audio room', icon: Mic },
  { id: 'camera', label: 'Device camera', sub: 'Camera + mic', icon: Camera },
  { id: 'gaming', label: 'Mobile gaming', sub: 'Gameplay broadcast', icon: Gamepad2 },
];

const REACT_EMOJIS = ['❤️', '🔥', '👏', '😂', '😍', '🎉'];

/** Minimal live_event → system chat line (keeps chat free of junk). */
function liveEventLine(d: any): string | null {
  const u = d?.user;
  const name = u?.username ? `@${u.username}` : 'Someone';
  switch (d?.type) {
    case 'joined': return `${name} joined the live`;
    case 'left': return `${name} left the live`;
    case 'liked': return '';
    case 'shared': return `${name} shared your live`;
    case 'followed': return `${name} started following you`;
    case 'gift': return `${name} sent ${d.giftName || 'a gift'}${d.quantity && d.quantity > 1 ? ` × ${d.quantity}` : ''}`;
    default: return '';
  }
}

/** Convert a server/new-room message into a chat line. */
function toChatLine(raw: any): ChatLine {
  const user = raw?.user
    ? { id: raw.user.id || String(raw.user._id), username: raw.user.username || 'user', avatar: raw.user.avatar, verified: !!raw.user.verified }
    : { id: raw?.userId || 'user', username: raw?.username || 'user', avatar: raw?.avatar, verified: false };
  return {
    id: raw?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    message: raw?.message || raw?.text || '',
    createdAt: raw?.createdAt,
    kind: 'comment',
    user,
  };
}

/** Reconciler for the host chat overlay (dedups by stable server id). */
const HOST_CHAT_RECONCILE = {
  idOf: (l: any) => (l as ChatLine).id,
  fingerprintOf: (l: any) => {
    const m = l as ChatLine;
    return `${m.user?.id ?? ''}\u0000${m.kind ?? ''}\u0000${m.message}`;
  },
};

/** Camera <video> that attaches the real device MediaStream. */
function CameraFeed({ stream, mirror, muted, ariaLabel }: { stream: MediaStream | null; mirror?: boolean; muted?: boolean; ariaLabel?: string }) {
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
    video.play().catch(() => undefined);
  }, [stream]);
  if (!stream) {
    return (
      <div className="absolute inset-0 grid place-items-center bg-[#050505]">
        <div className="flex flex-col items-center gap-2 text-white/35">
          <Camera size={44} strokeWidth={1.4} />
          <span className="text-xs font-medium">No device feed</span>
        </div>
      </div>
    );
  }
  const mirrorTransform = mirror ? 'scaleX(-1)' : undefined;
  return (
    <>
      <video
        ref={videoRef}
        playsInline
        autoPlay
        muted={muted ?? true}
        aria-label={ariaLabel || 'Live camera'}
        className={`absolute inset-0 h-full w-full bg-[#050505] ${LIVE_FULL_FRAME_FIT}`}
        style={{ transform: mirrorTransform }}
      />
    </>
  );
}

function RoundChip({ onPress, active, label, children, className }: { onPress: () => void; active?: boolean; label?: string; children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onPress}
      aria-label={label}
      className={cn(
        'grid h-10 w-10 place-items-center rounded-full border transition active:scale-95',
        active ? 'border-theme-accent-classic/70 bg-theme-accent-classic/30 text-theme-accent-light' : 'border-white/15 bg-black/40 text-white/90 hover:bg-black/60',
        className,
      )}
    >
      {children}
    </button>
  );
}

export default function GoLivePage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  if (isLoading) return null;
  if (user?.status === 'SUSPENDED') return (
    <div className="grid h-full place-items-center p-6 text-center text-[var(--text-primary)]">
      <div>
        <h1 className="text-lg font-semibold">Live streaming is restricted</h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">You can browse VANTA while your account is suspended.</p>
        <button type="button" onClick={() => blockSuspendedAction()} className="mt-4 min-h-11 px-4 font-semibold text-[var(--vanta-gold)]">Go live</button>
        <button type="button" onClick={() => router.replace('/live')} className="mt-4 min-h-11 px-4">Back to Live</button>
      </div>
    </div>
  );
  return <GoLiveContent />;
}

function GoLiveContent() {
  const router = useRouter();
  const toast = useToast();
  const { user, token } = useAuth();
  const cam = useLiveCamera();
  const lk = useLiveKit();
  const { giftAnimations, enqueueGiftAnimation } = useLiveGiftAnimationQueue();

  const [phase, setPhase] = useState<Phase>('IDLE');
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<LiveMode>('camera');
  const [goal, setGoal] = useState<GoalChoice>('followers');
  const [streamData, setStreamData] = useState<StreamDetail | null>(null);
  const [viewers, setViewers] = useState(0);
  const [duration, setDuration] = useState(0);
  const [roomVideo, setRoomVideo] = useState<MediaStream | null>(null);
  const [sheet, setSheet] = useState<SheetId>('none');
  const [chatOpen, setChatOpen] = useState(false);
  const [chatEditing, setChatEditing] = useState(false);
  useEffect(() => { if (!chatOpen || phase !== 'LIVE') setChatEditing(false); }, [chatOpen, phase]);
  const [chatLines, setChatLines] = useState<ChatLine[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const sendingChatRef = useRef(false);
  const giftCountedRef = useRef(new Set<string>());
  const hostChatRef = useRef<HTMLTextAreaElement>(null);
  const hostMentions = useMentionSuggestions({ value: chatInput, onChange: setChatInput, token, inputRef: hostChatRef });
  const [chatPaused, setChatPaused] = useState(false);
  const [reactions, addReaction] = useLiveTransientItems<{ id: string; emoji: string }>(streamData?.id ?? '', 15, 2600);
  const [liveGiftCount, setLiveGiftCount] = useState(0);
  const [endedSummary, setEndedSummary] = useState<LiveSummary | null>(null);
  const [connectError, setConnectError] = useState<LiveCameraError | null>(null);
  const [busy, setBusy] = useState(false);
  // Stream setup state
  const { liveDraft, clearLiveDraft } = useContentCreation();
  const [categories, setCategories] = useState<string[]>(FALLBACK_CATEGORIES);
  const [category, setCategory] = useState<string>('Just Chatting');
  const [allowGifts, setAllowGifts] = useState(true);
  const [allowGuests, setAllowGuests] = useState(true);
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const [slowMode, setSlowMode] = useState(false);
  // Guest stage (host side)
  const [guestStage, setGuestStage] = useState<GuestStage>({ guests: [], pending: [], guestCount: 0, guestLimit: 4, allowGuests: true });
  const [guestRequest, setGuestRequest] = useState<GuestUser | null>(null);
  const [inviteCandidates, setInviteCandidates] = useState<GuestUser[]>([]);
  const [inviteSending, setInviteSending] = useState<string[]>([]);
  useEffect(() => {
    if (sheet !== 'none' || guestRequest) { hostChatRef.current?.blur(); setChatEditing(false); setChatOpen(false); }
  }, [sheet, guestRequest]);

  const phaseRef = useRef<Phase>('IDLE');
  const streamIdRef = useRef<string | null>(null);
  const hostSocketRef = useRef<Socket | null>(null);
  const giftSocketRef = useRef<Socket | null>(null);
  const endLiveRef = useRef<() => void>(() => undefined);
  const endedRef = useRef(false);
  const liveAttemptRef = useRef(false);
  const startingRef = useRef(false);
  const startGenerationRef = useRef(0);
  const pendingCleanupRef = useRef<string | null>(null);
  const backgroundRef = useRef(false);

  useEffect(() => { phaseRef.current = phase; }, [phase]);
  // streamIdRef is assigned synchronously when a session is created/cleared.

  const isPreLive = phase === 'IDLE' || phase === 'REQUESTING_PERMISSIONS' || phase === 'CAMERA_PREVIEW' || phase === 'CONFIGURING_LIVE';
  const isLiveRoom = phase === 'LIVE';
  const isEnding = phase === 'ENDING_LIVE';
  const isEnded = phase === 'LIVE_ENDED';
  const isError = phase === 'ERROR';

  // ---------------------------------------------------------------------------
  // Mount: request camera permission immediately and show a full-screen preview.
  // If the browser requires a user gesture (iOS Safari / conservative Chrome),
  // fall back to IDLE so the user can tap "Enable camera".
  // ---------------------------------------------------------------------------
  useEffect(() => {
    let mounted = true;
    const request = async () => {
      setPhase('REQUESTING_PERMISSIONS');
      try {
        const preview = await cam.startPreview(false);
        if (!mounted || backgroundRef.current || !preview) return;
        setPhase('CAMERA_PREVIEW');
        // Best-effort platform portrait lock (PWA screen.orientation API on
        // devices that support it); a no-op everywhere else.
        void lockVantaPortrait();
      } catch (err) {
        if (!mounted) return;
        setConnectError(err as LiveCameraError);
        setPhase('ERROR');
      }
    };
    void request();
    return () => { mounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Prefill the setup from the "+" Go Live modal draft (title/category/thumbnail)
  // so nothing the user chose before arriving here is lost.
  useEffect(() => {
    if (!liveDraft) return;
    if (liveDraft.title) setTitle(liveDraft.title);
    if (liveDraft.category) setCategory(liveDraft.category);
    if (liveDraft.thumbnailUrl) setThumbnail(liveDraft.thumbnailUrl);
    clearLiveDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveDraft]);

  // Load the real category list from the backend (falls back to a static list
  // only when the service is unreachable).
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        if (!token) return;
        const data = await apiGet<any>('/api/live/categories', token);
        const list = Array.isArray(data) ? data : data?.categories || data?.data || [];
        const names = list.map((c: any) => (typeof c === 'string' ? c : c?.name)).filter(Boolean);
        if (mounted && names.length) setCategories(names);
      } catch { /* keep fallback list */ }
    })();
    return () => { mounted = false; };
  }, [token]);

  // Tear down everything on unmount / page-hide (best effort; the backend
  // heartbeat timeout always catches an abandoned session even if this misses).
  useEffect(() => {
    const onPageHide = () => {
      ++startGenerationRef.current;
      cam.stopAll();
      void lk.disconnect();
      const sid = streamIdRef.current;
      if ((phaseRef.current === 'LIVE' || phaseRef.current === 'CONNECTING_TO_LIVE') && sid && !endedRef.current) {
        try { hostSocketRef.current?.emit('end_stream', { streamId: sid }); } catch { /* noop */ }
        try {
          void fetch(`${API_BASE_URL}/api/live/${sid}/end`, {
            method: 'PUT', headers: authHeaders(token), credentials: 'include', keepalive: true,
          });
        } catch { /* noop */ }
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      onPageHide();
      window.removeEventListener('pagehide', onPageHide);
      void unlockVantaPortrait();
      lk.disconnect();
      cam.stopAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
// ---------------------------------------------------------------------------
  // Reactions (floating hearts) — ephemeral interaction, never a chat line.
  // ---------------------------------------------------------------------------
  const burstReaction = useCallback((emoji: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    addReaction({ id, emoji });
  }, [addReaction]);

  const sendReaction = useCallback(async (emoji: string) => {
    if (blockSuspendedAction()) return;
    const sid = streamIdRef.current;
    const sock = hostSocketRef.current;
    if (!sock?.connected || !sid) return;
    burstReaction(emoji);
    sock.emit('reaction', { streamId: sid, emoji });
  }, [burstReaction]);

  /** Share the live across the platform share sheet / clipboard. */
  const shareLive = useCallback(async () => {
    const sid = streamIdRef.current;
    if (!sid) return;
    const url = `${window.location.origin}/live/${sid}`;
    const body = `Join my VANTA live — ${title.trim() || 'Live now'}!`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'VANTA Live', text: body, url });
        hostSocketRef.current?.emit('live_share', { streamId: sid });
        return;
      } catch { /* user cancelled */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      if (hostSocketRef.current?.connected && streamIdRef.current === sid) hostSocketRef.current.emit('live_share', { streamId: sid });
      toast.success('Link copied', 'Share the link with your fans.');
    } catch {
      toast.error('Could not share', 'Copy the link manually.');
    }
  }, [title, toast]);

  /** GO LIVE: start the real stream only after camera/mic + LiveKit verify. */
  const startLive = useCallback(async () => {
    if (blockSuspendedAction()) return;
    if (!token || startingRef.current || backgroundRef.current) return;
    if (phaseRef.current !== 'CAMERA_PREVIEW' && phaseRef.current !== 'CONFIGURING_LIVE' && phaseRef.current !== 'ERROR') return;
    if (phaseRef.current !== 'ERROR' && !cam.getStream()) {
      toast.error('Camera not ready', 'Enable your camera before going live.');
      return;
    }
    if (!title.trim()) {
      toast.error('Add a title', 'Give your live stream a title before going live.');
      return;
    }

    startingRef.current = true;
    const generation = ++startGenerationRef.current;
    const assertCurrent = () => { if (generation !== startGenerationRef.current) throw new Error('Live start cancelled'); };
    let createdId: string | undefined;
    endedRef.current = false;
    phaseRef.current = 'CONNECTING_TO_LIVE';
    setPhase('CONNECTING_TO_LIVE');
    setConnectError(null);
    setBusy(true);
    liveAttemptRef.current = true;
    try {
      if (pendingCleanupRef.current) {
        await apiPut<any>(`/api/live/${pendingCleanupRef.current}/end`, {}, token);
        pendingCleanupRef.current = null;
      }
      assertCurrent();
      if (!cam.getStream()?.getVideoTracks().some(track => track.readyState === 'live')) await cam.startPreview(false);
      assertCurrent();
      // Ensure a live audio track exists (requests mic permission inside this
      // user gesture when the browser has not granted it yet).
      if (!cam.getStream()?.getAudioTracks().length) {
        try { await cam.addMicrophone(); } catch { /* mapped via cam.error below */ }
      }

      const state = cam.getStream();
      const videoTrack = state?.getVideoTracks()[0];
      const audioTrack = state?.getAudioTracks()[0];
      if (!videoTrack || videoTrack.readyState !== 'live') {
        const e: LiveCameraError = { code: 'CAMERA_INITIALIZATION_FAILED', message: 'The camera track is not live. Check that no other app is using the camera.' };
        throw e;
      }

      // The microphone is ON by default: a live audio track must exist for the
      // stream to start. The enable flag is read from the ACTUAL track (not the
      // hook's rendered `isAudioOn`, which is stale inside this async handler
      // until the next render — `cam.addMicrophone()` above enables the hook
      // state asynchronously, so a pre-await closure value would silently go
      // live with the microphone OFF).
      if (audioTrack) audioTrack.enabled = true;
      const micLive = !!audioTrack && audioTrack.readyState === 'live';
      if (!micLive) {
        // Surface the real failure (permission denial, no device, ...) through
        // the existing error/recovery screen instead of starting muted or
        // pretending the mic is active.
        const micError = cam.error ?? {
          code: 'MIC_INITIALIZATION_FAILED',
          message: 'VANTA could not start a live microphone track. Allow microphone access in your browser, then retry.',
        } satisfies LiveCameraError;
        throw micError;
      }

      const { stream: created } = await apiPost<{ stream: StreamDetail }>(
        '/api/live/start',
        { title: title.trim(), category: category || 'Just Chatting', description: `${mode} live`, allowGifts, allowGuests, deferActivation: true },
        token,
      );
      createdId = created?.id;
      assertCurrent();
      if (!created?.id || !created?.liveKitRoom) {
        throw new Error('The live room could not be created. Try again.');
      }
      setStreamData(created);
      streamIdRef.current = created.id;

      const hostConnection = await getLiveKitToken(created.id, token, 'host');
      assertCurrent();

      // LiveKit acquires the same hardware the preview used and stops the
      // preview tracks, so the on-screen source becomes the published room feed.
      // `connect` resolves only after the room connected AND (if requested) the
      // camera/mic channels were verified as published � a failed connection or
      // a missing track throws inside the hook.
      const cameraRequired = videoTrack.enabled;
      const previewDeviceId = videoTrack?.getSettings?.().deviceId;
      const previewMicDeviceId = audioTrack?.getSettings?.().deviceId;
      // Portrait lock is a no-op where the platform does not support it.
      void lockVantaPortrait();
      await lk.connect(hostConnection.token, created.liveKitRoom, {
        camera: cameraRequired,
        microphone: micLive,
        // Pass the ACTUAL preview devices so LiveKit re-acquires the same
        // camera (front/rear) AND the same microphone the user granted,
        // instead of the platform defaults (which may be a different mic,
        // e.g. earbuds vs phone).
        cameraDeviceId: previewDeviceId || undefined,
        microphoneDeviceId: previewMicDeviceId || undefined,
        mediaStream: state || undefined,
      }, hostConnection.signalingUrl);

      assertCurrent();
      // The backend checks the host's real published tracks before discovery.
      const { stream: ready } = await apiPost<{ stream: StreamDetail }>(`/api/live/${created.id}/ready`, { cameraRequired }, token);
      assertCurrent();
      if (!ready?.active || ready.status !== 'LIVE') throw new Error('The live room is not ready');
      setStreamData(ready);
      phaseRef.current = 'LIVE';
      setPhase('LIVE');
      toast.success('You are live!');
    } catch (err: any) {
      console.error('Start live failed:', err);
      if (generation === startGenerationRef.current) {
        await lk.disconnect();
        cam.stopAll();
        void unlockVantaPortrait();
      }
      if (createdId) {
        try { await apiPut<any>(`/api/live/${createdId}/end`, {}, token); }
        catch { pendingCleanupRef.current = createdId; }
      }
      if (generation !== startGenerationRef.current) return;
      streamIdRef.current = null;
      setStreamData(null);
      const mapped: LiveCameraError = err?.code
        ? (err as LiveCameraError)
        : { code: 'LIVE_CONNECTION_FAILED', message: err?.message || 'The stream could not be started. Check your connection and retry.' };
      setConnectError(mapped);
      setPhase('ERROR');
      toast.error('Unable to go live', mapped.message);
    } finally {
      startingRef.current = false;
      if (generation === startGenerationRef.current) setBusy(false);
    }
  }, [token, title, category, mode, allowGifts, allowGuests, cam, lk, toast]);
/** End the live: notify the backend + viewers, then tear down media. */
  const endLive = useCallback(async () => {
    const sid = streamIdRef.current;
    if (!token || !sid) return;
    const current = phaseRef.current;
    if (current !== 'LIVE' && current !== 'CONNECTING_TO_LIVE') return;
    if (endedRef.current) return;
    endedRef.current = true;
    ++startGenerationRef.current;
    phaseRef.current = 'ENDING_LIVE';
    setPhase('ENDING_LIVE');
    setSheet('none');
    // Release local capture immediately, even when the backend is unreachable.
    cam.stopAll();
    const closing = lk.disconnect();
    try {
      await apiPut<any>(`/api/live/${sid}/end`, {}, token);
      try { hostSocketRef.current?.emit('end_stream', { streamId: sid }); } catch { /* noop */ }
    } catch {
      // Stop publishing even if the API is unreachable; the heartbeat sweeper
      // is the last-resort cleanup. Never report an unacknowledged end as done.
      pendingCleanupRef.current = sid;
      toast.error('Live stopped locally', 'Server confirmation unavailable. Retry before starting again.');
    }

    try { hostSocketRef.current?.emit('leave_stream', sid); } catch { /* noop */ }
    try { giftSocketRef.current?.emit('leave:stream', sid); } catch { /* noop */ }
    try { giftSocketRef.current?.disconnect(); } catch { /* noop */ }
    try { hostSocketRef.current?.disconnect(); } catch { /* noop */ }
    await closing;
    phaseRef.current = 'LIVE_ENDED';
    setPhase('LIVE_ENDED');
    // Release the portrait screen lock — the live experience is over.
    void unlockVantaPortrait();
    void loadSummary(sid);
    if (pendingCleanupRef.current !== sid) toast.success('Live ended');
  }, [token, lk, cam, toast]);

  useEffect(() => { endLiveRef.current = endLive; }, [endLive]);
  useEffect(() => subscribeLiveAppLifecycle(() => {
    backgroundRef.current = true;
    const current = phaseRef.current;
    // Android has no foreground camera service. Never continue or resume
    // publishing in the background without an explicit new host action.
    cam.stopAll();
    if (current === 'LIVE' || current === 'CONNECTING_TO_LIVE') {
      if (streamIdRef.current) { endLiveRef.current(); return; }
      ++startGenerationRef.current;
      void lk.disconnect();
      setBusy(false);
    }
    if (current !== 'LIVE_ENDED' && current !== 'ENDING_LIVE') {
      ++startGenerationRef.current;
      liveAttemptRef.current = false;
      phaseRef.current = 'ERROR';
      setConnectError({ code: 'CAMERA_INITIALIZATION_FAILED', message: 'Camera and microphone were released when VANTA went into the background. Tap Retry when you return.' });
      setPhase('ERROR');
    }
  }, () => { backgroundRef.current = false; }), [cam.stopAll, lk.disconnect]);

  /** Load the post-live analytics summary for the ended screen. */
  const loadSummary = useCallback(async (sid: string) => {
    if (!token) return;
    try {
      const d = await apiGet<any>(`/api/live/${sid}/analytics`, token, { skipCache: true });
      if (!d) return;
      setEndedSummary({
        duration: Number(d.duration) || 0,
        peakViewers: Number(d.peakViewers) || 0,
        totalViewers: Number(d.totalViewers) || 0,
        newFollowers: Number(d.newFollowers) || 0,
        messages: Number(d.messages) || 0,
        reactions: Number(d.reactions) || 0,
        giftCount: Number(d.giftCount) || 0,
        estimatedEarnings: Number(d.estimatedEarnings) || 0,
      });
    } catch { /* optional summary */ }
  }, [token]);
// ---------------------------------------------------------------------------
  // Host room socket: real-time chat, viewer counts, joins, reactions, gifts,
  // lifecycle. Created only once the stream is actually LIVE.
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (phase !== 'LIVE' || !streamData?.id || !token) return;
    const rid = streamData.id;
    let alive = true;

    const sock = createSocket(token);
    sock.connect();
    hostSocketRef.current = sock;

    sock.on('connect', () => {
      if (alive) sock.emit('host_room', rid);
    });
    sock.on('reconnect', () => {
      if (alive) sock.emit('host_room', rid);
    });
    sock.on('host_chat_history', (d: any) => {
      if (alive && d?.streamId === rid && Array.isArray(d?.messages)) {
        setChatLines((prev) => reconcileLiveChat(prev, (d.messages as any[]).map(toChatLine), { maxVisible: 80, ...HOST_CHAT_RECONCILE }).visible as ChatLine[]);
      }
    });
    sock.on('new_comment', (d: any) => {
      if (alive && d?.streamId === rid && d?.message) {
        setChatLines((prev) => reconcileLiveChat(prev, [toChatLine(d.message)], { maxVisible: 80, ...HOST_CHAT_RECONCILE }).visible as ChatLine[]);
      }
    });
    sock.on('viewer_count', (d: any) => {
      if (alive && d?.streamId === rid && Number.isFinite(Number(d?.viewers))) {
        setViewers(Number(d.viewers));
      }
    });
    sock.on('viewer_joined', (d: any) => {
      if (alive && d?.streamId === rid && Number.isFinite(Number(d?.viewers))) setViewers(Number(d.viewers));
    });
    sock.on('viewer_left', (d: any) => {
      if (alive && d?.streamId === rid && Number.isFinite(Number(d?.viewers))) setViewers(Number(d.viewers));
    });
    sock.on('reaction', (d: any) => {
      if (alive && d?.streamId === rid && d?.emoji) burstReaction(d.emoji);
    });
    sock.on('message_deleted', (d: any) => {
      if (alive && d?.streamId === rid && d?.messageId) setChatLines((prev) => prev.filter((m) => m.id !== d.messageId));
    });
    sock.on('chat_cleared', (d: any) => {
      if (alive && d?.streamId === rid) setChatLines([]);
    });
    sock.on('chat_paused', (d: any) => {
      if (alive && d?.streamId === rid) setChatPaused(Boolean(d?.paused));
    });
    sock.on('slow_mode', (d: any) => {
      if (alive && d?.streamId === rid) setSlowMode(Boolean(d?.enabled));
    });

    // ---- Guest stage (host side): requests → premium modal; roster → sheet ----
    sock.on('guest_invite_candidates', (d: any) => {
      if (alive && d?.streamId === rid && Array.isArray(d.viewers)) setInviteCandidates(d.viewers);
    });
    sock.on('guest_invite_declined', (d: any) => {
      if (alive && d?.streamId === rid) toast.info('Invitation declined', 'The viewer chose to continue watching.');
    });
    sock.on('guest_request', (d: any) => {
      if (!alive || d?.streamId !== rid || !d?.user) return;
      setGuestRequest({ id: d.user.id, username: d.user.username, fullName: d.user.fullName, avatar: d.user.avatar, verified: !!d.user.verified });
      toast.info('Guest request', `@${d.user.username} wants to join your live`);
    });
    sock.on('guest_state', (d: any) => {
      if (!alive || d?.streamId !== rid) return;
      const list = (u: any[]) => (Array.isArray(u) ? u.map((g: any) => ({ id: g.id, username: g.username, fullName: g.fullName, avatar: g.avatar, verified: !!g.verified })) : []);
      setGuestStage((prev) => ({
        guests: list(d.guests),
        pending: list(d.pending),
        guestCount: Number(d.guestCount) ?? list(d.guests).length,
        guestLimit: Number(d.guestLimit) || prev.guestLimit || 4,
        allowGuests: d.allowGuests !== false,
      }));
    });
    sock.on('guest_pending', (d: any) => {
      if (!alive || d?.streamId !== rid) return;
      const list = (u: any[]) => (Array.isArray(u) ? u.map((g: any) => ({ id: g.id, username: g.username, fullName: g.fullName, avatar: g.avatar, verified: !!g.verified })) : []);
      setGuestStage((prev) => ({ ...prev, pending: list(d.pending) }));
    });
    sock.on('guest_error', (d: any) => {
      if (!alive) return;
      toast.error('Guest', d?.error || 'Could not manage the guest stage.');
    });
    sock.on('live_event', (d: any) => {
      if (!alive || d?.streamId !== rid) return;
      const line = liveEventLine(d);
      if (!line) return;
      const sys: ChatLine = { id: `ev-${d.at}-${d.type}-${Math.random().toString(36).slice(2, 6)}`, message: line, kind: 'system', meta: { type: d.type }, createdAt: d.at };
      setChatLines((prev) => reconcileLiveChat(prev, [sys], { maxVisible: 80, ...HOST_CHAT_RECONCILE }).visible as ChatLine[]);
    });
    const acceptGift = (payload: any) => {
      const id = liveGiftTransactionId(payload, rid);
      if (!id || giftCountedRef.current.has(id)) return false;
      giftCountedRef.current.add(id);
      setLiveGiftCount(c => c + 1);
      return true;
    };
    // Gift events published on the main socket room by the economy service.
    sock.on('gift_received', (giftPayload: any) => {
      if (!alive || !acceptGift(giftPayload)) return;
      const tx = giftPayload?.transaction || giftPayload;
      enqueueGiftAnimation({
        ...tx,
        senderId: tx?.senderId || giftPayload?.senderId, senderName: tx?.senderName || giftPayload?.senderName,
        giftId: tx?.giftId || giftPayload?.giftId, giftName: tx?.giftName || giftPayload?.giftName,
        amount: giftPayload?.amount ?? tx?.amount, quantity: tx?.quantity || giftPayload?.quantity || 1,
        thumbnailUrl: tx?.thumbnailUrl, animationUrl: tx?.animationUrl, animationType: tx?.animationType,
        glowColor: tx?.glowColor, particleColor: tx?.particleColor, animationDuration: tx?.animationDuration,
        isLegendary: tx?.isLegendary, tier: tx?.tier, rarity: tx?.rarity, impactLevel: tx?.impactLevel,
        artworkType: tx?.artworkType, id: tx?.id,
      });
    });
    sock.on('stream_ended', (d: any) => {
      if (alive && d?.streamId === rid) endLiveRef.current();
    });

    // Secondary gift namespace — the dedicated /gifts socket also surfaces
    // `gift:received`. The queue de-dupes by transaction id, so both channels
    // can coexist without double-playing an animation.
    try {
      const gsock = createSocket(token, '/gifts');
      gsock.connect();
      giftSocketRef.current = gsock;
      gsock.on('connect', () => gsock.emit('join:stream', rid));
      gsock.on('gift:received', (giftPayload: any) => {
        if (!alive) return;
        if (acceptGift(giftPayload)) {
          enqueueGiftAnimation({
            ...giftPayload, senderId: giftPayload.senderId, senderName: giftPayload.senderName,
            giftId: giftPayload.giftId, giftName: giftPayload.giftName, amount: giftPayload.amount,
            quantity: giftPayload.comboCount || 1,
          });
        }
      });
    } catch { /* gift channel is optional */ }

    return () => {
      alive = false;
      try { giftSocketRef.current?.emit('leave:stream', rid); } catch { /* noop */ }
      try { giftSocketRef.current?.disconnect(); } catch { /* noop */ }
      giftSocketRef.current = null;
      try { sock.emit('leave_stream', rid); } catch { /* noop */ }
      sock.disconnect();
      hostSocketRef.current = null;
    };
  }, [phase, streamData?.id, token, burstReaction, enqueueGiftAnimation]);

// ---------------------------------------------------------------------------
  // Host heartbeat (10s cadence) — the backend enforces a 30s timeout.
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (phase !== 'LIVE' || !streamData?.id || !token) return;
    const sid = streamData.id;
    let lastAck = Date.now();
    const beat = async () => {
      try {
        const res = await apiPost<any>(`/api/live/${sid}/heartbeat`, {}, token);
        if (res && res.ended === true) {
          endLiveRef.current();
          return;
        }
        lastAck = Date.now();
      } catch (err: any) {
        const status = err?.statusCode ?? err?.response?.status;
        if (status === 410) {
          endLiveRef.current();
          return;
        }
        // Transient blip — the server allows up to 30s to recover.
        lastAck = lastAck;
      }
    };
    void beat();
    const hbTimer = window.setInterval(() => void beat(), 10_000);
    const durTimer = window.setInterval(() => setDuration((d) => d + 1), 1000);
    return () => {
      window.clearInterval(hbTimer);
      window.clearInterval(durTimer);
    };
  }, [phase, streamData?.id, token]);

  // Send a chat message from the streamer without leaving the live.
  const sendChat = useCallback(async () => {
    const draft = chatInput;
    const text = draft.trim();
    const sid = streamIdRef.current;
    const socket = hostSocketRef.current;
    if (!text || !sid || chatPaused || sendingChatRef.current) return;
    if (!socket?.connected) { toast.error('Chat reconnecting', 'Your message is saved. Try again when connected.'); return; }
    sendingChatRef.current = true;
    setSendingChat(true);
    try {
      const ack = await socket.timeout(8000).emitWithAck('send_comment', { streamId: sid, comment: text });
      if (!ack?.ok) throw new Error(ack?.error || 'Message not confirmed');
      if (streamIdRef.current === sid) setChatInput(current => clearAcknowledgedDraft(current, draft));
    } catch (error: any) { toast.error('Chat', error?.message || 'Delivery unconfirmed. Check chat before retrying.'); }
    finally { sendingChatRef.current = false; setSendingChat(false); }
  }, [chatInput, chatPaused, toast]);

  useEffect(() => {
    if (sheet !== 'guests' || phase !== 'LIVE' || !streamData?.id) return;
    hostSocketRef.current?.emit('guest_invite_candidates', { streamId: streamData.id });
  }, [sheet, phase, streamData?.id]);
  const inviteGuest = useCallback(async (viewerId: string) => {
    const sid = streamIdRef.current;
    const socket = hostSocketRef.current;
    if (!sid || !socket?.connected) { toast.error('Invitation', 'Live chat is reconnecting.'); return; }
    setInviteSending(prev => [...prev, viewerId]);
    try {
      const result = await socket.timeout(5000).emitWithAck('guest_invite', { streamId: sid, viewerId });
      if (!result?.ok) throw new Error(result?.error || 'Invitation failed');
      toast.info('Invitation sent', 'The viewer can accept or decline.');
    } catch (error: any) { toast.error('Invitation', error?.message || 'Try again.'); }
    finally { setInviteSending(prev => prev.filter(id => id !== viewerId)); }
  }, [toast]);

  // ---- Host guest-stage actions (backed by the real guest socket flow) ----
  const respondGuest = useCallback((viewerId: string, accept: boolean) => {
    const sid = streamIdRef.current;
    if (!sid || !hostSocketRef.current) return;
    hostSocketRef.current.emit('guest_respond', { streamId: sid, viewerId, accept });
    setGuestRequest(null);
    // Do not optimistically add a ghost tile or report a successful join.
    // The authoritative roster and actual media publications drive the stage.
    if (accept) toast.info('Guest approval sent', 'The guest must connect their media before appearing on stage.');
  }, [toast]);

  const removeGuest = useCallback((guestId: string) => {
    const sid = streamIdRef.current;
    if (!sid || !hostSocketRef.current) return;
    hostSocketRef.current.emit('guest_remove', { streamId: sid, guestId });
    setGuestStage((prev) => ({ ...prev, guests: prev.guests.filter((g) => g.id !== guestId) }));
  }, []);

  // ---- Host chat moderation (real socket controls) ----
  const hostToggleChatPause = useCallback(() => {
    const sid = streamIdRef.current;
    if (!sid || !hostSocketRef.current) return;
    hostSocketRef.current.emit('toggle_chat_pause', { streamId: sid });
  }, []);

  const hostSetSlowMode = useCallback((interval: number) => {
    const sid = streamIdRef.current;
    if (!sid || !hostSocketRef.current) return;
    hostSocketRef.current.emit('toggle_slow_mode', { streamId: sid, interval });
  }, []);

  const hostClearChat = useCallback(() => {
    const sid = streamIdRef.current;
    if (!sid || !hostSocketRef.current) return;
    hostSocketRef.current.emit('clear_chat', { streamId: sid });
    setChatLines([]);
    toast.success('Chat cleared', 'The conversation has been reset.');
  }, [toast]);

  // Persist gifts/guests permission changes when already live (real PATCH).
  const applyStreamSettings = useCallback(async (patch: { allowGifts?: boolean; allowGuests?: boolean }) => {
    const sid = streamIdRef.current;
    if (!sid || !token) return;
    try {
      await apiPut<any>(`/api/live/${sid}`, patch, token);
    } catch {
      toast.error('Settings', 'Could not save live settings. Try again.');
    }
  }, [token, toast]);

  const updateAllowGifts = useCallback((value: boolean) => {
    setAllowGifts(value);
    if (streamIdRef.current) void applyStreamSettings({ allowGifts: value });
  }, [applyStreamSettings]);

  const updateAllowGuests = useCallback((value: boolean) => {
    setAllowGuests(value);
    setGuestStage((prev) => ({ ...prev, allowGuests: value }));
    if (streamIdRef.current) void applyStreamSettings({ allowGuests: value });
  }, [applyStreamSettings]);

  // Reset per-live stats when a new session goes LIVE.
  useEffect(() => {
    if (phase !== 'LIVE') return;
    setChatLines([]);
    setViewers(0);
    setDuration(0);
    setLiveGiftCount(0);
    giftCountedRef.current.clear();
    setChatPaused(false);
  }, [phase, streamData?.id]);

// ---------------------------------------------------------------------------
  // Watch the published local video track and surface it as a MediaStream so
  // the LIVE room keeps showing real video after LiveKit takes over the camera.
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const local = lk.localParticipant;
    if (phase !== 'LIVE' || !local) {
      setRoomVideo(null);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let attempts = 0;
    const pick = () => {
      if (cancelled) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      const tracks: MediaStreamTrack[] = [];
      local.videoTrackPublications.forEach(pub => {
        if (tracks.length || pub.track?.kind !== 'video') return;
        const track = pub.track.mediaStreamTrack;
        if (track?.readyState === 'live') tracks.push(track);
      });
      setRoomVideo(current => reconcileLiveMedia(current, tracks));
      // Short bounded fallback while the SDK publishes. Do not keep polling
      // for the duration of an audio-only broadcast or a muted camera.
      if (!tracks.length && ++attempts < 12) timer = window.setTimeout(pick, 250);
    };
    const onChange = () => { attempts = 0; pick(); };
    pick();
    const room = lk.room;
    room?.on('localTrackPublished', onChange);
    room?.on('localTrackUnpublished', onChange);
    room?.on('trackMuted', onChange);
    room?.on('trackUnmuted', onChange);
    room?.on('reconnected', onChange);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      room?.off('localTrackPublished', onChange);
      room?.off('localTrackUnpublished', onChange);
      room?.off('trackMuted', onChange);
      room?.off('trackUnmuted', onChange);
      room?.off('reconnected', onChange);
    };
  }, [phase, lk.localParticipant, lk.room]);

  // Publish a single still cover from the real outgoing camera feed. Never
  // start a second camera, subscribe to other viewers, or capture pre-live.
  const previewAttempted = useRef<string | null>(null);
  useEffect(() => {
    const sid = streamData?.id;
    if (phase !== 'LIVE' || !sid || !token || !lk.isCameraOn || !roomVideo || previewAttempted.current === sid) return;
    const publication = lk.localParticipant?.getTrackPublication(Track.Source.Camera);
    const track = publication?.track?.mediaStreamTrack;
    if (!track || publication?.isMuted) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const capture = async () => {
      if (controller.signal.aborted || phaseRef.current !== 'LIVE' || previewAttempted.current === sid) return;
      attempts++;
      const blob = await captureLivePreviewFrame(track, controller.signal);
      if (controller.signal.aborted || phaseRef.current !== 'LIVE') return;
      if (!blob) {
        if (attempts < 3) timer = setTimeout(() => void capture(), 1200);
        return;
      }
      const data = new FormData();
      data.append('thumbnail', blob, 'live-preview.jpg');
      data.append('streamId', sid);
      data.append('autoPreview', 'true');
      previewAttempted.current = sid;
      try {
        await apiUpload('/api/upload/thumbnail', data, token, 'POST', undefined, controller.signal);
      } catch { /* Covers are best-effort; the live stream must keep running. */ }
    };
    timer = setTimeout(() => void capture(), 700);
    return () => { controller.abort(); if (timer) clearTimeout(timer); };
  }, [phase, streamData?.id, token, lk.isCameraOn, lk.localParticipant, roomVideo]);

  // ---------------------------------------------------------------------------
  // Guest stage tick — remote track subscriptions/participant changes must
  // invalidate `stageGuests` (and the host split grid) so a guest's real video
  // appears the moment it is subscribed, never a stale placeholder.
  // ---------------------------------------------------------------------------
  const [guestTick, setGuestTick] = useState(0);
  useEffect(() => {
    if (phase !== 'LIVE' || !lk.room) return;
    const room = lk.room;
    const bump = () => setGuestTick((t) => t + 1);
    room.on('trackSubscribed', bump as any);
    room.on('trackUnsubscribed', bump as any);
    room.on('participantConnected', bump);
    room.on('participantDisconnected', bump);
    room.on('trackMuted', bump);
    room.on('trackUnmuted', bump);
    room.on('reconnected', bump);
    return () => {
      room.off('trackSubscribed', bump as any);
      room.off('trackUnsubscribed', bump as any);
      room.off('participantConnected', bump);
      room.off('participantDisconnected', bump);
      room.off('trackMuted', bump);
      room.off('trackUnmuted', bump);
      room.off('reconnected', bump);
    };
  }, [phase, lk.room]);

  const stageGuests = useMemo(() => {
    if (!lk.room || phase !== 'LIVE') return [] as StageParticipant[];
    const room = lk.room;
    const approved = new Set(guestStage.guests.map((g) => g.id));
    const byId = new Map(guestStage.guests.map((g) => [g.id, g]));
    const tiles: StageParticipant[] = [];
    room.remoteParticipants.forEach((p: any) => {
      if (!approved.has(p.identity)) return;
      // Both the guest's camera AND microphone tracks are attached — an
      // audio-only guest still needs their mic routed to the host (Task 5).
      const vids: MediaStreamTrack[] = [];
      const auds: MediaStreamTrack[] = [];
      p.videoTrackPublications?.forEach((pub: any) => { if (!pub?.isMuted && pub?.track?.mediaStreamTrack?.readyState === 'live') vids.push(pub.track.mediaStreamTrack); });
      p.audioTrackPublications?.forEach((pub: any) => { if (!pub?.isMuted && pub?.track?.mediaStreamTrack?.readyState === 'live') auds.push(pub.track.mediaStreamTrack); });
      if (!vids.length && !auds.length && !p.videoTrackPublications?.size && !p.audioTrackPublications?.size) return;
      const hasAudio = auds.length > 0;
      const guest = byId.get(p.identity);
      tiles.push({
        id: p.identity,
        username: guest?.username || p.identity,
        avatar: guest?.avatar || null,
        verified: guest?.verified,
        stream: vids.length || auds.length ? new MediaStream([...vids, ...auds]) : null,
        cameraOn: vids.length > 0,
        micOn: hasAudio,
        speaking: lk.activeSpeakers.includes(p.identity),
      });
    });
    return tiles.slice(0, 4);
    // `guestTick` (not just `lk.participants`) guarantees the tiles refresh the
    // moment a remote track is subscribed — otherwise the host would keep a
    // placeholder/avatar tile until an unrelated room event re-rendered them.
  }, [lk.room, phase, guestStage.guests, lk.participants, lk.activeSpeakers, guestTick]);

  // ---------------------------------------------------------------------------
  // Render helpers
  // ---------------------------------------------------------------------------
  const displayName = user?.username || user?.fullName || 'Streamer';
  const avatar = user?.avatar || user?.avatarUrl || null;
  const feedMirror = isPreLive || isLiveRoom ? !cam.isFrontCamera : false;
  const lkReconnecting = phase === 'LIVE' && lk.connectionState === ConnectionState.Reconnecting;
  const secs = duration % 60;
  const mins = Math.floor(duration / 60) % 60;
  const hrs = Math.floor(duration / 3600);
  const clock = `${hrs > 0 ? `${hrs}:` : ''}${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  const goalLabel = goal === 'gifts' ? 'Gifts' : goal === 'duration' ? 'Watch time' : 'Followers';

  // Host LIVE-room stage. With only the host, the full device camera is the
  // stage. The moment a guest joins, the same HOST + GUEST split grid used by
  // the viewer experience renders both participants with their real tracks —
  // the host tile is the locally published feed, guest tiles are the remote
  // camera/mic MediaStreams collected in `stageGuests`.
  const hostStageTiles = useMemo(() => {
    if (!isLiveRoom) return [] as StageParticipant[];
    const hostTile: StageParticipant = {
      id: user?.id || 'host',
      username: displayName,
      avatar,
      verified: !!user?.verified,
      isHost: true,
      stream: roomVideo || cam.stream,
      cameraOn: lk.isCameraOn,
      micOn: lk.isMicrophoneOn,
      // Self-monitor is intentionally muted so the host never hears their own
      // microphone echo from the stage tile.
      muted: true,
      speaking: lk.activeSpeakers.includes(String(user?.id)),
    };
    return [hostTile, ...stageGuests].slice(0, 5);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLiveRoom, user?.id, user?.verified, displayName, avatar, roomVideo, cam.stream, lk.isCameraOn, lk.isMicrophoneOn, stageGuests]);

  return (
    <MotionConfig reducedMotion="user">
    <main data-vanta-page="go-live" className="fixed inset-0 z-40 overflow-hidden bg-black text-white">
      {/* The stage: a solo host keeps the full-bleed camera; with guests the
          existing split grid shows HOST + GUEST with real media tracks. */}

      {/* Layering contract: the camera/participant videos are the BASE layer
          (z-index auto → below every UI surface here regardless of DOM order),
          the ambient glow sits at z-10, the Go-Live / Live-room surfaces at
          z-20 and their floating interactive panels (config, bottom nav,
          action rail, chat) at z-30. Full-screen states use z-[60], reactions
          z-[70], sheets z-[80], the guest-request modal z-[90] and gift
          animations z-[100]. Never raise the <video> above z-10 or the next
          edit will re-hide the entire Go-Live UI behind the camera feed. */}
      {isLiveRoom && hostStageTiles.length >= 2 ? (
        <LiveParticipantGrid participants={hostStageTiles} />
      ) : (
        <CameraFeed stream={isLiveRoom ? roomVideo || cam.stream : cam.stream} mirror={feedMirror} ariaLabel={isLiveRoom ? 'Live broadcast' : 'Camera preview'} />
      )}

      {/* Screen-edge glow so overlay controls stay legible over bright video. */}
      <div className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-b from-black/45 via-transparent to-black/60" />

      {/* Floating reactions */}
      <div className="pointer-events-none absolute inset-0 z-[70]">
        <AnimatePresence>
          {reactions.map((r) => (
            <motion.span
              key={r.id}
              initial={{ opacity: 0, y: 0, scale: 0.5 }}
              animate={{ opacity: [0, 1, 1, 0], y: -180, scale: [0.5, 1.2, 1.4, 1.2] }}
              exit={{ opacity: 0 }}
              transition={{ duration: 2.2, times: [0, 0.15, 0.7, 1] }}
              className="absolute bottom-[38%] left-1/2 -ml-4 text-4xl drop-shadow-lg"
              aria-hidden
            >
              {r.emoji}
            </motion.span>
          ))}
        </AnimatePresence>
      </div>

      {/* Gift animations from any viewer */}
      <GiftAnimationOverlay events={giftAnimations} live />

      {/* *********************************************************************
          GO LIVE / PRE-LIVE SURFACE
          ********************************************************************* */}
      {isPreLive && (
        <section className="absolute inset-x-0 top-0 bottom-[var(--vanta-kb,0px)] z-20 flex min-h-0 flex-col" aria-label="Go Live setup">
          <header className="flex shrink-0 items-center justify-between gap-3 px-4 pt-[calc(var(--vanta-edge-safe-top,env(safe-area-inset-top))+10px)]">
            <button
              type="button"
              onClick={() => router.replace('/live')}
              aria-label="Back to Live"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/15 bg-black/65 text-white transition-colors focus-visible:outline focus-visible:outline-theme-accent-classic"
            >
              <X size={20} />
            </button>
            <div className="min-w-0 text-center">
              <h1 className="text-lg font-bold tracking-tight text-white">Go live</h1>
              <p className="mt-0.5 text-[11px] text-white/75">Private camera preview</p>
            </div>
            <button
              type="button"
              onClick={() => void cam.flipCamera()}
              disabled={phase === 'REQUESTING_PERMISSIONS' || !cam.stream}
              aria-label="Flip camera"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/15 bg-black/65 text-white disabled:opacity-40 focus-visible:outline focus-visible:outline-theme-accent-classic"
            >
              <Repeat2 size={20} />
            </button>
          </header>

          <div className="relative min-h-0 flex-1">
            <div className="absolute right-4 top-5 flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={() => cam.toggleVideo()}
                disabled={!cam.stream || phase === 'REQUESTING_PERMISSIONS'}
                aria-label={cam.isVideoOn ? 'Turn camera off' : 'Turn camera on'}
                aria-pressed={cam.isVideoOn}
                className={cn('flex min-h-14 w-14 flex-col items-center justify-center gap-1 rounded-2xl border text-[10px] font-semibold disabled:opacity-40 focus-visible:outline focus-visible:outline-theme-accent-classic', cam.isVideoOn ? 'border-white/15 bg-black/65 text-white' : 'border-theme-accent-classic/40 bg-black/80 text-theme-accent-light')}
              >
                {cam.isVideoOn ? <Camera size={21} /> : <CameraOff size={21} />}
                Camera
              </button>
              <button type="button" onClick={() => setSheet('settings')} aria-label="Broadcast settings" className="flex min-h-14 w-14 flex-col items-center justify-center gap-1 rounded-2xl border border-white/15 bg-black/65 text-[10px] font-semibold text-white focus-visible:outline focus-visible:outline-theme-accent-classic">
                <SlidersHorizontal size={21} /> Setup
              </button>
            </div>
            {phase === 'REQUESTING_PERMISSIONS' && (
              <div role="status" className="absolute inset-x-4 top-1/2 mx-auto flex w-fit -translate-y-1/2 items-center gap-2 rounded-full bg-black/80 px-4 py-2.5 text-xs font-semibold text-white">
                <Loader2 size={15} className="motion-safe:animate-spin text-theme-accent-light" /> Preparing camera…
              </div>
            )}
          </div>

          <div className="mx-3 mb-[calc(var(--vanta-visible-safe-bottom,var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom)))+10px)] max-h-[min(72%,420px)] shrink-0 overflow-y-auto overscroll-contain rounded-[26px] border border-white/10 bg-[#090909]/95 p-4 shadow-xl sm:mx-auto sm:w-full sm:max-w-md">
            <div className="mb-3 flex items-center gap-2.5">
              <Avatar userId={user?.id} name={displayName} src={avatar} alt={displayName} size="md" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-white">{displayName}</p>
                <p className="mt-0.5 truncate text-xs text-white/50">@{user?.username || displayName}</p>
              </div>
              <span className="shrink-0 rounded-full border border-white/10 px-2.5 py-1 text-[10px] font-semibold text-theme-accent-light">Preview</span>
            </div>

            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="live-title" className="text-xs font-semibold text-white/75">Stream title</label>
              <span className="text-[10px] tabular-nums text-white/45">{title.length}/{MAX_TITLE}</span>
            </div>
            <input
              id="live-title"
              value={title}
              onChange={(e) => setTitle(e.target.value.slice(0, MAX_TITLE))}
              placeholder="Give your live a title"
              aria-label="Livestream title"
              maxLength={MAX_TITLE}
              className="h-12 w-full rounded-xl border border-white/10 bg-white/[.06] px-3.5 text-base text-white outline-none placeholder:text-white/35 focus:border-theme-accent-classic"
            />

            <button type="button" onClick={() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); setSheet('category'); }} className="mt-2 flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-white/10 bg-white/[.04] px-3 text-left focus-visible:outline focus-visible:outline-theme-accent-classic">
              <LayoutGrid size={16} className="shrink-0 text-theme-accent-light" />
              <span className="flex-1 text-xs text-white/60">Category</span>
              <span className="max-w-[50%] truncate text-xs font-semibold text-white">{category}</span>
              <ChevronRight size={16} className="shrink-0 text-white/45" />
            </button>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" aria-pressed={allowGifts} onClick={() => updateAllowGifts(!allowGifts)} className={cn('flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold focus-visible:outline focus-visible:outline-theme-accent-classic', allowGifts ? 'border-theme-accent-classic/30 bg-theme-accent-classic/10 text-theme-accent-light' : 'border-white/10 bg-white/[.04] text-white/60')}>
                <Gift size={15} /> Gifts {allowGifts ? 'on' : 'off'}
              </button>
              <button type="button" aria-pressed={allowGuests} onClick={() => updateAllowGuests(!allowGuests)} className={cn('flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold focus-visible:outline focus-visible:outline-theme-accent-classic', allowGuests ? 'border-theme-accent-classic/30 bg-theme-accent-classic/10 text-theme-accent-light' : 'border-white/10 bg-white/[.04] text-white/60')}>
                <Users size={15} /> Guests {allowGuests ? 'on' : 'off'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); void startLive(); }}
              disabled={busy || !title.trim() || !cam.isVideoOn || !cam.stream || !token || (phase !== 'CAMERA_PREVIEW' && phase !== 'CONFIGURING_LIVE')}
              aria-label="Go live"
              className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-theme-accent-classic text-sm font-bold text-black transition-colors hover:bg-theme-accent-soft disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              {busy ? <Loader2 size={18} className="motion-safe:animate-spin" /> : <Radio size={18} />}
              {busy ? 'Starting stream…' : 'Go live'}
            </button>
            <p className="mt-2 text-center text-[11px] leading-snug text-white/50">Your camera and microphone will broadcast when you start.</p>
          </div>
        </section>
      )}
      {isLiveRoom && (
        <div className={chrome.chrome} aria-label="Live room">
          <header className={chrome.header}>
            <div className="flex min-w-0 items-center gap-2">
              <button type="button" onClick={() => router.replace(`/profile/${user?.username || ''}`)} aria-label="Your profile" className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-white/10 bg-black/65 p-1.5 text-left focus-visible:outline focus-visible:outline-theme-accent-classic">
                <span className="shrink-0"><Avatar userId={user?.id} name={displayName} src={avatar} alt={displayName} size="sm" /></span>
                <span className="min-w-0 flex-1 pr-1">
                  <span className="block truncate text-sm font-bold text-white">{displayName}</span>
                  <span className="flex items-center gap-1.5 text-[10px] font-semibold tabular-nums text-white/70"><span className="rounded bg-theme-accent-classic px-1.5 py-0.5 text-[9px] font-extrabold text-black">LIVE</span>{clock}</span>
                </span>
              </button>
              <span aria-label={`${formatNumber(viewers)} viewers`} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-black/65 px-3 text-xs font-bold tabular-nums text-white"><Eye size={15} className="text-theme-accent-light" /> {formatNumber(viewers)}</span>
              <button type="button" onClick={endLiveRef.current} aria-label="End live" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-rose-400/40 bg-rose-600/90 text-white focus-visible:outline focus-visible:outline-white"><X size={20} strokeWidth={2.5} /></button>
            </div>
            <div className="mt-2 flex min-w-0 items-start justify-between gap-2">
              <div className="min-w-0">
                {title.trim() && <p className="max-w-[48vw] truncate rounded-full bg-black/60 px-3 py-1.5 text-xs font-medium text-white/90">{title}</p>}
                {liveGiftCount > 0 && <span className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-semibold text-theme-accent-light"><Gift size={13} /> {formatNumber(liveGiftCount)}</span>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" onClick={() => void lk.toggleMicrophone()} aria-label={lk.isMicrophoneOn ? 'Mute microphone' : 'Unmute microphone'} aria-pressed={lk.isMicrophoneOn} className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/15 bg-black/65 text-white focus-visible:outline focus-visible:outline-theme-accent-classic', !lk.isMicrophoneOn && 'border-rose-400/40 text-rose-300')} >{lk.isMicrophoneOn ? <Mic size={19} /> : <MicOff size={19} />}</button>
                <button type="button" onClick={() => void lk.toggleCamera()} aria-label={lk.isCameraOn ? 'Turn camera off' : 'Turn camera on'} aria-pressed={lk.isCameraOn} className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/15 bg-black/65 text-white focus-visible:outline focus-visible:outline-theme-accent-classic', !lk.isCameraOn && 'border-rose-400/40 text-rose-300')} >{lk.isCameraOn ? <Camera size={19} /> : <CameraOff size={19} />}</button>
              </div>
            </div>
            {lkReconnecting && <div role="status" className="mt-2 flex justify-center"><span className="inline-flex items-center gap-1.5 rounded-full border border-theme-accent-classic/30 bg-black/80 px-3 py-1.5 text-xs font-semibold text-theme-accent-light"><Loader2 size={13} className="motion-safe:animate-spin" /> Reconnecting…</span></div>}
          </header>

          <div className={chrome.dock}>
            <div className={chrome.activity}>
              <div className={chrome.feedColumn}>            {chatLines.length > 0 && !chatEditing && sheet === 'none' && (
              <div className={chrome.feed} aria-label="Recent live chat">
                {chatLines.slice(-4).map((line) =>
                  line.kind === 'system' ? (
                    <p key={line.id} className="text-[11px] font-medium text-white/60 drop-shadow">{line.message}</p>
                  ) : (
                    <p key={line.id} className="line-clamp-2 break-words rounded-xl bg-black/65 px-2.5 py-1.5 text-[13px] leading-snug text-white/95 [overflow-wrap:anywhere]">
                      <span className="font-bold text-theme-accent-light">{line.user?.username || 'Viewer'}: </span>
                      <span className="text-white/90">{renderTextWithLinks(line.message, 'linkify', { mentions: true, hashtags: true })}</span>
                    </p>
                  ),
                )}
              </div>
            )}
</div>
          <div className={cn(chrome.rail, (chatEditing || sheet !== 'none') && '!hidden')}>
            <LiveAction onPress={() => setSheet('chat')} label="Chat" badge={chatLines.length}>
              <MessageCircle size={20} />
            </LiveAction>
            <LiveAction onPress={() => setSheet('guests')} label="Guests" badge={guestStage.guestCount + guestStage.pending.length}>
              <Users size={20} />
            </LiveAction>
            <LiveAction onPress={() => setSheet('more')} label="More">
              <EllipsisH />
            </LiveAction>
          </div>
            </div>
            <div className={chrome.composer}>
            {sheet === 'none' && (chatOpen ? (
              <div className="pointer-events-auto relative flex min-h-12 items-center gap-2 rounded-2xl border border-white/15 bg-black/80 py-1 pl-3 pr-1">
                <div className="absolute bottom-full left-0 right-0 mb-2 z-[90]"><MentionSuggestions mention={hostMentions} className="rounded-2xl" /></div>
                <MentionTextarea
                  ref={hostChatRef}
                  rows={1}
                  onFocus={() => setChatEditing(true)}
                  onBlur={() => setChatEditing(false)}
                  enterKeyHint="send"
                  maxLength={500}
                  value={chatInput}
                  onChange={(e) => { setChatInput(e.target.value); hostMentions.syncCaret(e.currentTarget); }}
                  onClick={e => hostMentions.syncCaret(e.currentTarget)}
                  onKeyUp={e => hostMentions.syncCaret(e.currentTarget)}
                  onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (hostMentions.onKeyDown(e)) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } }}
                  placeholder={chatPaused ? 'Chat is paused' : 'Say something…'}
                  disabled={chatPaused}
                  autoFocus
                  mirrorTextColor="white"
                  aria-label="Chat message"
                  className="min-h-10 max-h-16 w-full resize-none overflow-y-auto bg-transparent py-2 text-base leading-6 text-white outline-none placeholder:text-white/50"
                />
                <button
                  type="button"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={sendChat}
                  disabled={!chatInput.trim() || chatPaused || sendingChat}
                  aria-label="Send message"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-theme-accent-classic text-black transition-colors disabled:opacity-40"
                >
                  <SendIc />
                </button>
                <button type="button" onClick={() => { hostChatRef.current?.blur(); setChatEditing(false); setChatOpen(false); }} aria-label="Close chat composer" className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/75"><X size={18} /></button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setChatOpen(true)}
                aria-label="Open chat"
                className="pointer-events-auto inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 bg-black/65 px-3.5 text-xs font-medium text-white/90 transition-colors hover:bg-black/80"
              >
                <MessageSquare size={15} />
                {chatPaused ? 'Chat paused' : 'Chat with your viewers…'}
              </button>
            ))}
            </div>
          </div>
        </div>
      )}
{/* *********************************************************************
          CONNECTING TO LIVE — spinner over the camera
          ********************************************************************* */}
      {phase === 'CONNECTING_TO_LIVE' && (
        <div className="absolute inset-0 z-[60] flex flex-col items-center justify-center bg-black/50">
          <div className="flex flex-col items-center gap-3 rounded-3xl border border-white/10 bg-black/55 px-8 py-6">
            <span className="relative flex h-14 w-14 items-center justify-center">
              <span className="absolute inset-0 rounded-full bg-theme-accent-classic/15" />
              <span className="grid h-14 w-14 place-items-center rounded-full bg-theme-accent-classic text-black shadow-[0_0_30px_rgb(var(--theme-accent-classic-rgb)/0.5)]">
                <Radio size={22} fill="currentColor" />
              </span>
            </span>
            <p className="text-sm font-bold text-white">Connecting to live…</p>
            <p className="max-w-[220px] text-center text-[11px] leading-snug text-white/55">
              Starting the stream room and publishing your camera &amp; microphone.
            </p>
            <Loader2 size={16} className="animate-spin text-theme-accent-light" />
          </div>
        </div>
      )}

      {/* *********************************************************************
          ENDING LIVE — brief transition, camera still visible
          ********************************************************************* */}
      {isEnding && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-black/30">
          <div className="flex flex-col items-center gap-2 rounded-3xl border border-white/10 bg-black/55 px-8 py-6">
            <Loader2 size={22} className="animate-spin text-theme-accent-light" />
            <p className="text-sm font-bold text-white">Ending live…</p>
            <p className="text-[11px] text-white/55">Thanks for streaming!</p>
          </div>
        </div>
      )}

      {/* *********************************************************************
          LIVE ENDED — post-live summary over a dark screen
          ********************************************************************* */}
      {isEnded && (
        <div className="absolute inset-0 z-[60] flex flex-col items-center justify-center bg-black/80 px-6">
          <div className="grid h-14 w-14 place-items-center rounded-full bg-emerald-500/15">
            <Check size={26} className="text-emerald-400" />
          </div>
          <h2 className="mt-4 text-xl font-extrabold text-white">Stream ended</h2>
          <p className="mt-1 text-sm text-white/50">Thanks for going live!</p>

          <div className="mt-5 grid w-full max-w-[340px] grid-cols-3 gap-2">
            <SummaryCell label="Duration" value={clock} icon={<Clock size={14} />} />
            <SummaryCell label="Peak viewers" value={formatNumber(endedSummary?.peakViewers || 0)} icon={<Users size={14} />} />
            <SummaryCell label="Gifts" value={formatNumber(endedSummary?.giftCount ?? liveGiftCount)} icon={<Gift size={14} />} />
            <SummaryCell label="Messages" value={formatNumber(endedSummary?.messages || 0)} icon={<MessageSquare size={14} />} />
            <SummaryCell label="New fans" value={formatNumber(endedSummary?.newFollowers || 0)} icon={<Heart size={14} />} />
            <SummaryCell label="Coins" value={formatNumber(endedSummary?.estimatedEarnings || 0)} icon={<Coins size={14} />} />
          </div>

          <div className="mt-6 flex w-full max-w-[340px] gap-2">
            <button
              type="button"
              onClick={() => router.replace('/live')}
              className="flex-1 rounded-2xl border border-white/12 bg-white/[0.05] py-3 text-sm font-semibold text-white transition hover:bg-white/[0.1]"
            >
              Browse Live
            </button>
            <button
              type="button"
              onClick={() => { setPhase('CAMERA_PREVIEW'); setTitle(''); setStreamData(null); streamIdRef.current = null; setChatLines([]); endedRef.current = false; void cam.startPreview(false); }}
              className="flex-1 rounded-2xl bg-theme-accent-classic py-3 text-sm font-extrabold text-black transition hover:bg-theme-accent-soft"
            >
              Go Live again
            </button>
          </div>
        </div>
      )}
{/* *********************************************************************
          ERROR + RECOVERY
          ********************************************************************* */}
      {isError && connectError && (
        <div className="absolute inset-0 z-[60] flex flex-col items-center justify-center bg-black/70 px-6">
          <div className="grid h-14 w-14 place-items-center rounded-full bg-rose-500/15">
            <AlertTriangle size={26} className="text-rose-400" />
          </div>
          <h2 className="mt-4 text-lg font-bold text-white">
            {connectError.code === 'CAMERA_PERMISSION_DENIED' ? 'Camera permission needed' :
             connectError.code === 'MIC_PERMISSION_DENIED' ? 'Microphone permission needed' :
             connectError.code === 'LIVE_CONNECTION_FAILED' ? 'Could not start your live' :
             'Camera unavailable'}
          </h2>
          <p className="mt-2 max-w-[300px] text-center text-sm leading-snug text-white/60">{connectError.message}</p>

          <div className="mt-6 flex w-full max-w-[320px] flex-col gap-2">
            {connectError.code === 'CAMERA_PERMISSION_DENIED' || connectError.code === 'MIC_PERMISSION_DENIED' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    cam.clearError();
                    setConnectError(null);
                    liveAttemptRef.current = false;
                    setPhase('REQUESTING_PERMISSIONS');
                    cam.startPreview(false)
                      .then(preview => { if (preview && !backgroundRef.current) setPhase('CAMERA_PREVIEW'); })
                      .catch((e) => { setConnectError(e as LiveCameraError); setPhase('ERROR'); });
                  }}
                  className="w-full rounded-2xl bg-theme-accent-classic py-3 text-sm font-extrabold text-black transition hover:bg-theme-accent-soft"
                >
                  <RefreshCw size={15} className="mr-1.5 inline" /> Allow &amp; retry
                </button>
                <button
                  type="button"
                  onClick={() => router.replace('/live')}
                  className="w-full rounded-2xl border border-white/12 bg-white/[0.05] py-3 text-sm font-semibold text-white transition hover:bg-white/[0.1]"
                >
                  Back to Live
                </button>
              </>
            ) : (
              <>
                {liveAttemptRef.current ? (
                  <button
                    type="button"
                    onClick={() => {
                      cam.clearError();
                      void startLive();
                    }}
                    disabled={busy}
                    className="w-full rounded-2xl bg-theme-accent-classic py-3 text-sm font-extrabold text-black transition hover:bg-theme-accent-soft disabled:opacity-60"
                  >
                    {busy ? <Loader2 size={15} className="mr-1.5 inline animate-spin" /> : <RefreshCw size={15} className="mr-1.5 inline" />}
                    Retry
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      cam.clearError();
                      setConnectError(null);
                      setPhase('REQUESTING_PERMISSIONS');
                      cam.startPreview(false)
                        .then(preview => { if (preview && !backgroundRef.current) setPhase('CAMERA_PREVIEW'); })
                        .catch((e) => { setConnectError(e as LiveCameraError); setPhase('ERROR'); });
                    }}
                    className="w-full rounded-2xl bg-theme-accent-classic py-3 text-sm font-extrabold text-black transition hover:bg-theme-accent-soft"
                  >
                    <RefreshCw size={15} className="mr-1.5 inline" /> Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => router.replace('/live')}
                  className="w-full rounded-2xl border border-white/12 bg-white/[0.05] py-3 text-sm font-semibold text-white transition hover:bg-white/[0.1]"
                >
                  Back to Live
                </button>
              </>
            )}
          </div>

          <p className="mt-4 text-center text-[10px] leading-relaxed text-white/35">
            VANTA Live needs camera &amp; microphone access over a secure connection.
          </p>
        </div>
      )}

      {/* Guest request — premium accept/decline modal (real socket flow) */}
      <AnimatePresence>
        {guestRequest && (
          <div className={chrome.dialog} onClick={() => setGuestRequest(null)}>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/70" />
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={{ type: 'spring', damping: 26, stiffness: 340 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog" aria-modal="true" aria-label="Guest request" className={cn(chrome.dialogPanel, "relative w-full max-w-[360px] rounded-3xl border border-white/10 bg-[#121216]/97 p-5 text-center shadow-2xl")}
            >
              <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-theme-accent-classic/15 to-transparent" />
              <div className="relative flex flex-col items-center">
                <div className="relative">
                  <Avatar userId={guestRequest.id} name={guestRequest.fullName || guestRequest.username} src={guestRequest.avatar} alt={guestRequest.username} size="xl" wrapperClassName="rounded-full ring-2 ring-theme-accent-classic/60" />
                  <span className="absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full border-2 border-[#121216] bg-theme-accent-classic text-black">
                    <UserPlus size={12} strokeWidth={2.6} />
                  </span>
                </div>
                <h3 className="mt-3 text-base font-extrabold text-white">Guest request</h3>
                <p className="mt-1 text-sm text-white/60">
                  <span className="font-bold text-theme-accent-light">@{guestRequest.username}</span> wants to join your live
                </p>
                <p className="mt-2 text-[11px] text-white/40">They&apos;ll join with their camera &amp; microphone.</p>

                <div className="mt-5 flex w-full gap-2.5">
                  <button
                    type="button"
                    onClick={() => respondGuest(guestRequest.id, false)}
                    className="flex-1 rounded-2xl border border-white/12 bg-white/[0.05] py-3 text-sm font-bold text-white/80 transition active:scale-[0.97] hover:bg-white/[0.1]"
                  >
                    Decline
                  </button>
                  <button
                    type="button"
                    onClick={() => respondGuest(guestRequest.id, true)}
                    className="flex-1 rounded-2xl bg-gradient-to-r from-theme-accent-classic to-theme-accent-light py-3 text-sm font-extrabold text-black shadow-[0_8px_24px_rgb(var(--theme-accent-classic-rgb)/0.35)] transition active:scale-[0.97]"
                  >
                    Accept
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

{/* *********************************************************************
          BOTTOM SHEETS
          ********************************************************************* */}
      <AnimatePresence>
        {sheet !== 'none' && (
          <div className={chrome.sheet} onClick={() => setSheet('none')}>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/60"
            />
            <motion.div
              initial={{ y: 60, opacity: 0.6 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              data-vanta-origin-menu role="dialog" aria-modal="true" aria-label={sheetTitle(sheet)} className={cn(chrome.sheetPanel, "relative mx-auto w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl border-t border-white/10 bg-[#101013] px-4 pb-[calc(var(--vanta-visible-safe-bottom,var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom)))+12px)] pt-3 text-white shadow-xl")}
            >
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/20" />
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">{sheetTitle(sheet)}</h2>
                <button type="button" onClick={() => setSheet('none')} aria-label="Close panel" className="grid h-11 w-11 place-items-center rounded-full bg-white/[0.06] text-white/70 hover:bg-white/[0.12]">
                  <X size={15} />
                </button>
              </div>

              {sheet === 'chat' && (
                <HostLiveChatHistory lines={chatLines.map(line => ({ id: line.id, body: line.kind === 'system'
                  ? <span className="text-white/60">{line.message}</span>
                  : <><b className="text-theme-accent-light">{line.user?.username || 'Viewer'}: </b><span className="text-white/90">{renderTextWithLinks(line.message, 'linkify', { mentions: true, hashtags: true })}</span></> }))} />
              )}
              {sheet === 'settings' && (
                <div className="mt-3 space-y-1.5">
                  <SettingRow
                    icon={isLiveRoom ? (lk.isCameraOn ? <Camera size={16} /> : <CameraOff size={16} />) : (cam.isVideoOn ? <Camera size={16} /> : <CameraOff size={16} />)}
                    label="Camera"
                    value={isLiveRoom ? (lk.isCameraOn ? 'On' : 'Off') : (cam.isVideoOn ? 'On' : 'Off')}
                    onToggle={isLiveRoom ? () => void lk.toggleCamera() : () => cam.toggleVideo()}
                    active={isLiveRoom ? lk.isCameraOn : cam.isVideoOn}
                  />
                  <SettingRow
                    icon={isLiveRoom ? (lk.isMicrophoneOn ? <Mic size={16} /> : <MicOff size={16} />) : (cam.isAudioOn ? <Mic size={16} /> : <MicOff size={16} />)}
                    label="Microphone"
                    value={isLiveRoom ? (lk.isMicrophoneOn ? 'On' : 'Off') : (cam.isAudioOn ? 'On' : 'Off')}
                    onToggle={isLiveRoom ? () => void lk.toggleMicrophone() : async () => { if (!cam.getStream()?.getAudioTracks().length) { try { await cam.addMicrophone(); } catch { return; } } cam.toggleAudio(); }}
                    active={isLiveRoom ? lk.isMicrophoneOn : cam.isAudioOn}
                  />
                  {!isLiveRoom && <SettingRow icon={<RepeatIc size={16} />} label="Camera flip" value={cam.isFrontCamera ? 'Front' : 'Back'} onToggle={() => void cam.flipCamera()} active={!cam.isFrontCamera} />}

                  {/*
                    Real capture-quality preset — re-acquires the camera at the
                    requested resolution before broadcast (graceful fallback).
                    During the live the published bitstream is already running,
                    so it applies to the next session instead.
                  */}
                  <div className="flex items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5">
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-white/70"><SlidersHorizontal size={16} /></span>
                    <span className="flex-1 text-left">
                      <span className="block text-sm font-semibold">Video quality</span>
                      {isLiveRoom && <span className="block text-[10px] text-white/40">Applied when you go live</span>}
                    </span>
                    <div className="flex items-center gap-1">
                      {QUALITY_PRESETS.map((q) => {
                        const selected = cam.videoQuality === q.id;
                        return (
                          <button
                            key={q.id}
                            type="button"
                            disabled={!cam.isVideoOn || isLiveRoom}
                            onClick={() => { void cam.setVideoQuality(q.id); }}
                            aria-pressed={selected}
                            className={cn('rounded-full px-2.5 py-1 text-[10px] font-bold transition active:scale-95 disabled:opacity-40',
                              selected ? 'bg-theme-accent-classic text-black' : 'bg-white/[0.06] text-white/60 hover:bg-white/[0.12]')}
                          >
                            {q.id === 'auto' ? 'Auto' : q.id}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {cam.captureInfo && (
                    <p className="px-1 text-[10px] text-white/40">Capturing at {cam.captureInfo}</p>
                  )}

                  <SettingRow
                    icon={<Gift size={16} />}
                    label="Enable gifts"
                    value={allowGifts ? 'On' : 'Off'}
                    onToggle={() => updateAllowGifts(!allowGifts)}
                    active={allowGifts}
                  />
                  <SettingRow
                    icon={<Users size={16} />}
                    label="Allow guests"
                    value={allowGuests ? 'On' : 'Off'}
                    onToggle={() => updateAllowGuests(!allowGuests)}
                    active={allowGuests}
                  />
                  <button type="button" onClick={() => setSheet('guest-settings')} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-left text-sm transition hover:bg-white/[0.07]">
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-theme-accent-classic/10 text-theme-accent-light"><Users size={16} /></span>
                    <span className="flex-1"><span className="block font-semibold">Guest settings</span><span className="block text-[10px] text-white/40">Stage capacity and guest requests</span></span>
                    <ChevronRight size={15} className="text-white/40" />
                  </button>

                  {/* Chat moderation — only meaningful while the stream is live */}
                  {isLiveRoom && (
                    <div className="mt-1 border-t border-white/[0.08] pt-2">
                      <p className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/40">
                        <Shield size={12} /> Chat moderation
                      </p>
                      <div className="space-y-1.5">
                        <SettingRow
                          icon={<Ban size={16} />}
                          label="Pause chat"
                          value={chatPaused ? 'Paused' : 'Live'}
                          onToggle={hostToggleChatPause}
                          active={chatPaused}
                        />
                        <SettingRow
                          icon={<Timer size={16} />}
                          label="Slow mode"
                          value={slowMode ? 'On' : 'Off'}
                          onToggle={() => hostSetSlowMode(slowMode ? 0 : 5)}
                          active={slowMode}
                        />
                        <button type="button" onClick={hostClearChat} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-sm text-white/90 transition active:scale-[0.99] hover:bg-white/[0.08]">
                          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-white/70"><Trash2 size={16} /></span>
                          <span className="flex-1 text-left text-sm font-semibold">Clear chat</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {sheet === 'guest-settings' && (
                <div className="mt-3 space-y-3 pb-2">
                  <div className="rounded-2xl border border-white/[0.08] bg-white/[0.035] p-3">
                    <div className="flex items-start gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-theme-accent-classic/15 text-theme-accent-light"><Users size={18} /></span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-white">Guest stage</p>
                        <p className="mt-1 text-xs leading-relaxed text-white/50">Let viewers request to join your live. You stay in control and approve each guest before they enter the stage.</p>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between rounded-xl bg-black/20 px-3 py-2.5">
                      <div><p className="text-sm font-semibold text-white">Allow guest requests</p><p className="mt-0.5 text-[10px] text-white/45">{allowGuests ? 'Viewers can request to join' : 'New guest requests are disabled'}</p></div>
                      <button type="button" role="switch" aria-checked={allowGuests} onClick={() => updateAllowGuests(!allowGuests)} className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', allowGuests ? 'bg-theme-accent-classic' : 'bg-white/20')}>
                        <span data-vanta-toggle-thumb className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform', allowGuests ? 'translate-x-[22px]' : 'translate-x-0.5')} />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.035] p-3"><p className="text-[10px] font-semibold uppercase tracking-wider text-white/40">Guests on stage</p><p className="mt-1 text-xl font-bold text-white tabular-nums">{guestStage.guestCount}<span className="text-sm font-medium text-white/35"> / {guestStage.guestLimit}</span></p></div>
                    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.035] p-3"><p className="text-[10px] font-semibold uppercase tracking-wider text-white/40">Requests waiting</p><p className="mt-1 text-xl font-bold text-white tabular-nums">{guestStage.pending.length}</p></div>
                  </div>
                  <p className="px-1 text-[11px] leading-relaxed text-white/40">The stage limit is enforced by the live service. Guest audio and video use the existing live connection; no separate stream is created.</p>
                  <button type="button" onClick={() => setSheet('guests')} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-theme-accent-classic px-4 py-3 text-sm font-extrabold text-black transition active:scale-[0.99]"><Users size={16} /> Manage guests and requests</button>
                </div>
              )}

              {sheet === 'category' && (
                <div className="mt-3 grid max-h-[52vh] grid-cols-2 gap-2 overflow-y-auto pb-2">
                  {categories.map((cat) => {
                    const selected = category === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => { setCategory(cat); setSheet('none'); }}
                        aria-pressed={selected}
                        className={cn('flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-sm font-semibold transition active:scale-[0.98]',
                          selected ? 'border-theme-accent-classic/70 bg-theme-accent-classic/15 text-theme-accent-light' : 'border-white/[0.08] bg-white/[0.04] text-white/80 hover:bg-white/[0.08]')}
                      >
                        <LayoutGrid size={14} className={selected ? 'text-theme-accent-light' : 'text-white/35'} />
                        <span className="truncate">{cat}</span>
                        {selected && <Check size={14} className="ml-auto text-theme-accent-light" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {sheet === 'guests' && (
                <div className="mt-3 space-y-3 pb-2">
                  <button type="button" onClick={() => setSheet('guest-settings')} className="flex w-full items-center gap-3 rounded-2xl border border-theme-accent-classic/25 bg-theme-accent-classic/[0.08] px-3 py-3 text-left transition hover:bg-theme-accent-classic/[0.12]">
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-theme-accent-classic/15 text-theme-accent-light"><Settings size={16} /></span>
                    <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-white">Guest settings</span><span className="block text-[11px] text-white/45">Control who can join your stage</span></span>
                    <ChevronRight size={15} className="text-white/40" />
                  </button>
                  <div>
                    <p className="mb-1.5 flex items-center justify-between px-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/40">
                      <span>Guest slots</span>
                      <span>{guestStage.guestCount}/{guestStage.guestLimit}</span>
                    </p>
                    {guestStage.guests.length === 0 ? (
                      <p className="rounded-2xl border border-dashed border-white/[0.1] px-3 py-4 text-center text-xs text-white/40">No guests on stage yet.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {guestStage.guests.map((g) => (
                          <div key={g.id} className="flex items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2">
                            <Avatar userId={g.id} name={g.fullName || g.username} src={g.avatar} alt={g.username} size="sm" />
                            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-white/90">@{g.username}</span><span className="block text-[11px] text-white/50">{stageGuests.some(p => p.id === g.id) ? "On stage" : "Connecting"}</span></span>
                            <button
                              type="button"
                              onClick={() => removeGuest(g.id)}
                              aria-label={`Remove ${g.username} from stage`}
                              className="inline-flex items-center gap-1 rounded-full border border-rose-400/30 bg-rose-500/10 px-2.5 py-1 text-[10px] font-bold text-rose-300 transition active:scale-95"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {guestStage.pending.length > 0 && (
                    <div>
                      <p className="mb-1.5 px-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/40">Waiting to join</p>
                      <div className="space-y-1.5">
                        {guestStage.pending.map((g) => (
                          <div key={g.id} className="flex items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2">
                            <Avatar userId={g.id} name={g.fullName || g.username} src={g.avatar} alt={g.username} size="sm" />
                            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white/90">@{g.username}</span>
                            <button
                              type="button"
                              onClick={() => respondGuest(g.id, true)}
                              aria-label={`Accept ${g.username}`}
                              className="inline-flex items-center gap-1 rounded-full bg-theme-accent-classic px-2.5 py-1 text-[10px] font-extrabold text-black transition active:scale-95"
                            >
                              <Check size={11} strokeWidth={3} /> Accept
                            </button>
                            <button
                              type="button"
                              onClick={() => respondGuest(g.id, false)}
                              aria-label={`Decline ${g.username}`}
                              className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[10px] font-bold text-white/70 transition active:scale-95"
                            >
                              Decline
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {allowGuests && guestStage.guestCount < guestStage.guestLimit && (
                    <div>
                      <p className="mb-1.5 px-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/40">Invite viewers</p>
                      <button type="button" className="mb-2 text-xs font-semibold text-theme-accent-light" onClick={() => hostSocketRef.current?.emit('guest_invite_candidates', { streamId: streamIdRef.current })}>Refresh viewers</button>
                      {inviteCandidates.filter(g => !guestStage.guests.some(p => p.id === g.id)).map(g => (
                        <div key={g.id} className="mb-1.5 flex items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2">
                          <Avatar userId={g.id} name={g.fullName || g.username} src={g.avatar} alt={g.username} size="sm" />
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white/90">@{g.username}</span>
                          <button type="button" disabled={inviteSending.includes(g.id)} onClick={() => void inviteGuest(g.id)} className="min-h-11 shrink-0 rounded-full bg-theme-accent-classic px-4 text-xs font-bold text-black disabled:opacity-50">{inviteSending.includes(g.id) ? "Sending…" : "Invite"}</button>
                        </div>
                      ))}
                    </div>
                  )}
                  {!allowGuests && (
                    <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-[11px] text-amber-300">Guests are currently turned off for this live.</p>
                  )}
                </div>
              )}

              {sheet === 'goal' && (
                <div className="mt-3 space-y-1.5">
                  {([
                    { id: 'followers', label: 'Followers', sub: '+100 followers during this live' },
                    { id: 'gifts', label: 'Gifts', sub: '+500 VANTA Coins from gifts' },
                    { id: 'duration', label: 'Watch time', sub: 'Keep fans watching 30 min' },
                    { id: 'none', label: 'No goal', sub: 'Go live without a goal' },
                  ] as { id: GoalChoice; label: string; sub: string }[]).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setGoal(g.id)}
                      className={cn('flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition', goal === g.id ? 'border-theme-accent-classic/70 bg-theme-accent-classic/10' : 'border-white/[0.06] bg-white/[0.04]')}
                    >
                      <Trophy size={16} className={goal === g.id ? 'text-theme-accent-light' : 'text-white/40'} />
                      <span className="flex-1">
                        <span className="block text-sm font-semibold">{g.label}</span>
                        <span className="block text-[11px] text-white/50">{g.sub}</span>
                      </span>
                      {goal === g.id && <Check size={16} className="text-theme-accent-light" />}
                    </button>
                  ))}
                </div>
              )}

              {sheet === 'more' && (
                <div className="mt-3 space-y-1.5">
                  {!isLiveRoom && <MoreRow icon={<RepeatIc size={16} />} label="Flip camera" onPress={() => void cam.flipCamera()} />}
                  <MoreRow
                    icon={isLiveRoom ? (lk.isMicrophoneOn ? <MicOff size={16} /> : <Mic size={16} />) : (cam.isAudioOn ? <MicOff size={16} /> : <Mic size={16} />)}
                    label={isLiveRoom ? (lk.isMicrophoneOn ? 'Mute microphone' : 'Unmute microphone') : (cam.isAudioOn ? 'Mute microphone' : 'Unmute microphone')}
                    onPress={isLiveRoom ? () => void lk.toggleMicrophone() : () => void cam.toggleAudio()}
                  />
                  <MoreRow
                    icon={isLiveRoom ? (lk.isCameraOn ? <CameraOff size={16} /> : <Camera size={16} />) : (cam.isVideoOn ? <CameraOff size={16} /> : <Camera size={16} />)}
                    label={isLiveRoom ? (lk.isCameraOn ? 'Turn camera off' : 'Turn camera on') : (cam.isVideoOn ? 'Turn camera off' : 'Turn camera on')}
                    onPress={isLiveRoom ? () => void lk.toggleCamera() : () => cam.toggleVideo()}
                  />
                  {isLiveRoom && (
                    <>
                      <MoreRow icon={<Share2 size={16} />} label="Share live" onPress={() => void shareLive()} />
                      <button type="button" onClick={endLiveRef.current} className="flex w-full items-center gap-3 rounded-2xl bg-rose-500/10 px-3 py-2.5 text-sm font-bold text-rose-300">
                        <X size={16} /> End live<span className="ml-auto text-xs font-medium text-rose-300/60">Tap to stop</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </main>
    </MotionConfig>
  );
}
/* -------------------------------------------------------------------------
 * Small presentational helpers (defined after the page component; function
 * declarations are hoisted, so the light component tree above can use them).
 * ------------------------------------------------------------------------- */
function sheetTitle(id: SheetId): string {
  switch (id) {
    case 'settings': return 'Live settings';
    case 'category': return 'Choose a category';
    case 'guests': return 'Guests';
    case 'chat': return 'Live chat';
    case 'guest-settings': return 'Guest settings';
    case 'goal': return 'Set a LIVE goal';
    case 'more': return 'More options';
    default: return '';
  }
}

function CameraControl({ onPress, label, active, children }: { onPress: () => void; label: string; active?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onPress}
      aria-label={label}
      className={cn(
        'flex flex-col items-center gap-1 transition active:scale-95',
      )}
    >
      <span className={cn(
        'grid h-11 w-11 place-items-center rounded-full border shadow-lg',
        active ? 'border-theme-accent-classic/70 bg-theme-accent-classic/30 text-theme-accent-light' : 'border-white/20 bg-black/45 text-white/95 hover:bg-black/65',
      )}>
        {children}
      </span>
      <span className="text-[9px] font-semibold uppercase tracking-wide text-white/80 drop-shadow">{label}</span>
    </button>
  );
}

function BottomNavTab({ active, label, onClick, children }: { active?: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex h-9 flex-col items-center justify-center gap-0.5 rounded-xl px-4 text-[10px] font-bold uppercase tracking-widest transition active:scale-95',
        active ? 'text-theme-accent-light' : 'text-white/55 hover:text-white/80',
      )}
    >
      {children}
      <span>{label}</span>
    </button>
  );
}

/** Tiny engagement/fan gauge that mirrors the LIVE reference look. */
function EngineIcon({ badge }: { badge: number }) {
  return (
    <svg width="26" height="14" viewBox="0 0 26 14" fill="none" aria-hidden>
      <rect x="0.5" y="0.5" width="25" height="13" rx="6.5" fill="rgba(0,0,0,0.45)" stroke="rgba(255,255,255,0.25)" />
      <g className="animate-pulse">
        <rect x="3" y="7" width="5" height="4" rx="1" fill="rgb(var(--theme-accent-light-rgb))" />
        <rect x="9" y="5" width="5" height="6" rx="1" fill="rgb(var(--theme-accent-classic-rgb))" />
        <rect x="15" y="3.5" width="5" height="7.5" rx="1" fill="rgb(var(--theme-accent-light-rgb))" />
        <rect x="21" y="4.5" width="2.5" height="6.5" rx="1" fill="rgb(var(--theme-accent-classic-rgb))" opacity="0.7" />
      </g>
    </svg>
  );
}

function EllipsisH() { return <Ellipsis size={18} />; }
function FlipIc({ size = 18 }: { size?: number } = {}) { return <FlipVertical2 size={size} />; }
function RepeatIc({ size = 18 }: { size?: number }) { return <Repeat2 size={size} />; }
function SendIc() { return <Send size={15} />; }
function LanguagesIc({ size = 16 }: { size?: number }) { return <Languages size={size} />; }

function LiveAction({ onPress, label, badge, active, children }: { onPress: () => void; label: string; badge?: number; active?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={onPress}
        aria-label={label}
        aria-pressed={active}
        className={cn(
          'relative grid h-11 w-11 place-items-center rounded-full border transition-colors focus-visible:outline focus-visible:outline-theme-accent-classic',
          active
            ? 'border-theme-accent-classic/80 bg-black/80 text-theme-accent-light'
            : 'border-white/15 bg-black/65 text-white/90 hover:bg-black/80',
        )}
      >
        {children}
        {!!badge && badge > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-[18px] place-items-center rounded-full bg-theme-accent-classic px-1 text-[9px] font-extrabold text-black tabular-nums">
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </button>
      <span className={cn('text-[9px] font-semibold uppercase tracking-wide drop-shadow', active ? 'text-theme-accent-light' : 'text-white/75')}>{label}</span>
    </div>
  );
}

function SummaryCell({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 rounded-2xl border border-white/[0.07] bg-white/[0.045] px-2 py-3 text-center">
      <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-white/50">{icon}{label}</span>
      <span className="text-base font-extrabold tabular-nums text-white">{value}</span>
    </div>
  );
}

function SettingRow({ icon, label, value, onToggle, active }: { icon: React.ReactNode; label: string; value: string; onToggle: () => void; active?: boolean }) {
  return (
    <button type="button" onClick={onToggle} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-sm text-white/90 transition active:scale-[0.99]">
      <span className={cn('grid h-9 w-9 place-items-center rounded-full', active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/[0.06] text-white/70')}>{icon}</span>
      <span className="flex-1 text-left text-sm font-semibold">{label}</span>
      <span className="text-[11px] font-bold text-white/45">{value}</span>
    </button>
  );
}

function MoreRow({ icon, label, onPress }: { icon: React.ReactNode; label: string; onPress: () => void }) {
  return (
    <button type="button" onClick={onPress} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-sm text-white/90 transition active:scale-[0.99] hover:bg-white/[0.08]">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-white/70">{icon}</span>
      <span className="flex-1 text-left text-sm font-semibold">{label}</span>
    </button>
  );
}
