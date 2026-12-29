'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  FlipVertical2,
  ChevronDown,
  ChevronUp,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import type { CallStatus, CallType, VideoUpgradePrompt } from '@/lib/hooks/useChatCalls';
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
  videoUpgradePrompt: VideoUpgradePrompt | null;
  videoUpgradeFeedback: string | null;
  onResolveVideoUpgrade: (decision: 'accept' | 'decline' | 'cancel') => void;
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
function RemoteAudio({ stream, audioRef }: { stream: MediaStream | null; audioRef: RefObject<HTMLAudioElement> }) {
  const ref = audioRef;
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
  }, [stream, ref]);
  return <audio ref={ref} autoPlay className="hidden" aria-hidden="true" />;
}

function ControlIconButton({ onClick, active, label, icon, danger, positive, disabled }: { onClick: () => void; active?: boolean; label: string; icon: ReactNode; danger?: boolean; positive?: boolean; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={active} className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center text-xs text-[var(--chat-ink)] disabled:opacity-50">
    <span className={cn('grid h-14 w-14 max-w-full place-items-center rounded-full', danger ? 'bg-[var(--error)] text-white' : positive ? 'bg-[var(--success)] text-white' : active === false ? 'bg-[var(--chat-input)] text-[var(--chat-accent-ink)]' : 'bg-[var(--chat-input)] text-[var(--chat-ink)]')}>{icon}</span>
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
    videoUpgradePrompt,
    videoUpgradeFeedback,
    onResolveVideoUpgrade,
    onFlipCamera,
  } = props;

  const [minimized, setMinimized] = useState(false);
  const [audioOutputSupported, setAudioOutputSupported] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const devices = navigator.mediaDevices as (MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> }) | undefined;
    setAudioOutputSupported(typeof devices?.selectAudioOutput === 'function' &&
      typeof (HTMLMediaElement.prototype as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> }).setSinkId === 'function');
  }, []);
  useEffect(() => { if (status === 'idle' || status === 'ended' || videoUpgradePrompt?.direction === 'incoming') setMinimized(false); }, [status, videoUpgradePrompt?.direction]);
  const chooseAudioOutput = async () => {
    const devices = navigator.mediaDevices as MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };
    const audio = audioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!devices?.selectAudioOutput || !audio?.setSinkId) return;
    try { const selected = await devices.selectAudioOutput(); await audio.setSinkId(selected.deviceId); }
    catch (error) { if ((error as DOMException)?.name !== 'NotAllowedError') setCameraFeedback('Could not change audio output.'); }
  };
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
        className="vanta-call-screen fixed inset-0 z-[120] grid place-items-center bg-[var(--chat-wall)] px-6"
        role="dialog"
        aria-modal="true"
        aria-label={endedReason || 'Call ended'}
        data-call-status="ended"
      >
        <div className="flex w-full max-w-sm flex-col items-center gap-5 text-center">
          <div className="grid h-16 w-16 place-items-center rounded-full bg-[var(--chat-input)] text-[var(--chat-ink)]">
            <PhoneOff size={26} />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[var(--chat-ink)]">{endedReason || 'Call ended'}</h2>
            <p className="mt-1 text-sm text-[var(--chat-muted)]">{peerName || 'VANTA user'}</p>
          </div>
          <button
            type="button"
            onClick={onEnd}
            className="min-h-11 rounded-full bg-[var(--chat-input)] px-8 py-2.5 text-sm font-medium text-[var(--chat-ink)] transition hover:bg-[var(--surface-hover)] active:scale-95"
          >
            Done
          </button>
        </div>
      </motion.div>
    );
  }


  const connected = status === 'active' || status === 'connecting';
  const timer = formatTimer(durationSeconds);
  const activeVideo = isVideo && remoteStream && remoteVideoLive;

  return (
    <>
      {connected && <RemoteAudio stream={remoteStream} audioRef={audioRef} />}
      {minimized && connected ? (
        <div className="vanta-call-screen fixed inset-x-3 top-[max(12px,var(--chat-safe-top))] z-[120] mx-auto flex max-w-md items-center gap-3 rounded-xl bg-[var(--chat-chrome)] p-3 text-[var(--chat-ink)]" role="region" aria-label="Ongoing call">
          <Avatar userId={peerId} src={peerAvatar} alt={peerName || 'Caller'} size="md" />
          <button type="button" onClick={() => setMinimized(false)} className="min-h-11 min-w-0 flex-1 text-left" aria-label="Return to call">
            <span className="block truncate text-sm font-semibold">{peerName || 'VANTA user'}</span>
            <span className="block text-xs text-[var(--chat-muted)]">{status === 'active' && !reconnecting ? timer : connectionLabel}</span>
          </button>
          <button type="button" aria-label="Return to call" onClick={() => setMinimized(false)} className="grid h-11 w-11 place-items-center rounded-full bg-[var(--chat-input)]"><ChevronUp size={20}/></button>
          <button type="button" aria-label="End call" onClick={onEnd} className="grid h-11 w-11 place-items-center rounded-full bg-[var(--error)] text-white"><PhoneOff size={20}/></button>
        </div>
      ) : (
        <motion.div
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.2 }}
          className="vanta-call-screen fixed inset-0 z-[120] flex flex-col overflow-hidden bg-[var(--chat-wall)] text-[var(--chat-ink)]"
          role="dialog" aria-modal="true" aria-label={connectionLabel} data-call-status={status}
        >
          <div className="relative z-10 flex min-h-16 shrink-0 items-center justify-center px-4 pt-[max(12px,var(--chat-safe-top))] sm:px-6">
            {connected && <button type="button" onClick={() => setMinimized(true)} aria-label="Minimize call" className="absolute left-4 grid h-11 w-11 place-items-center rounded-full"><ChevronDown size={24}/></button>}
            <div className="min-w-0 px-14 text-center">
              <p className="truncate text-sm font-semibold">{activeVideo ? peerName || 'VANTA user' : status === 'incoming' ? 'VANTA' : isVideo ? 'Video call' : 'Voice call'}</p>
              {activeVideo && <p className="mt-1 text-xs tabular-nums text-[var(--chat-accent-ink)]" role="status">{reconnecting ? 'Reconnecting…' : timer}</p>}
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 flex-col">
            {activeVideo ? (
              <StreamVideo stream={remoteStream} className="absolute inset-0 h-full w-full bg-black object-cover" />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 bg-[var(--background)] px-6 text-center">
                <Avatar userId={peerId} src={peerAvatar} alt={peerName || 'Caller'} size="2xl"
                  wrapperClassName="!h-[clamp(112px,42vmin,184px)] !w-[clamp(112px,42vmin,184px)]" className="!h-full !w-full" />
                <div>
                  <h2 className="max-w-[80vw] truncate text-2xl font-semibold sm:text-3xl">{peerName || 'VANTA user'}</h2>
                  <p className="mt-2 text-sm tabular-nums text-[var(--chat-accent-ink)] sm:text-base" role="status" aria-live="polite">
                    {status === 'active' && !reconnecting ? timer : connectionLabel}
                  </p>
                  {isVideo && status === 'active' && !remoteVideoLive && <p className="mt-1 text-xs text-[var(--chat-muted)]">{peerName || 'Other participant'}’s camera is off</p>}
                </div>
              </div>
            )}
            {isVideo && isCamOn && localStream && localStream.getVideoTracks().some(track => track.readyState === 'live' && track.enabled) && connected && (
              <div className="absolute right-3 top-3 z-20 w-24 overflow-hidden rounded-lg bg-[var(--surface)] sm:w-32">
                <StreamVideo stream={localStream} muted mirror={isFrontCamera} className="aspect-[3/4] w-full object-cover" />
              </div>
            )}
          </div>

          <div className="vanta-call-controls relative z-20 shrink-0 px-4 pb-[max(22px,var(--chat-safe-bottom))] pt-4">
            {videoUpgradePrompt && (
              <section className="mx-auto mb-4 max-w-md rounded-xl bg-[var(--chat-input)] p-4" aria-label="Video call request">
                <p className="text-sm font-semibold">{videoUpgradePrompt.direction === 'incoming' ? (peerName || 'The other participant') + ' wants to switch to video' : 'Requesting video call'}</p>
                <p className="mt-1 text-xs text-[var(--chat-muted)]">{videoUpgradePrompt.direction === 'incoming' ? 'Your camera stays off unless you turn it on.' : 'Waiting for permission. Your voice call continues.'}</p>
                <div className="mt-3 flex gap-2">
                  {videoUpgradePrompt.direction === 'incoming' ? <>
                    <button type="button" disabled={videoUpgradePrompt.responding} onClick={() => onResolveVideoUpgrade('decline')} className="min-h-11 flex-1 rounded-lg bg-[var(--surface)] px-3 text-sm font-medium disabled:opacity-50">Decline</button>
                    <button type="button" disabled={videoUpgradePrompt.responding} onClick={() => onResolveVideoUpgrade('accept')} className="min-h-11 flex-1 rounded-lg bg-[var(--success)] px-3 text-sm font-medium text-white disabled:opacity-50">Accept video</button>
                  </> : <button type="button" disabled={!videoUpgradePrompt.requestId || videoUpgradePrompt.responding} onClick={() => onResolveVideoUpgrade('cancel')} className="min-h-11 rounded-lg bg-[var(--surface)] px-4 text-sm font-medium disabled:opacity-50">Cancel request</button>}
                </div>
              </section>
            )}
            {(error || permissionError || cameraFeedback || videoUpgradeFeedback) && (
              <p role="status" aria-live="polite" className="mx-auto mb-3 max-w-md text-center text-xs leading-relaxed text-[var(--chat-muted)]">
                {permissionError || error || cameraFeedback || videoUpgradeFeedback}
              </p>
            )}
            {status === 'incoming' ? (
              <div className="mx-auto flex max-w-sm items-center gap-8">
                <ControlIconButton onClick={onAccept} label="Accept" icon={<Phone size={22}/>} positive />
                <ControlIconButton onClick={onDecline} label="Decline" icon={<PhoneOff size={22}/>} danger />
              </div>
            ) : (
              <div className="mx-auto flex max-w-md items-start justify-center gap-2 sm:gap-6">
                {!connected && localStream && <ControlIconButton onClick={onToggleMic} active={isMicOn} label={isMicOn ? 'Mute' : 'Unmute'} icon={isMicOn ? <Mic size={22}/> : <MicOff size={22}/>} />}
                {connected && <>
                  {audioOutputSupported && <ControlIconButton onClick={() => void chooseAudioOutput()} label="Audio output" icon={<Volume2 size={22}/>} />}
                  <ControlIconButton onClick={onToggleMic} active={isMicOn} label={isMicOn ? 'Mute' : 'Unmute'} icon={isMicOn ? <Mic size={22}/> : <MicOff size={22}/>} />
                  <ControlIconButton onClick={onToggleCam} disabled={status !== 'active' || reconnecting || !!videoUpgradePrompt} active={isVideo && isCamOn}
                    label={isVideo ? (isCamOn ? 'Camera off' : 'Camera on') : 'Request video'}
                    icon={isVideo && isCamOn ? <VideoOff size={22}/> : <Video size={22}/>} />
                  {isVideo && isCamOn && <ControlIconButton onClick={() => void flip()} disabled={cameraBusy} label="Flip camera" icon={<FlipVertical2 size={22}/>} />}
                </>}
                <ControlIconButton onClick={connected ? onEnd : onCancel} label={connected ? 'End call' : 'Cancel'} icon={<PhoneOff size={22}/>} danger />
              </div>
            )}
          </div>
        </motion.div>
      )}
    </>
  );
}
