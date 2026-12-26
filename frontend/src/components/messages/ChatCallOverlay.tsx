'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  FlipVertical2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Volume2,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import type { CallStatus, CallType } from '@/lib/hooks/useChatCalls';
import { cn } from '@/lib/utils';

// ============================================================================
// In-call overlay for private 1-to-1 voice/video calls.
// Handles incoming-call (accept/decline), calling/ringing and active-call UI
// with microphone/camera toggles and a hangup button. Fully responsive: video
// call shows the remote stream full-screen with a small local self-view.
// ============================================================================

export interface ChatCallOverlayProps {
  status: CallStatus;
  reconnecting: boolean;
  callType: CallType;
  peerName: string;
  peerAvatar?: string | null;
  peerId?: string | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  isMicOn: boolean;
  isCamOn: boolean;
  isFrontCamera: boolean;
  durationSeconds: number;
  error: string | null;
  permissionError: string | null;
  endedReason: string | null;
  onAccept: () => void;
  onDecline: () => void;
  onEnd: () => void;
  onCancel: () => void;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onFlipCamera: () => Promise<boolean> | boolean;
}

const formatTimer = (seconds: number): string => {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
};

/** Backs an element with its WebRTC stream and actively starts playback.
 *
 * Browsers block autoplay for streams that arrive asynchronously AFTER the
 * user gesture (accept) that started the call. `autoPlay` alone is unreliable
 * on mobile, so we explicitly call `.play()` and re-try on the next gesture
 * (any tap/key/touch) until the media actually starts. This is what makes the
 * remote caller's voice audible on Android Chrome / iOS Safari / PWA.
 */
function StreamVideo({ stream, className, mirror = false }: {
  stream: MediaStream | null;
  className?: string;
  muted?: boolean;
  mirror?: boolean;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video || !stream) return;
    video.muted = true;
    video.defaultMuted = true;
    video.controls = false;
    video.srcObject = stream;
    const attemptPlay = () => {
      if (video.srcObject === stream && video.paused) void video.play().catch(() => undefined);
    };
    const tracks = stream.getVideoTracks();
    attemptPlay();
    video.addEventListener('loadedmetadata', attemptPlay);
    video.addEventListener('canplay', attemptPlay);
    tracks.forEach(track => track.addEventListener('unmute', attemptPlay));
    window.addEventListener('pointerdown', attemptPlay, { passive: true });
    document.addEventListener('visibilitychange', attemptPlay);
    return () => {
      video.removeEventListener('loadedmetadata', attemptPlay);
      video.removeEventListener('canplay', attemptPlay);
      tracks.forEach(track => track.removeEventListener('unmute', attemptPlay));
      window.removeEventListener('pointerdown', attemptPlay);
      document.removeEventListener('visibilitychange', attemptPlay);
      if (video.srcObject === stream) { video.pause(); video.srcObject = null; }
    };
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted controls={false} disablePictureInPicture disableRemotePlayback
    className={cn(className, 'pointer-events-none [&::-webkit-media-controls]:hidden [&::-webkit-media-controls-start-playback-button]:hidden')}
    style={mirror ? { transform: 'scaleX(-1)' } : undefined} />;
}

function useLiveVideo(stream: MediaStream | null): boolean {
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!stream) { setLive(false); return; }
    const tracks = stream.getVideoTracks();
    const sync = () => setLive(tracks.some(track => track.readyState === 'live' && !track.muted && track.enabled));
    sync();
    for (const track of tracks) for (const event of ['mute', 'unmute', 'ended']) track.addEventListener(event, sync);
    return () => { for (const track of tracks) for (const event of ['mute', 'unmute', 'ended']) track.removeEventListener(event, sync); };
  }, [stream]);
  return live;
}

/** Hidden <audio> sink for VOICE calls.
 *
 * A voice call has no video element, so the remote audio track must be attached
 * to an <audio> element or the caller's voice is silently dropped — the classic
 * "microphone is ON but I hear nothing" symptom. This element also retries
 * autoplay on the next user gesture.
 */
function RemoteAudio({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const audio = ref.current;
    if (!audio || !stream) return;
    if (audio.srcObject !== stream) audio.srcObject = stream;
    const attemptPlay = () => {
      if (!audio || audio.srcObject !== stream) return;
      if (audio.paused || audio.ended) {
        void audio.play().catch(() => {
          // Retried on the next user gesture below.
        });
      }
    };
    attemptPlay();
    const resume = () => attemptPlay();
    window.addEventListener('pointerdown', resume, { passive: true });
    window.addEventListener('touchstart', resume, { passive: true });
    window.addEventListener('keydown', resume);
    return () => {
      window.removeEventListener('pointerdown', resume);
      window.removeEventListener('touchstart', resume);
      window.removeEventListener('keydown', resume);
      if (audio.srcObject === stream) audio.srcObject = null;
    };
  }, [stream]);
  return <audio ref={ref} autoPlay className="hidden" aria-hidden="true" />;
}

