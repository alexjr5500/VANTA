'use client';


import { blockSuspendedAction } from '@/lib/suspensionActions';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { apiPost } from '@/lib/apiClient';
import { API_BASE_URL, authHeaders } from '@/lib/api';
import type { AuthUser } from '@/lib/authApi';
import { applyContinuousAutofocus, pickPrimaryCamera, pickVideoConstraints } from '@/lib/cameraCapture';
import { getUserMediaWithFallback } from '@/lib/captureWithFallback';

// ============================================================================
// VANTA private 1-to-1 voice/video calling
// ============================================================================
// The WebRTC PeerConnection is established directly between the two browsers.
// Socket.IO is used purely for signaling (offer/answer/ICE) and call control,
// relayed through the existing chat socket backend. The server verifies that
// the conversation is a PRIVATE direct chat, so groups/channels can never be
// called.
//
// ---------------------------------------------------------------------------
// No-audio / one-way-audio debugging (production diagnostics behind a flag):
// Every state machine transition relevant to media transport is logged with
// `[vanta-call]` when `window.__VANTA_DEBUG = true` is set in the console.
// Verbose per-transition logs are additionally emitted in development builds.
// ---------------------------------------------------------------------------

export type CallType = 'voice' | 'video';
export type CallStatus = 'idle' | 'outgoing' | 'ringing' | 'incoming' | 'connecting' | 'active' | 'ended';

export interface IncomingCallPayload {
  callId: string;
  conversationId: string;
  type: CallType;
  from: string;
  fromName: string;
  avatar?: string | null;
  signal: RTCSessionDescriptionInit;
}

export interface CallSignalPayload {
  callId: string;
  conversationId: string;
  data: RTCSessionDescriptionInit | RTCIceCandidateInit;
  from: string;
}

interface UseChatCallsOptions {
  socket: Socket | null;
  token: string | null;
  currentUser: AuthUser | null;
  activeConversationId: string | null;
  isDirect: boolean;
  peerPartnerId?: string;
  peerName?: string;
  peerAvatar?: string;
}

export interface CallAnswerIntent {
  callId: string;
  conversationId: string;
  callerId: string;
  callType: CallType;
  callerName?: string;
}

export interface VideoUpgradePrompt {
  requestId: string | null;
  direction: 'incoming' | 'outgoing';
  responding: boolean;
}

export interface UseChatCallsReturn {
  status: CallStatus;
  reconnecting: boolean;
  callType: CallType;
  peerId: string | null;
  peerName: string;
  peerAvatar: string | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  isMicOn: boolean;
  isCamOn: boolean;
  /** True when the active video track comes from the front (selfie) camera. */
  isFrontCamera: boolean;
  durationSeconds: number;
  error: string | null;
  permissionError: string | null;
  endedReason: string | null;
  startCall: (type: CallType) => Promise<void>;
  acceptCall: () => Promise<void>;
  /**
   * Answer a call from a cold start (push "Answer" on a terminated app). Fetches
   * and validates the call server-side, rebuilds the PeerConnection from the
   * stored offer + buffered ICE, and replies with the SDP answer.
   */
  answerCallFromPush: (intent: CallAnswerIntent) => Promise<{ ok: boolean; reason?: string }>;
  declineCall: () => void;
  endCall: () => void;
  cancelCall: () => void;
  toggleMicrophone: () => void;
  toggleCamera: () => void;
  videoUpgradePrompt: VideoUpgradePrompt | null;
  videoUpgradeFeedback: string | null;
  requestVideoUpgrade: () => void;
  resolveVideoUpgrade: (decision: 'accept' | 'decline' | 'cancel') => void;
  /**
   * Enable this participant's camera only in a mutually authorized VIDEO call.
   * A voice call must first complete the explicit video upgrade handshake.
   * Returns true when the camera is now sending.
   */
  enableVideo: () => Promise<boolean>;
  /**
   * Stop only this participant's camera. The other camera and audio are unaffected.
   */
  disableVideo: () => Promise<boolean>;
  /** Swap the video camera mid-call (front <-> rear) without renegotiation. */
  flipCamera: () => Promise<boolean>;
}

const RTC_CONFIG_DEFAULTS: RTCConfiguration = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ],
};

// Short-lived, session-scoped configuration; never retain another account's
// relay credentials or permanently cache a temporary STUN fallback.
let rtcConfigSession: string | undefined;
let rtcConfigCache: RTCConfiguration | null = null;
let rtcConfigExpires = 0;
let rtcConfigRequest: Promise<RTCConfiguration> | null = null;

async function loadRtcConfig(token?: string | null): Promise<RTCConfiguration> {
  if (!token) return RTC_CONFIG_DEFAULTS;
  if (rtcConfigSession !== token) {
    rtcConfigSession = token;
    rtcConfigCache = null;
    rtcConfigExpires = 0;
    rtcConfigRequest = null;
  }
  if (rtcConfigCache && Date.now() < rtcConfigExpires) return rtcConfigCache;
  if (rtcConfigRequest) return rtcConfigRequest;
  const request = async (): Promise<RTCConfiguration> => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 2500);
    try {
      const response = await fetch(`${API_BASE_URL}/api/rtc/ice-config`, {
        signal: controller.signal,
        headers: { Accept: 'application/json', ...authHeaders(token) },
        cache: 'no-store',
      });
      if (response.ok) {
        const data = (await response.json()) as { iceServers?: RTCIceServer[] };
        const valid = (Array.isArray(data?.iceServers) ? data.iceServers : []).filter(server => {
          if (!server || typeof server !== 'object') return false;
          const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
          return urls.length > 0 && urls.every(url => typeof url === 'string' && /^(stun|stuns|turn|turns):[^\s]+$/i.test(url));
        });
        if (valid.length > 0) {
          if (rtcConfigSession !== token) return RTC_CONFIG_DEFAULTS;
          const config: RTCConfiguration = { iceServers: valid };
          rtcConfigCache = config;
          rtcConfigExpires = Date.now() + 60_000;
          diag('ICE servers loaded from backend', valid.length);
          return config;
        }
      }
    } catch {
      // Backend unreachable / timeout — fallback only briefly.
    } finally { window.clearTimeout(timeout); }
    if (rtcConfigSession === token) {
      rtcConfigCache = RTC_CONFIG_DEFAULTS;
      rtcConfigExpires = Date.now() + 10_000;
    }
    return RTC_CONFIG_DEFAULTS;
  };
  const pending = request();
  rtcConfigRequest = pending;
  try { return await pending; }
  finally { if (rtcConfigRequest === pending) rtcConfigRequest = null; }
}

const isDebug = (): boolean =>
  typeof window !== 'undefined' &&
  Boolean((window as unknown as { __VANTA_DEBUG?: boolean }).__VANTA_DEBUG);

/** Structured WebRTC diagnostics (no end-user-visible data). */
function diag(...args: unknown[]): void {
  if (isDebug() || process.env.NODE_ENV === 'development') {
    // eslint-disable-next-line no-console
    console.info('[vanta-call]', ...args);
  }
}

const RING_TIMEOUT_MS = 45_000;

const makeCallId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `vanta-call-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Best-effort push coordination with the VANTA service worker:
 *  - 'vanta-call-handled' tells the SW this page already surfaced an incoming
 *    call via the realtime socket, so it should not show a duplicate OS
 *    notification.
 *  - 'vanta-dismiss-call' asks the SW to close a visible incoming-call
 *    notification (declined / answered elsewhere / ended).
 */
function postToServiceWorker(message: Record<string, unknown>): void {
  try {
    navigator.serviceWorker.controller?.postMessage(message);
  } catch {
    // ignore
  }
  try {
    void navigator.serviceWorker.ready.then((registration) => {
      registration?.active?.postMessage?.(message);
    }).catch(() => undefined);
  } catch {
    // ignore
  }
}

const readPermissionError = (error: unknown): string => {
  const name = error instanceof DOMException ? error.name : (error as any)?.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return typeof navigator !== 'undefined' && navigator.userAgent.includes('VANTAAndroid')
      ? 'Allow Microphone and Camera for VANTA in Android Settings → Apps → VANTA → Permissions, then retry the call.'
      : 'Microphone/camera access was blocked. Allow access in your browser settings to use calling.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone or camera was found on this device.';
  }
  if (name === 'NotReadableError') {
    return 'Your microphone or camera is in use by another application.';
  }
  return error instanceof Error ? error.message : 'Could not access your microphone or camera.';
};

/**
 * A looping "ringback" tone (the sound the CALLER hears while waiting for the
 * callee to answer), synthesized with the Web Audio API so no audio asset is
 * required. It plays a classic 1s-on / 2s-off ring cadence and keeps looping
 * until stop() is called.
 */
class RingbackTone {
  private ctx: AudioContext | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;

  start() {
    if (this.ctx) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;
      // The call was started from a user gesture, but resume() makes the audio
      // context robust across browsers that start contexts suspended.
      void ctx.resume().catch(() => undefined);

      const master = ctx.createGain();
      master.gain.value = 0.18;
      master.connect(ctx.destination);

      const playRing = () => {
        if (!this.ctx) return;
        const now = this.ctx.currentTime;
        for (const freq of [425, 480]) {
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = freq;
          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.exponentialRampToValueAtTime(0.25, now + 0.02);
          gain.gain.setValueAtTime(0.25, now + 0.9);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.0);
          osc.connect(gain);
          gain.connect(master);
          osc.start(now);
          osc.stop(now + 1.0);
        }
      };

      playRing();
      this.interval = setInterval(playRing, 3000);
    } catch {
      this.stop();
    }
  }

  stop() {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        // ignore
      }
      this.ctx = null;
    }
  }
}

export function useChatCalls(options: UseChatCallsOptions): UseChatCallsReturn {
  const { socket, token, currentUser, activeConversationId, isDirect, peerPartnerId, peerName, peerAvatar } = options;

  const [status, setStatus] = useState<CallStatus>('idle');
  const [reconnecting, setReconnecting] = useState(false);
  const disconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [callType, setCallType] = useState<CallType>('voice');
  const [peerId, setPeerId] = useState<string | null>(null);
  const [peerLabel, setPeerLabel] = useState('');
  const [peerAvatarUrl, setPeerAvatarUrl] = useState<string | null>(null);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCamOn, setIsCamOn] = useState(true);
  const [isFrontCamera, setIsFrontCamera] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [endedReason, setEndedReason] = useState<string | null>(null);
  const [videoUpgradePrompt, setVideoUpgradePrompt] = useState<VideoUpgradePrompt | null>(null);
  const [videoUpgradeFeedback, setVideoUpgradeFeedback] = useState<string | null>(null);
  const upgradeRef = useRef<VideoUpgradePrompt | null>(null);
  const upgradeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const acceptedUpgradeRef = useRef<string | null>(null);
  const updateUpgrade = useCallback((prompt: VideoUpgradePrompt | null) => {
    upgradeRef.current = prompt;
    setVideoUpgradePrompt(prompt);
    if (upgradeTimerRef.current) clearTimeout(upgradeTimerRef.current);
    upgradeTimerRef.current = null;
    if (!prompt) acceptedUpgradeRef.current = null;
    else upgradeTimerRef.current = setTimeout(() => {
      upgradeRef.current = null;
      acceptedUpgradeRef.current = null;
      setVideoUpgradePrompt(null);
      setVideoUpgradeFeedback('Video request expired. Voice call continues.');
    }, prompt.requestId ? 30_000 : 8_000);
  }, []);

  // Refs hold mutable call state so socket callbacks never read stale values.
  const statusRef = useRef<CallStatus>('idle');
  const sessionRef = useRef<{
    callId: string;
    conversationId: string;
    type: CallType;
    peerId: string;   // the OTHER participant
    callerId: string; // the call initiator
  } | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const mediaSetupRef = useRef<symbol | null>(null);
  const answerInFlightRef = useRef<RTCPeerConnection | null>(null);
  const cameraOperationRef = useRef<symbol | null>(null);
  const renegotiatingRef = useRef<RTCPeerConnection | null>(null);
  const videoAnswerRef = useRef<{ pc: RTCPeerConnection; finish: (ok: boolean) => void } | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  // The caller's ICE gathering can begin before the initial call offer has
  // reached the backend. Queue candidates until call:user is emitted so the
  // server has created the CallSession before it tries to persist them.
  const pendingLocalCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const callSignalingReadyRef = useRef(false);
  const incomingOfferRef = useRef<RTCSessionDescriptionInit | null>(null);
  const activeAtRef = useRef(0);
  const ringingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const incomingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ringbackRef = useRef<RingbackTone | null>(null);
  const loggedRef = useRef(false);
  const tokenRef = useRef(token);
  const userRef = useRef(currentUser);
  const socketRef = useRef(socket);

  tokenRef.current = token;
  userRef.current = currentUser;
  socketRef.current = socket;

  const updateStatus = useCallback((next: CallStatus) => {
    const prev = statusRef.current;
    statusRef.current = next;
    setStatus(next);
    // The ringback tone must stop the moment the call stops ringing: when the
    // callee answers, declines, cancels, when the timeout fires, or on hangup.
    // It is only heard by the CALLER while waiting for an answer; the callee's
    // incoming-call ringtone is played by the global IncomingCallBanner.
    if (
      (prev === 'outgoing' || prev === 'ringing' || prev === 'incoming') &&
      next !== 'outgoing' && next !== 'ringing' && next !== 'incoming'
    ) {
      ringbackRef.current?.stop();
    }
  }, []);

  // A periodic timer shows elapsed time while a call is active.
  useEffect(() => {
    if (status !== 'active') return;
    const started = activeAtRef.current || Date.now();
    activeAtRef.current = started;
    setDurationSeconds(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    const interval = setInterval(() => {
      setDurationSeconds(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    }, 1000);
    return () => clearInterval(interval);
  }, [status]);

const logCall = useCallback(
    async (callStatus: 'MISSED' | 'DECLINED' | 'ENDED' | 'CANCELLED', duration: number) => {
      const session = sessionRef.current;
      const currentToken = tokenRef.current;
      if (!session || !currentToken || loggedRef.current) return;
      loggedRef.current = true;
      try {
        await apiPost<any>(`/api/messages/${session.conversationId}/call`, {
          callId: session.callId,
          callType: session.type.toUpperCase(),
          status: callStatus,
          durationSeconds: duration,
          callerId: session.callerId,
        }, currentToken);
      } catch {
        // Call history is best-effort; never fail the call flow because of it.
      }
    },
    []
  );

  const teardownPeerConnection = useCallback(() => {
    updateUpgrade(null);
    setVideoUpgradeFeedback(null);
    mediaSetupRef.current = null;
    answerInFlightRef.current = null;
    cameraOperationRef.current = null;
    renegotiatingRef.current = null;
    videoAnswerRef.current?.finish(false);
    if (ringingTimerRef.current) {
      clearTimeout(ringingTimerRef.current);
      ringingTimerRef.current = null;
    }
    if (incomingTimerRef.current) {
      clearTimeout(incomingTimerRef.current);
      incomingTimerRef.current = null;
    }
    ringbackRef.current?.stop();
    if (disconnectTimerRef.current) clearTimeout(disconnectTimerRef.current);
    disconnectTimerRef.current = null;
    const closingPeer = pcRef.current;
    pcRef.current = null;
    try {
      if (closingPeer) {
        closingPeer.onconnectionstatechange = null;
        closingPeer.onicecandidate = null;
        closingPeer.ontrack = null;
        closingPeer.oniceconnectionstatechange = null;
        closingPeer.onsignalingstatechange = null;
        closingPeer.onicegatheringstatechange = null;
        closingPeer.close();
      }
    } catch {
      // ignore
    }
    pcRef.current = null;
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(track => track.stop());
    }
    localStreamRef.current = null;
    pendingCandidatesRef.current = [];
    pendingLocalCandidatesRef.current = [];
    callSignalingReadyRef.current = false;
    incomingOfferRef.current = null;
    activeAtRef.current = 0;
  }, [updateUpgrade]);

  const cleanupCall = useCallback(() => {
    teardownPeerConnection();
    sessionRef.current = null;
    setReconnecting(false);
    setLocalStream(null);
    setRemoteStream(null);
    setPeerId(null);
    setPeerLabel('');
    setPeerAvatarUrl(null);
    setDurationSeconds(0);
    setIsMicOn(true);
    setIsCamOn(true);
    setIsFrontCamera(true);
    setError(null);
    setPermissionError(null);
    setEndedReason(null);
    updateStatus('idle');
  }, [teardownPeerConnection, updateStatus]);

  // Bound a connecting call even if the browser never emits a failure event.
  useEffect(() => {
    if (status !== 'connecting') return;
    const session = sessionRef.current;
    if (!session) return;
    const timer = setTimeout(() => {
      if (sessionRef.current !== session || statusRef.current !== 'connecting') return;
      socketRef.current?.emit('call:end', { conversationId: session.conversationId, callId: session.callId, to: session.peerId });
      void logCall('ENDED', 0);
      teardownPeerConnection();
      setLocalStream(null); setRemoteStream(null);
      setEndedReason('Could not establish the call connection.');
      updateStatus('ended');
    }, 30000);
    return () => clearTimeout(timer);
  }, [status, logCall, teardownPeerConnection, updateStatus]);

  const attachPeerConnection = useCallback(async (stream: MediaStream): Promise<RTCPeerConnection> => {
    const session = sessionRef.current;
    const config = await loadRtcConfig(tokenRef.current);
    if (!session || sessionRef.current !== session || localStreamRef.current !== stream || statusRef.current === 'ended') {
      throw Error('Call setup cancelled');
    }
    const pc = new RTCPeerConnection(config);
    pcRef.current = pc;
    stream.getTracks().forEach(track => {
      pc.addTrack(track, stream);
      diag('local track added', track.kind, track.readyState);
    });

    pc.onicecandidate = (event) => {
      const socketNow = socketRef.current;
      const session = sessionRef.current;
      if (pcRef.current !== pc || !event.candidate || !socketNow || !session || statusRef.current === 'ended') return;
      const candidate = event.candidate.toJSON();
      if (!callSignalingReadyRef.current && session.callerId === userRef.current?.id) {
        pendingLocalCandidatesRef.current.push(candidate);
        diag('local ICE candidate queued until call session is created');
        return;
      }
      socketNow.emit('call:signal', {
        conversationId: session.conversationId,
        callId: session.callId,
        data: candidate,
        to: session.peerId,
      });
      diag('ICE candidate sent', event.candidate.candidate?.slice(0, 40));
    };

    pc.ontrack = (event) => {
      if (pcRef.current !== pc || !event.track || statusRef.current === 'ended') return;
      if (event.track.kind === 'video' && sessionRef.current?.type !== 'video') return;
      diag('remote track received', event.track.kind, event.track.readyState, event.streams?.length ?? 0);
      const merged = new MediaStream();
      if (event.streams && event.streams.length > 0) {
        event.streams[0].getTracks().forEach(track => { if ((track.kind !== 'video' || sessionRef.current?.type === 'video') && !merged.getTracks().includes(track)) merged.addTrack(track); });
      }
      if (!merged.getTracks().includes(event.track)) merged.addTrack(event.track);
      setRemoteStream((previous) => {
        if (pcRef.current !== pc) return previous;
        if (!previous) return merged;
        const combined = new MediaStream();
        [...previous.getTracks(), ...merged.getTracks()].forEach(track => {
          if (!combined.getTracks().includes(track)) combined.addTrack(track);
        });
        return combined;
      });
    };

    pc.onconnectionstatechange = () => {
      if (pcRef.current !== pc) return;
      const state = pc.connectionState;
      diag('connectionState', state, { callId: sessionRef.current?.callId, ice: pc.iceConnectionState });
      const clearDisconnect = () => {
        if (disconnectTimerRef.current) clearTimeout(disconnectTimerRef.current);
        disconnectTimerRef.current = null;
        setReconnecting(false);
      };
      const failConnection = () => {
        if (pcRef.current !== pc || !sessionRef.current || statusRef.current === 'ended') return;
        clearDisconnect();
        const session = sessionRef.current;
        const wasActive = statusRef.current === 'active' || statusRef.current === 'connecting';
        const duration = activeAtRef.current ? Math.max(0, Math.floor((Date.now() - activeAtRef.current) / 1000)) : 0;
        if (wasActive) {
          socketRef.current?.emit('call:end', { conversationId: session.conversationId, callId: session.callId, to: session.peerId });
          void logCall('ENDED', duration);
        } else {
          socketRef.current?.emit('call:cancel', { conversationId: session.conversationId, callId: session.callId, to: session.peerId });
          void logCall('CANCELLED', 0);
        }
        setError('The call connection was lost.');
        setEndedReason('Connection lost');
        teardownPeerConnection();
        setLocalStream(null);
        setRemoteStream(null);
        updateStatus('ended');
        setTimeout(() => { if (sessionRef.current?.callId === session.callId) cleanupCall(); }, 1500);
      };
      if (state === 'connected') {
        clearDisconnect();
        if (statusRef.current === 'connecting' || statusRef.current === 'active' || statusRef.current === 'outgoing' || statusRef.current === 'ringing') {
          if (!activeAtRef.current) activeAtRef.current = Date.now();
          updateStatus('active');
        }
      } else if (state === 'disconnected') {
        if (statusRef.current !== 'active' && statusRef.current !== 'connecting') return;
        setReconnecting(true);
        if (!disconnectTimerRef.current) disconnectTimerRef.current = setTimeout(failConnection, 15000);
      } else if (state === 'failed' || state === 'closed') {
        failConnection();
      }
    };

    pc.oniceconnectionstatechange = () => {
      diag('iceConnectionState', pc.iceConnectionState, { callId: sessionRef.current?.callId });
    };

    pc.onsignalingstatechange = () => {
      diag('signalingState', pc.signalingState, { callId: sessionRef.current?.callId });
    };

    pc.onicegatheringstatechange = () => {
      diag('iceGatheringState', pc.iceGatheringState, { callId: sessionRef.current?.callId });
    };

    return pc;
  }, [cleanupCall, logCall, teardownPeerConnection, updateStatus]);

  const flushPendingCandidates = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || pc.remoteDescription === null) return;
    const pending = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];
    for (const candidate of pending) {
      try {
        if (pcRef.current !== pc) return;
        await pc.addIceCandidate(candidate);
      } catch {
        // A candidate can race the remote description; ignore late arrivals.
      }
    }
  }, []);

const answerCallFromPush = useCallback(async (intent: CallAnswerIntent) => {
    const socketNow = socketRef.current;
    const userNow = userRef.current;
    const currentToken = tokenRef.current;
    if (!socketNow || !userNow || !currentToken) return { ok: false, reason: 'no-session' };
    if (statusRef.current !== 'idle' || mediaSetupRef.current) return { ok: false, reason: 'busy' };
    if (!intent.callId || !intent.conversationId || !intent.callerId) return { ok: false, reason: 'invalid' };

    const setup = Symbol('push-answer');
    mediaSetupRef.current = setup;
    const current = () => mediaSetupRef.current === setup && statusRef.current === 'idle' && userRef.current?.id === userNow.id && socketRef.current === socketNow;
    try {
    // Never trust the push payload: validate the call with the SERVER and fetch
    // the stored offer + buffered ICE candidates for the cold-start join.
    let sessionData: any = null;
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 8000);
      const response = await fetch(`${API_BASE_URL}/api/calls/${encodeURIComponent(intent.callId)}`, {
        headers: { Accept: 'application/json', ...authHeaders(currentToken) },
        signal: controller.signal,
      });
      window.clearTimeout(timeout);
      if (response.ok) {
        const body = (await response.json()) as any;
        if (body?.success && body?.call) sessionData = body.call;
      }
    } catch {
      // fall through → network/parse failure below
    }
    if (!sessionData || !sessionData.offerSdp) {
      return { ok: false, reason: sessionData ? 'unavailable' : 'network' };
    }
    if (sessionData.status !== 'RINGING' || sessionData.callId !== intent.callId ||
        sessionData.conversationId !== intent.conversationId || sessionData.callerId !== intent.callerId ||
        sessionData.calleeId !== userNow.id || sessionData.type !== intent.callType.toUpperCase()) return { ok: false, reason: 'unavailable' };

    if (!current()) return { ok: false, reason: 'busy' };
    let stream: MediaStream;
    try {
      const devices = intent.callType === 'video' ? await navigator.mediaDevices.enumerateDevices().catch(() => []) : [];
      const videoInputs = devices.filter((d): d is MediaDeviceInfo => d.kind === 'videoinput');
      const input = pickPrimaryCamera(videoInputs);
      const videoConstraints = pickVideoConstraints(input, { deviceId: input?.deviceId, preferFront: true });
      stream = await getUserMediaWithFallback({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: intent.callType === 'video' ? videoConstraints : false,
      });
    } catch (mediaError) {
      return { ok: false, reason: 'permission', message: readPermissionError(mediaError) };
    }

    if (!current()) {
      stream.getTracks().forEach(track => track.stop());
      return { ok: false, reason: 'busy' };
    }
    setError(null);
    setPermissionError(null);
    setEndedReason(null);
    loggedRef.current = false;
    sessionRef.current = {
      callId: intent.callId,
      conversationId: intent.conversationId,
      type: intent.callType,
      peerId: intent.callerId,
      callerId: intent.callerId,
    };
    localStreamRef.current = stream;
    setLocalStream(stream);
    setIsMicOn(true);
    setIsCamOn(intent.callType === 'video');
    setCallType(intent.callType);
    setPeerId(intent.callerId);
    setPeerLabel(intent.callerName || '');
    setPeerAvatarUrl(null);
    updateStatus('connecting');

    let pc: RTCPeerConnection;
    try {
      pc = await attachPeerConnection(stream);
      const offer = typeof sessionData.offerSdp === 'string' ? JSON.parse(sessionData.offerSdp) : sessionData.offerSdp;
      await pc.setRemoteDescription(offer);
    } catch (remoteError) {
      if (sessionRef.current?.callId === intent.callId && (statusRef.current as CallStatus) !== 'ended') cleanupCall();
      return { ok: false, reason: 'rtc' };
    }
    for (const candidate of sessionData.iceCandidates || []) {
      if (typeof candidate !== 'string') continue;
      try { await pc.addIceCandidate(JSON.parse(candidate)); } catch { /* late candidates re-emit live */ }
    }
    try {
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (sessionRef.current?.callId !== intent.callId || pcRef.current !== pc || (statusRef.current as CallStatus) === 'ended') return { ok: false, reason: 'unavailable' };
      socketRef.current?.emit('call:accept', {
        conversationId: intent.conversationId,
        callId: intent.callId,
        signal: pc.localDescription,
        to: intent.callerId,
      });
    } catch (answerError) {
      if (sessionRef.current?.callId === intent.callId && (statusRef.current as CallStatus) !== 'ended') cleanupCall();
      return { ok: false, reason: 'rtc' };
    }
    return { ok: true };
    } finally {
      if (mediaSetupRef.current === setup) mediaSetupRef.current = null;
    }
  }, [attachPeerConnection, cleanupCall, updateStatus]);

const startCall = useCallback(async (type: CallType) => {
    if (blockSuspendedAction()) return;
    const socketNow = socketRef.current;
    const userNow = userRef.current;
    if (!socketNow || !userNow || !activeConversationId || !isDirect) return;
    if (statusRef.current !== 'idle' || mediaSetupRef.current) return;

    const targetPeerId = peerPartnerId;
    if (!targetPeerId) {
      setError('This conversation has no callable recipient.');
      updateStatus('idle');
      return;
    }

    setError(null);
    setPermissionError(null);

    const setup = Symbol('outgoing-call');
    mediaSetupRef.current = setup;
    let stream: MediaStream;
    try {
      const devices = type === 'video'
        ? await navigator.mediaDevices.enumerateDevices().catch(() => [])
        : [];
      const videoInputs = devices.filter((d): d is MediaDeviceInfo => d.kind === 'videoinput');
      const input = pickPrimaryCamera(videoInputs);
      const videoConstraints = pickVideoConstraints(input, { deviceId: input?.deviceId, preferFront: true });
      stream = await getUserMediaWithFallback({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: type === 'video' ? videoConstraints : false,
      });
      if (type === 'video') await applyContinuousAutofocus(stream.getVideoTracks()[0]);
    } catch (mediaError) {
      if (mediaSetupRef.current !== setup) return;
      mediaSetupRef.current = null;
      const message = readPermissionError(mediaError);
      setPermissionError(message);
      setPeerLabel(peerName || '');
      setCallType(type);
      setEndedReason(message);
      updateStatus('ended');
      return;
    }

    if (mediaSetupRef.current !== setup || statusRef.current !== 'idle' || userRef.current?.id !== userNow.id || socketRef.current !== socketNow) {
      stream.getTracks().forEach(track => track.stop());
      if (mediaSetupRef.current === setup) mediaSetupRef.current = null;
      return;
    }
    mediaSetupRef.current = null;

    // Track which camera (front/rear) is active so the self-preview can mirror
    // the front-facing camera exactly once and stay natural on the rear camera.
    if (type === 'video') {
      const facing = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
      setIsFrontCamera(facing === 'user' || facing === 'front');
      diag('camera facing at call start', facing);
    }

    const callId = makeCallId();
    loggedRef.current = false;
    sessionRef.current = {
      callId,
      conversationId: activeConversationId,
      type,
      peerId: targetPeerId,
      callerId: userNow.id,
    };
    localStreamRef.current = stream;
    setLocalStream(stream);
    setIsMicOn(true);
    setIsCamOn(type === 'video');
    setCallType(type);
    setPeerId(targetPeerId);
    setPeerLabel(peerName || '');
    setPeerAvatarUrl(peerAvatar || null);
    setEndedReason(null);
    updateStatus('outgoing');
    // Start the ringback tone the caller hears while the callee is ringing.
    if (!ringbackRef.current) ringbackRef.current = new RingbackTone();
    ringbackRef.current.start();

    let pc: RTCPeerConnection;
    let offer: RTCSessionDescriptionInit;
    try {
      pc = await attachPeerConnection(stream);
      offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
    } catch {
      if (sessionRef.current?.callId !== callId || (statusRef.current as CallStatus) === 'ended') return;
      teardownPeerConnection();
      setLocalStream(null);
      setError('Could not start the call. Please try again.');
      setEndedReason('Could not start the call. Please try again.');
      updateStatus('ended');
      return;
    }

    if (sessionRef.current?.callId !== callId || pcRef.current !== pc || (statusRef.current as CallStatus) === 'ended') return;
    // Async socket handlers can interleave. Wait for the server to persist and
    // relay the offer before releasing ICE, or the receiver may miss candidates.
    socketNow.timeout(8000).emit('call:user', {
      conversationId: activeConversationId,
      callId,
      type,
      signalData: pc.localDescription,
    }, (err: Error | null, result?: { ok: boolean }) => {
      if (sessionRef.current?.callId !== callId || pcRef.current !== pc || statusRef.current === 'ended') {
        // Cancellation may have raced the server's asynchronous persistence.
        if (result?.ok) socketNow.emit('call:cancel', { conversationId: activeConversationId, callId, to: targetPeerId });
        return;
      }
      if (err || !result?.ok) {
        socketNow.emit('call:cancel', { conversationId: activeConversationId, callId, to: targetPeerId });
        teardownPeerConnection();
        setLocalStream(null);
        setError('Could not reach the call service. Please try again.');
        setEndedReason('Could not start call');
        updateStatus('ended');
        return;
      }
      callSignalingReadyRef.current = true;
      for (const candidate of pendingLocalCandidatesRef.current.splice(0)) {
        socketNow.emit('call:signal', { conversationId: activeConversationId, callId, data: candidate, to: targetPeerId });
      }
    });

    // Auto-cancel after the callee does not answer (40–60s safety net so an
    // unanswered call can never ring forever).
    if (ringingTimerRef.current) clearTimeout(ringingTimerRef.current);
    ringingTimerRef.current = setTimeout(() => {
      if (statusRef.current === 'outgoing' || statusRef.current === 'ringing') {
        const session = sessionRef.current;
        if (!session || !socketRef.current) return;
        socketRef.current.emit('call:cancel', {
          conversationId: session.conversationId,
          callId: session.callId,
          to: session.peerId,
        });
        void logCall('CANCELLED', 0);
        setError(null);
        setEndedReason('No answer. The call was automatically ended.');
        updateStatus('ended');
        // Show the "No answer" state briefly, then fully reset resources.
        teardownPeerConnection();
        setLocalStream(null); setRemoteStream(null);
        setTimeout(() => { if (sessionRef.current?.callId === callId) cleanupCall(); }, 1500);
      }
    }, RING_TIMEOUT_MS);
  }, [activeConversationId, isDirect, peerPartnerId, peerName, peerAvatar, attachPeerConnection, cleanupCall, logCall, teardownPeerConnection, updateStatus]);

  const acceptCall = useCallback(async () => {
    if (blockSuspendedAction()) return;
    const socketNow = socketRef.current;
    const session = sessionRef.current;
    if (!socketNow || !session || statusRef.current !== 'incoming' || mediaSetupRef.current) return;
    const setup = Symbol('accept-call');
    mediaSetupRef.current = setup;
    setError(null);
    setPermissionError(null);

    let stream: MediaStream;
    try {
      const devices = session.type === 'video'
        ? await navigator.mediaDevices.enumerateDevices().catch(() => [])
        : [];
      const videoInputs = devices.filter((d): d is MediaDeviceInfo => d.kind === 'videoinput');
      const input = pickPrimaryCamera(videoInputs);
      const videoConstraints = pickVideoConstraints(input, { deviceId: input?.deviceId, preferFront: true });
      stream = await getUserMediaWithFallback({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: session.type === 'video' ? videoConstraints : false,
      });
      if (session.type === 'video') await applyContinuousAutofocus(stream.getVideoTracks()[0]);
    } catch (mediaError) {
      if (mediaSetupRef.current !== setup) return;
      mediaSetupRef.current = null;
      setPermissionError(readPermissionError(mediaError));
      return;
    }

    if (mediaSetupRef.current !== setup || sessionRef.current !== session || statusRef.current !== 'incoming' || socketRef.current !== socketNow) {
      stream.getTracks().forEach(track => track.stop());
      if (mediaSetupRef.current === setup) mediaSetupRef.current = null;
      return;
    }
    mediaSetupRef.current = null;
    if (session.type === 'video') {
      const facing = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
      setIsFrontCamera(facing === 'user' || facing === 'front');
      diag('camera facing on accept', facing);
    }

    localStreamRef.current = stream;
    setLocalStream(stream);
    setIsMicOn(true);
    setIsCamOn(session.type === 'video');
    setEndedReason(null);
    updateStatus('connecting');
    if (incomingTimerRef.current) {
      clearTimeout(incomingTimerRef.current);
      incomingTimerRef.current = null;
    }

    try {
      const pc = await attachPeerConnection(stream);
      const offer = incomingOfferRef.current;
      if (!offer) throw Error('Call offer expired');
      await pc.setRemoteDescription(offer);
      await flushPendingCandidates();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (sessionRef.current !== session || pcRef.current !== pc || (statusRef.current as CallStatus) === 'ended') return;
      socketNow.emit('call:accept', {
        conversationId: session.conversationId,
        callId: session.callId,
        signal: pc.localDescription,
        to: session.peerId,
      });
    } catch {
      if (sessionRef.current !== session || (statusRef.current as CallStatus) === 'ended') return;
      socketNow.emit('call:end', { conversationId: session.conversationId, callId: session.callId, to: session.peerId });
      teardownPeerConnection();
      setLocalStream(null); setRemoteStream(null);
      setEndedReason('Could not connect to the caller.');
      updateStatus('ended');
      return;
    }
    postToServiceWorker({ type: 'vanta-dismiss-call', callId: session.callId });
  }, [attachPeerConnection, flushPendingCandidates, teardownPeerConnection, updateStatus]);

const declineCall = useCallback(() => {
    const socketNow = socketRef.current;
    const session = sessionRef.current;
    if (!socketNow || !session || statusRef.current !== 'incoming') return;
    socketNow.emit('call:decline', {
      conversationId: session.conversationId,
      callId: session.callId,
      to: session.peerId,
    });
    postToServiceWorker({ type: 'vanta-dismiss-call', callId: session.callId });
    void logCall('DECLINED', 0);
    cleanupCall();
  }, [cleanupCall, logCall]);

  const endCall = useCallback(() => {
    const socketNow = socketRef.current;
    const session = sessionRef.current;
    const currentStatus = statusRef.current;
    if (!session || currentStatus === 'ended') { cleanupCall(); return; }
    if (socketNow) {
      if (currentStatus === 'active' || currentStatus === 'connecting') {
        socketNow.emit('call:end', {
          conversationId: session.conversationId,
          callId: session.callId,
          to: session.peerId,
        });
        const duration = (activeAtRef.current ? Math.max(0, Math.floor((Date.now() - activeAtRef.current) / 1000)) : 0);
        void logCall('ENDED', duration);
      } else if (currentStatus === 'outgoing' || currentStatus === 'ringing') {
        socketNow.emit('call:cancel', {
          conversationId: session.conversationId,
          callId: session.callId,
          to: session.peerId,
        });
        void logCall('CANCELLED', 0);
      }
      postToServiceWorker({ type: 'vanta-dismiss-call', callId: session.callId });
    }
    setEndedReason(currentStatus === 'outgoing' || currentStatus === 'ringing' ? 'Call cancelled' : 'Call ended');
    cleanupCall();
  }, [cleanupCall, logCall]);

  const cancelCall = useCallback(() => {
    endCall();
  }, [endCall]);

  const toggleMicrophone = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const tracks = stream.getAudioTracks();
    if (!tracks.length) return;
    const next = !tracks[0].enabled;
    tracks.forEach(track => { track.enabled = next; });
    setIsMicOn(next);
  }, []);

  const requestVideoUpgrade = useCallback(() => {
    const session = sessionRef.current;
    const socketNow = socketRef.current;
    if (!session || session.type !== 'voice' || statusRef.current !== 'active' ||
        !socketNow?.connected || upgradeRef.current) return;
    const prompt: VideoUpgradePrompt = { requestId: null, direction: 'outgoing', responding: false };
    setVideoUpgradeFeedback(null);
    updateUpgrade(prompt);
    socketNow.timeout(6000).emit('call:video-upgrade-request', {
      conversationId: session.conversationId, callId: session.callId, to: session.peerId,
    }, (err: Error | null, result?: { ok: boolean }) => {
      if (sessionRef.current?.callId !== session.callId || upgradeRef.current !== prompt) return;
      if (err || !result?.ok) {
        updateUpgrade(null);
        setVideoUpgradeFeedback('Video request unavailable. Voice call continues.');
      }
    });
  }, [updateUpgrade]);

  const resolveVideoUpgrade = useCallback((decision: 'accept' | 'decline' | 'cancel') => {
    const session = sessionRef.current;
    const prompt = upgradeRef.current;
    const socketNow = socketRef.current;
    if (!session || session.type !== 'voice' || !prompt?.requestId || prompt.responding ||
        statusRef.current !== 'active' || !socketNow?.connected ||
        (decision === 'cancel' ? prompt.direction !== 'outgoing' : prompt.direction !== 'incoming')) return;
    if (decision === 'accept') acceptedUpgradeRef.current = prompt.requestId;
    const responding = { ...prompt, responding: true };
    upgradeRef.current = responding;
    setVideoUpgradePrompt(responding);
    socketNow.timeout(6000).emit('call:video-upgrade-resolve', {
      conversationId: session.conversationId, callId: session.callId, to: session.peerId,
      requestId: prompt.requestId, decision,
    }, (err: Error | null, result?: { ok: boolean }) => {
      if (sessionRef.current?.callId !== session.callId || upgradeRef.current !== responding) return;
      if (err || !result?.ok) {
        acceptedUpgradeRef.current = null;
        updateUpgrade(null);
        setVideoUpgradeFeedback('Video request is no longer available. Voice call continues.');
      }
    });
  }, [updateUpgrade]);

  /** Re-negotiate the SDP so the peer learns about the added/dropped video. */
  const sendRenegotiation = useCallback(async (): Promise<boolean> => {
    const pc = pcRef.current;
    const session = sessionRef.current;
    const socketNow = socketRef.current;
    if (!pc || !session || session.type !== 'video' || !socketNow?.connected || pc.signalingState !== 'stable' || renegotiatingRef.current) return false;
    renegotiatingRef.current = pc;
    try {
      const offer = await pc.createOffer();
      if (pcRef.current !== pc || sessionRef.current?.callId !== session.callId || (pc.signalingState as RTCSignalingState) !== 'stable') return false;
      await pc.setLocalDescription(offer);
      if (pcRef.current !== pc || sessionRef.current?.callId !== session.callId || !pc.localDescription || pc.localDescription.type !== 'offer') return false;
      // Do not enable the local video track until the remote endpoint has accepted SDP.
      const accepted = await new Promise<boolean>(resolve => {
        let timer: ReturnType<typeof setTimeout>;
        const pending = {
          pc,
          finish: (ok: boolean) => {
            clearTimeout(timer);
            if (videoAnswerRef.current === pending) videoAnswerRef.current = null;
            resolve(ok);
          },
        };
        timer = setTimeout(() => pending.finish(false), 12000);
        videoAnswerRef.current = pending;
        socketNow.emit('call:renegotiate', {
          conversationId: session.conversationId, callId: session.callId, to: session.peerId,
          data: pc.localDescription, type: 'offer',
        });
      });
      if (!accepted && pcRef.current === pc && (pc.signalingState as RTCSignalingState) === 'have-local-offer') {
        await pc.setLocalDescription({ type: 'rollback' }).catch(() => undefined);
      }
      return accepted && pcRef.current === pc && sessionRef.current?.callId === session.callId;
    } catch {
      // Never relay a stale initial SDP when renegotiation fails.
      return false;
    } finally {
      if (renegotiatingRef.current === pc) renegotiatingRef.current = null;
    }
  }, []);

  /**
   * Request camera access and return a live video track, or throw with a
   * user-friendly error. The audio track is intentionally NOT requested here so
   * an upgrade can never disturb the running voice stream.
   */
  const requestCameraTrack = useCallback(async (): Promise<MediaStreamTrack | null> => {
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const videoInputs = devices.filter((d): d is MediaDeviceInfo => d.kind === 'videoinput');
    const input = pickPrimaryCamera(videoInputs);
    const constraints = pickVideoConstraints(input, { deviceId: input?.deviceId, preferFront: true });
    const media = await getUserMediaWithFallback({
      video: constraints,
      audio: false,
    });
    const videoTrack = media.getVideoTracks()[0];
    if (!videoTrack || videoTrack.readyState !== 'live') {
      media.getTracks().forEach(track => track.stop());
      return null;
    }
    videoTrack.enabled = false;
    await applyContinuousAutofocus(videoTrack);
    return videoTrack;
  }, []);

  /**
   * Independently enable this camera only after video mode has been authorized.
   * Consent alone never invokes media capture.
   */
  const enableVideo = useCallback(async (): Promise<boolean> => {
    const session = sessionRef.current;
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!session || session.type !== 'video' || !stream || !pc || statusRef.current !== 'active' || cameraOperationRef.current || pc.signalingState !== 'stable') return false;
    const operation = Symbol('enable-video');
    cameraOperationRef.current = operation;
    const current = () => cameraOperationRef.current === operation && pcRef.current === pc && sessionRef.current?.callId === session.callId && sessionRef.current.type === 'video';
    let track: MediaStreamTrack | null = null;
    let sender: RTCRtpSender | undefined;
    let reused = false;
    let previousDirection: RTCRtpTransceiverDirection | undefined;
    let transceiver: RTCRtpTransceiver | undefined;
    try {
      const existing = stream.getVideoTracks().find(t => t.readyState === 'live' && t.enabled && pc.getSenders().some(s => s.track === t));
      if (existing) return true;
      track = await requestCameraTrack();
      if (!track) throw Error('No camera was found');
      if (!current()) { track.stop(); return false; }
      track.enabled = false;
      // Reuse the negotiated video sender after turning the camera off; do not
      // accumulate detached camera tracks or redundant SDP media sections.
      transceiver = pc.getTransceivers().find(t => t.receiver.track.kind === 'video' && !t.sender.track && t.direction !== 'stopped');
      if (transceiver) {
        previousDirection = transceiver.direction;
        sender = transceiver.sender;
        reused = true;
        await sender.replaceTrack(track);
        if (transceiver.direction === 'recvonly' || transceiver.direction === 'inactive') transceiver.direction = 'sendrecv';
      } else {
        sender = pc.addTrack(track, stream);
      }
      if (!current()) { track.stop(); return false; }
      stream.addTrack(track);
      const needsOffer = !reused || previousDirection === 'recvonly' || previousDirection === 'inactive';
      if (needsOffer && !await sendRenegotiation()) throw Error('Could not negotiate video');
      if (!current()) { track.stop(); return false; }
      for (const old of stream.getVideoTracks()) {
        if (old !== track) { stream.removeTrack(old); old.stop(); }
      }
      track.enabled = true;
      setIsCamOn(true);
      setVideoUpgradeFeedback(null);
      const facing = track.getSettings().facingMode;
      setIsFrontCamera(facing ? facing === 'user' || facing === 'front' : true);
      setLocalStream(new MediaStream(stream.getTracks()));
      setError(null); setPermissionError(null);
      return true;
    } catch (error) {
      if (sender && track && sender.track === track) {
        if (reused) await sender.replaceTrack(null).catch(() => undefined);
        else if (pcRef.current === pc) { try { pc.removeTrack(sender); } catch { /* closed */ } }
      }
      if (transceiver && previousDirection && pcRef.current === pc) { try { transceiver.direction = previousDirection; } catch { /* closed */ } }
      if (track) { stream.removeTrack(track); track.stop(); }
      if (current()) setPermissionError(readPermissionError(error));
      return false;
    } finally {
      if (cameraOperationRef.current === operation) cameraOperationRef.current = null;
    }
  }, [requestCameraTrack, sendRenegotiation]);

  const disableVideo = useCallback(async (): Promise<boolean> => {
    const session = sessionRef.current;
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!session || session.type !== 'video' || !stream || !pc || cameraOperationRef.current || statusRef.current !== 'active') return false;
    const operation = Symbol('disable-video');
    cameraOperationRef.current = operation;
    try {
      // Stop camera capture immediately, even if sender detachment fails.
      const tracks = stream.getVideoTracks();
      const senders = pc.getSenders().filter(sender => sender.track?.kind === 'video');
      tracks.forEach(track => { track.enabled = false; track.stop(); stream.removeTrack(track); });
      await Promise.all(senders.map(sender => sender.replaceTrack(null).catch(() => undefined)));
      if (pcRef.current !== pc || sessionRef.current?.callId !== session.callId || cameraOperationRef.current !== operation) return false;
      setIsCamOn(false);
      setLocalStream(new MediaStream(stream.getTracks()));
      setError(null); setPermissionError(null);
      return true;
    } finally {
      if (cameraOperationRef.current === operation) cameraOperationRef.current = null;
    }
  }, []);

  const toggleCamera = useCallback(() => {
    const session = sessionRef.current;
    const stream = localStreamRef.current;
    if (!session || !stream || cameraOperationRef.current) return;
    if (session.type === 'voice') { requestVideoUpgrade(); return; }
    const videoActive = session.type === 'video' && stream.getVideoTracks().some(track => track.enabled && track.readyState === 'live');
    if (videoActive) void disableVideo();
    else void enableVideo();
  }, [disableVideo, enableVideo, requestVideoUpgrade]);

  const flipCamera = useCallback(async (): Promise<boolean> => {
    const session = sessionRef.current;
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    const old = stream?.getVideoTracks().find(track => track.readyState === 'live' && track.enabled);
    const sender = pc?.getSenders().find(s => s.track === old);
    if (!session || session.type !== 'video' || !stream || !pc || !old || !sender || cameraOperationRef.current) return false;
    const operation = Symbol('flip-camera');
    cameraOperationRef.current = operation;
    const current = () => cameraOperationRef.current === operation && pcRef.current === pc && sessionRef.current?.callId === session.callId;
    const settings = old.getSettings();
    const wasFront = settings.facingMode ? ['user', 'front'].includes(settings.facingMode) : isFrontCamera;
    const desired = wasFront ? 'environment' : 'user';
    let replacement: MediaStreamTrack | undefined;
    let released = false;
    const capture = async (video: MediaTrackConstraints) => {
      const media = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      const track = media.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') { media.getTracks().forEach(t => t.stop()); throw Error('No live camera'); }
      return track;
    };
    try {
      const inputs = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter(d => d.kind === 'videoinput');
      if (!current()) return false;
      const other = inputs.filter(d => d.deviceId && d.deviceId !== settings.deviceId);
      const preferred = other.find(d => desired === 'user' ? /front|user|selfie/i.test(d.label) : /back|rear|environment/i.test(d.label));
      const target = preferred ?? (other.length === 1 ? other[0] : undefined);
      const constraints = pickVideoConstraints(target, { preferFront: !wasFront });
      if (target?.deviceId) {
        constraints.deviceId = { exact: target.deviceId };
        delete constraints.facingMode;
      } else {
        delete constraints.deviceId;
        constraints.facingMode = { exact: desired };
      }
      try { replacement = await capture(constraints); }
      catch (error) {
        // Many Android devices cannot open two cameras simultaneously.
        if (!current() || !['NotReadableError', 'TrackStartError', 'AbortError'].includes((error as Error)?.name)) throw error;
        old.stop(); released = true;
        replacement = await capture(constraints);
      }
      if (!current()) { replacement.stop(); return false; }
      const actual = replacement.getSettings();
      if ((actual.deviceId && settings.deviceId && actual.deviceId === settings.deviceId) ||
          (actual.facingMode && (['user', 'front'].includes(actual.facingMode) === wasFront))) throw Error('Camera did not switch');
      await applyContinuousAutofocus(replacement);
      if (!current()) { replacement.stop(); return false; }
      // A local preview alone is not a successful switch: the sender MUST swap.
      await sender.replaceTrack(replacement);
      if (!current()) { replacement.stop(); return false; }
      stream.removeTrack(old); old.stop();
      stream.addTrack(replacement);
      setIsFrontCamera(actual.facingMode ? ['user', 'front'].includes(actual.facingMode) : !wasFront);
      setLocalStream(new MediaStream(stream.getTracks()));
      setError(null); setPermissionError(null);
      return true;
    } catch {
      replacement?.stop();
      if (released && current()) {
        let restored: MediaStreamTrack | undefined;
        try {
          restored = await capture(settings.deviceId ? { deviceId: { exact: settings.deviceId } } : { facingMode: { exact: wasFront ? 'user' : 'environment' } });
          if (!current()) { restored.stop(); return false; }
          await sender.replaceTrack(restored);
          if (!current()) { restored.stop(); return false; }
          stream.removeTrack(old); stream.addTrack(restored);
          setLocalStream(new MediaStream(stream.getTracks()));
        } catch {
          restored?.stop();
          if (current()) {
            stream.removeTrack(old);
            setIsCamOn(false);
            setLocalStream(new MediaStream(stream.getTracks()));
          }
        }
      }
      return false;
    } finally {
      if (cameraOperationRef.current === operation) cameraOperationRef.current = null;
    }
  }, [isFrontCamera]);


// --------------------------------------------------------------------------
  // Socket signaling listeners
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!socket) return;

    const onIncomingCall = (payload: IncomingCallPayload) => {
      if (!payload.signal || payload.signal.type !== 'offer' ||
          (payload.type !== 'video' && /^\s*m=video(?:\s|$)/im.test(payload.signal.sdp || ''))) return;
      // A repeated offer for this call must not decline the same call.
      if (sessionRef.current?.callId === payload.callId) return;
      // Already in a call: politely decline so the caller sees a clear outcome.
      if (statusRef.current !== 'idle') {
        socket.emit('call:decline', {
          conversationId: payload.conversationId,
          callId: payload.callId,
          to: payload.from,
        });
        return;
      }
      mediaSetupRef.current = null;
      loggedRef.current = false;
      sessionRef.current = {
        callId: payload.callId,
        conversationId: payload.conversationId,
        type: payload.type === 'video' ? 'video' : 'voice',
        peerId: payload.from,
        callerId: payload.from,
      };
      incomingOfferRef.current = payload.signal;
      setCallType(payload.type === 'video' ? 'video' : 'voice');
      setPeerId(payload.from);
      setPeerLabel(payload.fromName || '');
      setPeerAvatarUrl(payload.avatar || null);
      setError(null);
      setPermissionError(null);
      setEndedReason(null);
      updateStatus('incoming');

      // Tell the service worker this page already surfaced the incoming call via
      // its realtime socket — no duplicate OS notification while focused.
      postToServiceWorker({ type: 'vanta-call-handled', callId: payload.callId });

      // The callee's audible ring is now the VANTA ringtone played by the
      // global IncomingCallBanner (frontend/public/sounds/vanta-ringtone.mp3),
      // so no synthesized tone is started here. The caller's ringback below is
      // a separate, caller-side sound and is unchanged.

      // Safety net on the receiving side too: if the caller never answers or
      // the signaling is lost, an unanswered incoming call must not linger.
      if (incomingTimerRef.current) clearTimeout(incomingTimerRef.current);
      incomingTimerRef.current = setTimeout(() => {
        if (statusRef.current !== 'incoming') return;
        const session = sessionRef.current;
        if (!session || !socketRef.current) return;
        socketRef.current.emit('call:decline', {
          conversationId: session.conversationId,
          callId: session.callId,
          to: session.peerId,
        });
        void logCall('MISSED', 0);
        setEndedReason('Missed call');
        updateStatus('ended');
        setTimeout(() => cleanupCall(), 1200);
      }, RING_TIMEOUT_MS);
    };

    const onCallSignal = (payload: CallSignalPayload) => {
      const session = sessionRef.current;
      if (!session || session.callId !== payload.callId || session.conversationId !== payload.conversationId ||
          session.peerId !== payload.from || statusRef.current === 'ended') return;
      const signal = payload.data as RTCSessionDescriptionInit | RTCIceCandidateInit;
      // ICE candidates.
      if ((signal as RTCIceCandidateInit).candidate) {
        const pc = pcRef.current;
        if (!pc || pc.remoteDescription === null || pc.signalingState === 'have-local-offer') {
          // Candidates can arrive while the callee is still deciding to answer.
          if (pendingCandidatesRef.current.length < 256) pendingCandidatesRef.current.push(signal as RTCIceCandidateInit);
        } else {
          pc.addIceCandidate(signal as RTCIceCandidateInit).catch(() => undefined);
        }
      }
    };

    const onCallAccepted = (payload: { callId: string; conversationId: string; by: string; signal: RTCSessionDescriptionInit }) => {
      const session = sessionRef.current;
      if (!session || session.callId !== payload.callId || session.conversationId !== payload.conversationId ||
          session.peerId !== payload.by || !payload.signal || payload.signal.type !== 'answer' ||
          (session.type === 'voice' && /^\s*m=video(?:\s|$)/im.test(payload.signal.sdp || ''))) return;
      applyRemoteAnswer(payload.signal);
    };

    // Apply the callee's SDP answer exactly once. The peer connection moves
    // have-local-offer -> stable, so any duplicate/late answer is ignored
    // instead of throwing "Called in wrong state".
    const applyRemoteAnswer = (signal: RTCSessionDescriptionInit) => {
      const pc = pcRef.current;
      if (!pc) return;
      if (pc.signalingState === 'stable' && pc.remoteDescription) {
        diag('duplicate SDP answer ignored', { callId: sessionRef.current?.callId });
        return;
      }
      if (pc.signalingState !== 'have-local-offer') {
        diag('SDP answer received in unexpected state', pc.signalingState, { callId: sessionRef.current?.callId });
        return;
      }
      if (answerInFlightRef.current === pc) return;
      answerInFlightRef.current = pc;
      pc.setRemoteDescription(signal)
        .then(() => {
          if (pcRef.current !== pc) return;
          diag('remote SDP answer applied');
          return flushPendingCandidates();
        })
        .then(() => {
          if (pcRef.current !== pc) return;
          if (statusRef.current === 'outgoing' || statusRef.current === 'ringing') {
            updateStatus('connecting');
          }
        })
        .catch(() => undefined)
        .finally(() => { if (answerInFlightRef.current === pc) answerInFlightRef.current = null; });
    };

    const onCallEndedByPeer = (payload: { callId: string }) => {
      if (sessionRef.current?.callId !== payload.callId) return;
      const wasActive = statusRef.current === 'active' || statusRef.current === 'connecting';
      if (wasActive) void logCall('ENDED', (activeAtRef.current ? Math.max(0, Math.floor((Date.now() - activeAtRef.current) / 1000)) : 0));
      setEndedReason('Call ended');
      teardownPeerConnection();
      setLocalStream(null); setRemoteStream(null);
      updateStatus('ended');
      setTimeout(() => { if (sessionRef.current?.callId === payload.callId) cleanupCall(); }, 1500);
    };

    const onCallDeclinedByPeer = (payload: { callId: string }) => {
      if (sessionRef.current?.callId !== payload.callId) return;
      const wasRinging = statusRef.current === 'outgoing' || statusRef.current === 'ringing';
      if (wasRinging) void logCall('DECLINED', 0);
      setEndedReason('Call declined');
      teardownPeerConnection();
      setLocalStream(null); setRemoteStream(null);
      updateStatus('ended');
      setTimeout(() => { if (sessionRef.current?.callId === payload.callId) cleanupCall(); }, 1500);
    };

    const onCallCancelledByPeer = (payload: { callId: string }) => {
      if (sessionRef.current?.callId !== payload.callId) return;
      const wasIncoming = statusRef.current === 'incoming';
      setPermissionError(null);
      // If the caller hung up before we answered, clear the incoming banner
      // immediately — do not flash an "ended" screen for a call we never saw.
      if (wasIncoming) {
        cleanupCall();
        return;
      }
      setEndedReason('Call cancelled');
      teardownPeerConnection();
      setLocalStream(null); setRemoteStream(null);
      updateStatus('ended');
      setTimeout(() => { if (sessionRef.current?.callId === payload.callId) cleanupCall(); }, 1500);
    };

    const onCallUnreachable = (payload: { callId: string }) => {
      if (sessionRef.current?.callId !== payload.callId) return;
      setError('The person you called is offline right now.');
      setEndedReason('The person you called is offline right now.');
      teardownPeerConnection();
      setLocalStream(null); setRemoteStream(null);
      updateStatus('ended');
      setTimeout(() => { if (sessionRef.current?.callId === payload.callId) cleanupCall(); }, 1500);
    };

    // The call was answered/declined/cancelled (possibly on ANOTHER device): a
    // still-ringing incoming call on THIS device must stop immediately.
    const onRingingStopped = (payload: { callId: string; reason?: string }) => {
      const session = sessionRef.current;
      if (!session || session.callId !== payload.callId) return;
      if (statusRef.current !== 'incoming') return;
      cleanupCall();
      postToServiceWorker({ type: 'vanta-call-handled', callId: payload.callId });
    };

    // Server-generated request IDs bind the response to one live voice call.
    const onVideoUpgradeRequested = (payload: { callId: string; conversationId: string; requestId: string; requesterId: string; expiresAt: number }) => {
      const session = sessionRef.current;
      const self = userRef.current?.id;
      if (!session || !self || session.type !== 'voice' || statusRef.current !== 'active' ||
          session.callId !== payload.callId || session.conversationId !== payload.conversationId ||
          typeof payload.requestId !== 'string') return;
      const direction = payload.requesterId === self ? 'outgoing' : payload.requesterId === session.peerId ? 'incoming' : null;
      if (!direction) return;
      const previous = upgradeRef.current;
      if (previous?.requestId === payload.requestId) return;
      // Another device's outgoing request is never an intent on this device.
      if (direction === 'outgoing' && (!previous || previous.direction !== 'outgoing' || previous.requestId)) return;
      if (previous?.requestId) return;
      setVideoUpgradeFeedback(null);
      updateUpgrade({ requestId: payload.requestId, direction, responding: false });
    };

    const onVideoUpgradeResolved = (payload: { callId: string; conversationId: string; requestId: string; decision: 'accept' | 'decline' | 'cancel'; by: string }) => {
      const session = sessionRef.current;
      const prompt = upgradeRef.current;
      const self = userRef.current?.id;
      if (!session || session.type !== 'voice' || statusRef.current !== 'active' ||
          session.callId !== payload.callId || session.conversationId !== payload.conversationId ||
          !prompt || prompt.requestId !== payload.requestId) return;
      const requester = prompt.direction === 'outgoing' ? self : session.peerId;
      const recipient = prompt.direction === 'incoming' ? self : session.peerId;
      if (payload.by !== (payload.decision === 'cancel' ? requester : recipient)) return;
      if (payload.decision === 'accept') {
        // On the receiving device require a local explicit accept gesture too.
        if (prompt.direction === 'incoming' && acceptedUpgradeRef.current !== payload.requestId) {
          updateUpgrade(null);
          return;
        }
        sessionRef.current = { ...session, type: 'video' };
        setCallType('video');
        setIsCamOn(false);
        setVideoUpgradeFeedback('Video accepted. Turn on your camera when ready.');
      } else {
        setVideoUpgradeFeedback(payload.decision === 'decline' ? 'Video request declined. Voice call continues.' : 'Video request cancelled. Voice call continues.');
      }
      updateUpgrade(null);
    };

    const onUpgradeSocketDisconnect = () => {
      if (upgradeRef.current) {
        updateUpgrade(null);
        setVideoUpgradeFeedback('Video request interrupted. Voice call continues.');
      }
    };

    const onCallRenegotiate = (payload: { callId: string; conversationId: string; data: RTCSessionDescriptionInit; from: string }) => {
      const session = sessionRef.current;
      const pc = pcRef.current;
      if (!session || session.type !== 'video' || !pc || session.callId !== payload.callId || session.conversationId !== payload.conversationId ||
          session.peerId !== payload.from || statusRef.current === 'ended' || !payload.data) return;
      const current = () => pcRef.current === pc && sessionRef.current?.callId === session.callId;
      void (async () => {
        try {
          const description = payload.data;
          if (description.type === 'answer') {
            if (pc.signalingState !== 'have-local-offer') return;
            await pc.setRemoteDescription(description);
            if (current()) {
              await flushPendingCandidates();
              if (videoAnswerRef.current?.pc === pc) videoAnswerRef.current.finish(true);
            }
            return;
          }
          if (description.type !== 'offer') return;
          // Either participant can initiate a video upgrade. On simultaneous
          // offers the original callee is polite and rolls its local offer back.
          if (pc.signalingState !== 'stable' || renegotiatingRef.current === pc) {
            if (session.callerId === userRef.current?.id) return;
            if (pc.signalingState === 'have-local-offer') {
              await pc.setLocalDescription({ type: 'rollback' });
              if (videoAnswerRef.current?.pc === pc) videoAnswerRef.current.finish(false);
            } else if (pc.signalingState !== 'stable') return;
          }
          if (!current()) return;
          await pc.setRemoteDescription(description);
          if (!current()) return;
          await flushPendingCandidates();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (current() && pc.localDescription?.type === 'answer') {
            socketRef.current?.emit('call:renegotiate', {
              conversationId: session.conversationId, callId: session.callId,
              to: session.peerId, data: pc.localDescription, type: 'answer',
            });
          }
        } catch (error) { diag('renegotiation failed', error); }
      })();
    };

    socket.on('incoming_call', onIncomingCall);
    socket.on('call_signal', onCallSignal);
    socket.on('call_accepted', onCallAccepted);
    socket.on('call_ended', onCallEndedByPeer);
    socket.on('call_declined', onCallDeclinedByPeer);
    socket.on('call_cancelled', onCallCancelledByPeer);
    socket.on('call_unreachable', onCallUnreachable);
    socket.on('call_video_upgrade_requested', onVideoUpgradeRequested);
    socket.on('call_video_upgrade_resolved', onVideoUpgradeResolved);
    socket.on('disconnect', onUpgradeSocketDisconnect);
    socket.on('call_renegotiate', onCallRenegotiate);
    socket.on('call_ringing_stopped', onRingingStopped);

    return () => {
      socket.off('incoming_call', onIncomingCall);
      socket.off('call_signal', onCallSignal);
      socket.off('call_accepted', onCallAccepted);
      socket.off('call_ended', onCallEndedByPeer);
      socket.off('call_declined', onCallDeclinedByPeer);
      socket.off('call_cancelled', onCallCancelledByPeer);
      socket.off('call_unreachable', onCallUnreachable);
      socket.off('call_video_upgrade_requested', onVideoUpgradeRequested);
      socket.off('call_video_upgrade_resolved', onVideoUpgradeResolved);
      socket.off('disconnect', onUpgradeSocketDisconnect);
      socket.off('call_renegotiate', onCallRenegotiate);
      socket.off('call_ringing_stopped', onRingingStopped);
    };
  }, [socket, cleanupCall, flushPendingCandidates, logCall, teardownPeerConnection, updateStatus, updateUpgrade]);

// Abort any active call when the chat screen unmounts or the socket
  // disconnects, and write the call-history line the same way manual hangup does.
  useEffect(() => {
    return () => {
      const currentStatus = statusRef.current;
      if (currentStatus === 'active' || currentStatus === 'connecting') {
        const session = sessionRef.current;
        if (!session) return;
        socketRef.current?.emit('call:end', {
          conversationId: session.conversationId,
          callId: session.callId,
          to: session.peerId,
        });
        const duration = (activeAtRef.current ? Math.max(0, Math.floor((Date.now() - activeAtRef.current) / 1000)) : 0);
        void logCall('ENDED', duration);
      } else if (currentStatus === 'outgoing' || currentStatus === 'ringing') {
        const session = sessionRef.current;
        if (!session) return;
        socketRef.current?.emit('call:cancel', {
          conversationId: session.conversationId,
          callId: session.callId,
          to: session.peerId,
        });
        void logCall('CANCELLED', 0);
      }
      teardownPeerConnection();
      sessionRef.current = null;
    };
  }, [teardownPeerConnection, logCall]);

  return {
    status,
    reconnecting,
    callType,
    peerId,
    peerName: peerLabel,
    peerAvatar: peerAvatarUrl,
    localStream,
    remoteStream,
    isMicOn,
    isCamOn,
    isFrontCamera,
    durationSeconds,
    error,
    permissionError,
    endedReason,
    startCall,
    acceptCall,
    answerCallFromPush,
    declineCall,
    endCall,
    cancelCall,
    toggleMicrophone,
    toggleCamera,
    videoUpgradePrompt,
    videoUpgradeFeedback,
    requestVideoUpgrade,
    resolveVideoUpgrade,
    enableVideo,
    disableVideo,
    flipCamera,
  };
}