function ControlIconButton({ onClick, active, label, icon, danger, positive, disabled }: { onClick: () => void; active?: boolean; label: string; icon: ReactNode; danger?: boolean; positive?: boolean; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={active} className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center text-xs text-white/90 disabled:opacity-50">
    <span className={cn('grid h-14 w-14 max-w-full place-items-center rounded-full', danger ? 'bg-[var(--error)] text-white' : positive ? 'bg-[var(--success)] text-white' : active === false ? 'bg-[var(--active-soft)] text-[var(--active-bright)] ring-1 ring-[var(--active-border)]' : 'bg-[var(--chat-input)] text-white ring-1 ring-white/10')}>{icon}</span>
    <span className="max-w-full break-words leading-tight">{label}</span>
  </button>;
}

export default function ChatCallOverlay(props: ChatCallOverlayProps) {
  const reduceMotion = useReducedMotion();
  const {
    status,
    reconnecting,
    callType,
    peerName,
    peerAvatar,
  peerId,
    localStream,
    remoteStream,
    isMicOn,
    isCamOn,
    isFrontCamera,
    durationSeconds,
    error,
    permissionError,
    endedReason,
    onAccept,
    onDecline,
    onEnd,
    onCancel,
    onToggleMic,
    onToggleCam,
    onFlipCamera,
  } = props;

  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraFeedback, setCameraFeedback] = useState('');
  const cameraLock = useRef(false);
  const flip = async () => {
    if (cameraLock.current) return;
    cameraLock.current = true;
    setCameraBusy(true);
    setCameraFeedback('');
    try { if (!await onFlipCamera()) setCameraFeedback('Could not switch camera.'); }
    catch { setCameraFeedback('Could not switch camera.'); }
    finally { cameraLock.current = false; setCameraBusy(false); }
  };
  const remoteVideoLive = useLiveVideo(remoteStream);
  const showOverlay = status !== 'idle';
  if (!showOverlay) return null;

  const isVideo = callType === 'video';
  const connectionLabel =
    status === 'incoming' ? (isVideo ? 'Incoming video call' : 'Incoming voice call')
    : status === 'outgoing' ? 'Calling…'
    : status === 'ringing' ? 'Ringing…'
    : reconnecting ? 'Reconnecting…'
    : status === 'connecting' ? 'Connecting…'
    : status === 'active' ? (isVideo ? 'On video call' : 'On voice call')
    : 'Call ended';

  // A short-lived "ended" screen so a finished call never just vanishes: the
  // user sees a clear "No answer" / "Call ended" state and can dismiss it.
  if (status === 'ended') {
    return (
      <motion.div
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reduceMotion ? 0 : 0.2 }}
        className="vanta-call-screen fixed inset-0 z-[120] grid place-items-center bg-[var(--chat-wall)] px-6 backdrop-blur-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={endedReason || 'Call ended'}
        data-call-status="ended"
      >
        <div className="flex w-full max-w-sm flex-col items-center gap-5 text-center">
          <div className="grid h-16 w-16 place-items-center rounded-full bg-white/[0.06] text-white/70 ring-1 ring-white/10">
            <PhoneOff size={26} />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">{endedReason || 'Call ended'}</h2>
            <p className="mt-1 text-sm text-[var(--chat-muted)]">{peerName || 'VANTA user'}</p>
          </div>
          <button
            type="button"
            onClick={onEnd}
            className="min-h-11 rounded-full bg-[var(--chat-input)] px-8 py-2.5 text-sm font-medium text-white ring-1 ring-white/10 transition hover:bg-[var(--surface-hover)] active:scale-95"
          >
            Done
          </button>
        </div>
      </motion.div>
    );
  }


return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.2 }}
      className="vanta-call-screen fixed inset-0 z-[120] flex flex-col overflow-hidden bg-[var(--chat-wall)] backdrop-blur-2xl"
      role="dialog"
      aria-modal="true"
      aria-label={connectionLabel}
      data-call-status={status}
    >
      {/* Top bar */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-[max(16px,var(--chat-safe-top))] sm:px-6">
        <div className="flex items-center gap-2 text-xs text-[var(--chat-muted)]">
          <span className={cn("h-2 w-2 rounded-full", status === "active" && !reconnecting ? "bg-[var(--success)]" : reconnecting ? "bg-[var(--warning)]" : "bg-[var(--active)]")} />
          <span role="status" aria-live="polite">{connectionLabel}</span>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-[var(--chat-muted)]">
          {status === 'active' && <span className="tabular-nums">{formatTimer(durationSeconds)}</span>}
          {isVideo && status !== 'active' && <Video size={13} className="text-[var(--active-bright)]" />}
          {!isVideo && status !== 'active' && <Volume2 size={13} className="text-[var(--active-bright)]" />}
        </div>
      </div>

      {/* Remote video / fallback content */}
      <div className="relative z-0 min-h-0 flex-1">
        {isVideo && remoteStream && remoteVideoLive ? (
          <StreamVideo
            stream={remoteStream}
            className="absolute inset-0 h-full w-full bg-black object-contain"
          />
        ) : (
          <div className="absolute inset-0 grid place-items-center bg-[var(--background)]">
            <div className="flex flex-col items-center gap-5 text-center">
              <div className="relative flex h-20 w-20 items-center justify-center">
                <span className="absolute -inset-1 animate-ping rounded-full border-2 border-[var(--active-border)]" aria-hidden="true" />
                <Avatar
                  userId={peerId} src={peerAvatar}
                  alt={peerName || 'Caller'}
                  size="2xl"
                  wrapperClassName="!h-full !w-full"
                  className={cn(
                    'ring-2 ring-white/[0.12]',
                    (status === 'outgoing' || status === 'ringing' || status === 'incoming') && 'animate-pulse'
                  )}
                />
              </div>
              <div>
                <h2 className="max-w-[80vw] truncate text-xl font-semibold text-white">{peerName || 'VANTA user'}</h2>
                <p className="mt-1 text-sm text-[var(--chat-muted)]">{connectionLabel}</p>
                {(status === 'connecting' || reconnecting) && (
                  <span className="mt-2 inline-flex items-center gap-2 text-xs text-[var(--chat-accent-ink)]">
                    <Loader2 size={13} className="animate-spin" /> {reconnecting ? "Waiting for the connection to recover…" : "Establishing connection…"}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Voice calls have no <video> element, so the remote audio track must be
            routed to a dedicated <audio> sink — otherwise the caller's voice never
            becomes audible. This was the root cause of silent voice calls. */}
        {(status === 'active' || status === 'connecting') && (
          <RemoteAudio stream={remoteStream} />
        )}

        {isVideo && isCamOn && localStream && localStream.getVideoTracks().some(track => track.readyState === 'live' && track.enabled) && (status === 'active' || status === 'connecting') && (
          <div className="absolute right-4 top-4 z-20 w-28 overflow-hidden rounded-2xl border border-white/15 bg-[var(--surface)] shadow-2xl sm:right-6 sm:top-6 sm:w-36">
            <StreamVideo
              stream={localStream}
              muted
              mirror={isFrontCamera}
              className="aspect-[3/4] w-full object-cover"
            />
          </div>
        )}

        {/* Error / permission banner */}
        {(error || permissionError || cameraFeedback) && (
          <div className="absolute inset-x-4 bottom-28 z-20 mx-auto max-w-md rounded-2xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-center text-xs leading-relaxed text-[var(--warning)] backdrop-blur">
            <ShieldAlert size={14} className="mr-1.5 inline -translate-y-px" />
            {permissionError || error || cameraFeedback}
          </div>
        )}
      </div>

{/* Controls */}
      <div className="vanta-call-controls relative z-20 shrink-0 px-4 pb-[max(20px,var(--chat-safe-bottom))] pt-4 sm:px-6">
        {status === 'incoming' ? (
          <div className="flex items-center justify-center gap-8">
            <ControlIconButton
              onClick={onAccept}
              label="Accept call"
              icon={<Phone size={20} />}
              positive
            />
            <ControlIconButton
              onClick={onDecline}
              label="Decline call"
              danger
              icon={<PhoneOff size={20} />}
            />
          </div>
        ) : (
          <div className="mx-auto flex max-w-md items-start justify-center gap-2 sm:gap-6">
            {status === 'active' || status === 'connecting' ? (
              <>
                <ControlIconButton
                  onClick={onToggleMic}
                  active={isMicOn}
                  label={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
                  icon={isMicOn ? <Mic size={20} /> : <MicOff size={20} />}
                />
                {isVideo && (
                    <ControlIconButton
                      onClick={onToggleCam}
                      active={isCamOn}
                      label={isCamOn ? 'Turn camera off' : 'Turn camera on'}
                      icon={isCamOn ? <Video size={20} /> : <VideoOff size={20} />}
                    />
                  )}
                  {isVideo && isCamOn && (
                    <ControlIconButton
                      onClick={() => void flip()}
                      disabled={cameraBusy}
                      active
                      label={isFrontCamera ? 'Switch to rear camera' : 'Switch to front camera'}
                      icon={<FlipVertical2 size={20} />}
                    />
                  )}
                  {!isVideo && (
                    <ControlIconButton
                      onClick={onToggleCam}
                      active={false}
                      label="Turn on video"
                      icon={<VideoOff size={20} />}
                    />
                  )}
                <ControlIconButton
                  onClick={onEnd}
                  label="End call"
                  danger
                  icon={<PhoneOff size={20} />}
                />
              </>
            ) : (
              <ControlIconButton
                onClick={onCancel}
                label="Cancel call"
                danger
                icon={<PhoneOff size={20} />}
              />
            )}
          </div>
        )}
        <p className="mt-4 text-center text-[10px] text-[var(--chat-muted)]">
          Private call between you and {peerName || 'the other person'}.
        </p>
      </div>
    </motion.div>
  );
}