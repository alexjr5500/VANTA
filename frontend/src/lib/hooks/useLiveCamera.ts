'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getUserMediaWithFallback } from '@/lib/captureWithFallback';
import { CaptureLifetime } from '@/lib/captureLifetime';
import {
  applyContinuousAutofocus,
  describeCapture,
  pickPrimaryCamera,
  pickVideoConstraints,
} from '@/lib/cameraCapture';

/**
 * useLiveCamera
 * -------------
 * Granular device-capture control for the VANTA Go-Live experience.
 *
 * Camera and microphone are requested SEPARATELY so the UI can distinguish a
 * camera denial from a microphone denial and offer a targeted recovery action.
 * The hook keeps ONE stable MediaStream whose video track can be swapped in
 * place when the user flips the camera (real hardware switch, not a fake UI).
 */
export type LiveCameraErrorCode =
  | 'CAMERA_PERMISSION_DENIED'
  | 'MIC_PERMISSION_DENIED'
  | 'CAMERA_INITIALIZATION_FAILED'
  | 'MIC_INITIALIZATION_FAILED'
  | 'CAMERA_NOT_FOUND'
  | 'MIC_NOT_FOUND'
  | 'SECURE_CONTEXT_REQUIRED'
  | 'NOT_SUPPORTED'
  | 'DEVICE_IN_USE'
  | 'UNKNOWN'
  // Connection/publish failures surfaced by the Go-Live flow (not device-side,
  // but they share the same error banner + recovery UI).
  | 'LIVE_CONNECTION_FAILED'
  | 'PUBLISH_FAILED'
  | 'NETWORK_DISCONNECTED';

export interface LiveCameraError {
  code: LiveCameraErrorCode;
  message: string;
}

export type PermissionState = 'prompt' | 'granted' | 'denied' | 'unavailable';

const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  sampleRate: 48000,
};

function mapError(err: unknown, kind: 'camera' | 'mic'): LiveCameraError {
  const name = (err as DOMException)?.name;
  const secure = (err as any)?.message === 'SECURE_CONTEXT_REQUIRED' || name === 'SecurityError';
  if (secure) {
    return {
      code: 'SECURE_CONTEXT_REQUIRED',
      message: 'VANTA Live needs a secure connection (HTTPS). Open the app over https:// to enable your camera and microphone.',
    };
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    const instructions = typeof navigator !== 'undefined' && navigator.userAgent.includes('VANTAAndroid')
      ? 'Allow it in Android Settings → Apps → VANTA → Permissions, then retry.'
      : 'Allow access in your browser settings, then retry.';
    return kind === 'camera'
      ? { code: 'CAMERA_PERMISSION_DENIED', message: `Camera access was denied. ${instructions}` }
      : { code: 'MIC_PERMISSION_DENIED', message: `Microphone access was denied. ${instructions}` };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return kind === 'camera'
      ? { code: 'CAMERA_NOT_FOUND', message: 'No camera was found on this device.' }
      : { code: 'MIC_NOT_FOUND', message: 'No microphone was found on this device.' };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return { code: 'DEVICE_IN_USE', message: `${kind === 'camera' ? 'Camera' : 'Microphone'} is in use by another application. Close it and retry.` };
  }
  if (name === 'OverconstrainedError') {
    return kind === 'camera'
      ? { code: 'CAMERA_INITIALIZATION_FAILED', message: 'Your camera does not support the required resolution.' }
      : { code: 'MIC_INITIALIZATION_FAILED', message: 'Your microphone does not support the required settings.' };
  }
  if (name === 'NotSupportedError') {
    return { code: 'NOT_SUPPORTED', message: 'This browser does not support camera and microphone access.' };
  }
  return kind === 'camera'
    ? { code: 'CAMERA_INITIALIZATION_FAILED', message: (err as Error)?.message || 'Could not start the camera.' }
    : { code: 'MIC_INITIALIZATION_FAILED', message: (err as Error)?.message || 'Could not start the microphone.' };
}

export function useLiveCamera() {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isVideoOn, setIsVideoOn] = useState(true);
  const [isAudioOn, setIsAudioOn] = useState(false);
  const [isFrontCamera, setIsFrontCamera] = useState(true);
  const [cameraPerm, setCameraPerm] = useState<PermissionState>('prompt');
  const [micPerm, setMicPerm] = useState<PermissionState>('prompt');
  const [error, setError] = useState<LiveCameraError | null>(null);
  const [loading, setLoading] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [captureInfo, setCaptureInfo] = useState<string>('');
  const [videoQuality, setVideoQualityState] = useState<'auto' | '480p' | '720p' | '1080p'>('auto');

  const streamRef = useRef<MediaStream | null>(null);
  const loadingRef = useRef(false);
  const lifetime = useRef(new CaptureLifetime()).current;
  const videoRevision = useRef(0);
  const audioRevision = useRef(0);

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------
  const requireSecure = (): LiveCameraError | null => {
    if (typeof navigator === 'undefined' || typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return { code: 'NOT_SUPPORTED', message: 'This browser does not support camera and microphone access.' };
    }
    if (!window.isSecureContext) {
      return { code: 'SECURE_CONTEXT_REQUIRED', message: 'VANTA Live needs a secure connection (HTTPS). Open the app over https:// to enable your camera and microphone.' };
    }
    return null;
  };

  const fetchCameras = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === 'videoinput');
      setCameras(cams);
    } catch {
      /* enumeration is optional */
    }
  }, []);

  const commitStream = useCallback((next: MediaStream) => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = next;
    setStream(new MediaStream(next.getTracks()));
    const videoTrack = next.getVideoTracks()[0];
    const audioTrack = next.getAudioTracks()[0];
    setIsVideoOn(!!videoTrack && videoTrack.readyState === 'live');
    setIsAudioOn(!!audioTrack && audioTrack.readyState === 'live');
    if (videoTrack) {
      const facing = videoTrack.getSettings?.().facingMode;
      if (facing === 'environment' || facing === 'back') setIsFrontCamera(false);
      else if (facing === 'user' || facing === 'front') setIsFrontCamera(true);
      setCaptureInfo(describeCapture(videoTrack));
    }
    void fetchCameras();
  }, [fetchCameras]);
// -------------------------------------------------------------------------
  // Request camera (and optionally microphone) for the pre-live preview
  // -------------------------------------------------------------------------
  const requestCamera = useCallback(async (): Promise<MediaStream> => {
    const epoch = lifetime.snapshot();
    const guard = requireSecure();
    if (guard) {
      setError(guard);
      setCameraPerm('unavailable');
      throw guard;
    }
    try {
      // Wait for the device list so we can read MediaTrackCapabilities and
      // request the highest resolution the camera hardware actually supports
      // (up to 1080p) instead of a hard-coded 720p capture.
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const videoInputs = devices.filter((d): d is MediaDeviceInfo => d.kind === 'videoinput');
      const input = pickPrimaryCamera(videoInputs);
      const constraints = pickVideoConstraints(input, { deviceId: input?.deviceId, preferFront: true });

      lifetime.assertCurrent(epoch);
      const videoStream = await getUserMediaWithFallback({ video: constraints });
      lifetime.accept(epoch, videoStream);
      const videoTrack = videoStream.getVideoTracks()[0];
      if (!videoTrack || videoTrack.readyState !== 'live') {
        videoStream.getTracks().forEach((t) => t.stop());
        const e: LiveCameraError = { code: 'CAMERA_INITIALIZATION_FAILED', message: 'VANTA could not start a live camera track.' };
        setError(e);
        throw e;
      }
      // Enable REAL continuous autofocus/exposure/white-balance where the
      // browser exposes them (not CSS sharpening).
      await applyContinuousAutofocus(videoTrack);
      lifetime.accept(epoch, videoStream);
      setCameraPerm('granted');
      setError(null);
      setCaptureInfo(describeCapture(videoTrack));
      return videoStream;
    } catch (err) {
      if (!lifetime.isCurrent(epoch)) throw err;
      const mapped = mapError(err, 'camera');
      setError(mapped);
      if (mapped.code === 'CAMERA_PERMISSION_DENIED') setCameraPerm('denied');
      else if (mapped.code === 'CAMERA_NOT_FOUND' || mapped.code === 'NOT_SUPPORTED') setCameraPerm('unavailable');
      throw mapped;
    }
  }, [lifetime]);

  const requestMicrophone = useCallback(async (): Promise<MediaStream> => {
    const epoch = lifetime.snapshot();
    const guard = requireSecure();
    if (guard) {
      setError(guard);
      setMicPerm('unavailable');
      throw guard;
    }
    try {
      const audioStream = await getUserMediaWithFallback({ audio: AUDIO_CONSTRAINTS });
      lifetime.accept(epoch, audioStream);
      const audioTrack = audioStream.getAudioTracks()[0];
      if (!audioTrack || audioTrack.readyState !== 'live') {
        audioStream.getTracks().forEach((t) => t.stop());
        const e: LiveCameraError = { code: 'MIC_INITIALIZATION_FAILED', message: 'VANTA could not start a live microphone track.' };
        setError(e);
        throw e;
      }
      setMicPerm('granted');
      setError(null);
      return audioStream;
    } catch (err) {
      if (!lifetime.isCurrent(epoch)) throw err;
      const mapped = mapError(err, 'mic');
      setError(mapped);
      if (mapped.code === 'MIC_PERMISSION_DENIED') setMicPerm('denied');
      else if (mapped.code === 'MIC_NOT_FOUND' || mapped.code === 'NOT_SUPPORTED') setMicPerm('unavailable');
      throw mapped;
    }
  }, [lifetime]);

  /** Acquire the preview stream: camera always; microphone only when asked. */
  const startPreview = useCallback(async (withAudio: boolean) => {
    if (loadingRef.current) return streamRef.current;
    loadingRef.current = true;
    const epoch = lifetime.snapshot();
    setLoading(true);
    let pending: MediaStream | undefined;
    try {
      // Camera first so the preview appears immediately.
      const videoStream = await requestCamera();
      pending = videoStream;
      lifetime.accept(epoch, videoStream);
      // Microphone is optional for preview; its error is surfaced via state and
      // the GO LIVE validation can re-request it inside the user gesture.
      if (withAudio && !streamRef.current?.getAudioTracks().length) {
        try {
          const audioStream = await requestMicrophone();
          lifetime.accept(epoch, audioStream);
          videoStream.addTrack(audioStream.getAudioTracks()[0]);
          lifetime.release(audioStream);
        } catch {
          /* mic stays off — caller sees micPerm/error */
        }
      }
      lifetime.accept(epoch, videoStream);
      commitStream(videoStream);
      lifetime.release(videoStream);
      pending = undefined;
      return streamRef.current;
    } catch (error) {
      if (!lifetime.isCurrent(epoch)) return null;
      throw error;
    } finally {
      if (pending) { pending.getTracks().forEach(t => t.stop()); lifetime.release(pending); }
      if (lifetime.isCurrent(epoch)) { loadingRef.current = false; setLoading(false); }
    }
  }, [commitStream, requestCamera, requestMicrophone, lifetime]);

  /** Add/refresh the microphone track after the user invokes it in a gesture. */
  const addMicrophone = useCallback(async (): Promise<boolean> => {
    const target = streamRef.current;
    if (!target) return false;
    const epoch = lifetime.snapshot();
    const revision = ++audioRevision.current;
    const audioStream = await requestMicrophone();
    lifetime.release(audioStream);
    if (!lifetime.isCurrent(epoch) || target !== streamRef.current || revision !== audioRevision.current) {
      audioStream.getTracks().forEach(t => t.stop());
      return false;
    }
    const track = audioStream.getAudioTracks()[0];
    if (!track) {
      audioStream.getTracks().forEach((t) => t.stop());
      return false;
    }
    // Stop an old audio track if present, then attach the new one.
    streamRef.current?.getAudioTracks().forEach((t) => {
      streamRef.current?.removeTrack(t);
      t.stop();
    });
    streamRef.current?.addTrack(track);
    if (streamRef.current) {
      setStream(new MediaStream(streamRef.current.getTracks()));
    }
    setIsAudioOn(true);
    setMicPerm('granted');
    setError(null);
    return true;
  }, [requestMicrophone, lifetime]);
// -------------------------------------------------------------------------
  // Flip / mute / stop
  // -------------------------------------------------------------------------
  const flipCamera = useCallback(async (): Promise<boolean> => {
    const target = streamRef.current;
    if (!target) return false;
    const epoch = lifetime.snapshot();
    const revision = ++videoRevision.current;
    const current = () => lifetime.isCurrent(epoch) && target === streamRef.current && revision === videoRevision.current;
    await fetchCameras();
    if (!current()) return false;
    const currentTrack = target.getVideoTracks()[0];
    const currentDeviceId = currentTrack?.getSettings?.().deviceId;
    const list = cameras.length ? cameras : (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput');
    if (list.length < 2) return false;
    const next = list.find((d) => d.deviceId && d.deviceId !== currentDeviceId) || list[list.length - 1];
    try {
      const constraints = pickVideoConstraints(next, { deviceId: next.deviceId, forceFacingMode: null });
      const replacement = await getUserMediaWithFallback({
        video: constraints,
        audio: false,
      });
      if (!current()) { replacement.getTracks().forEach(t => t.stop()); return false; }
      lifetime.accept(epoch, replacement);
      const newTrack = replacement.getVideoTracks()[0];
      if (!newTrack || newTrack.readyState !== 'live') {
        replacement.getTracks().forEach((t) => t.stop());
        lifetime.release(replacement);
        return false;
      }
      await applyContinuousAutofocus(newTrack);
      lifetime.release(replacement);
      if (!current()) { replacement.getTracks().forEach(t => t.stop()); return false; }
      if (currentTrack) {
        target.removeTrack(currentTrack);
        currentTrack.stop();
      }
      target.addTrack(newTrack);
      setStream(new MediaStream(target.getTracks()));
      const facing = newTrack.getSettings?.().facingMode;
      setIsFrontCamera(facing === 'user' || facing === 'front');
      setCaptureInfo(describeCapture(newTrack));
      return true;
    } catch {
      return false;
    }
  }, [cameras, fetchCameras, lifetime]);

  /**
   * Change the capture quality (re-acquires the video track at the chosen
   * resolution with graceful fallback). The preview stream's video track is
   * swapped IN PLACE so the LiveKit publish path (which re-uses this same
   * stream) carries the chosen quality into the broadcast.
   */
  const setVideoQuality = useCallback(async (quality: 'auto' | '480p' | '720p' | '1080p'): Promise<boolean> => {
    const target = streamRef.current;
    if (!target) return false;
    const epoch = lifetime.snapshot();
    const revision = ++videoRevision.current;
    const current = () => lifetime.isCurrent(epoch) && target === streamRef.current && revision === videoRevision.current;
    await fetchCameras();
    if (!current()) return false;
    const currentTrack = target.getVideoTracks()[0];
    const currentDeviceId = currentTrack?.getSettings?.().deviceId;
    const list = cameras.length ? cameras : (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput');
    const input = list.find((d) => d.deviceId && d.deviceId === currentDeviceId) || pickPrimaryCamera(list);
    try {
      const constraints = pickVideoConstraints(input, { deviceId: input?.deviceId, quality, forceFacingMode: null });
      const replacement = await getUserMediaWithFallback({ video: constraints });
      if (!current()) { replacement.getTracks().forEach(t => t.stop()); return false; }
      lifetime.accept(epoch, replacement);
      const newTrack = replacement.getVideoTracks()[0];
      if (!newTrack || newTrack.readyState !== 'live') {
        replacement.getTracks().forEach((t) => t.stop());
        lifetime.release(replacement);
        return false;
      }
      await applyContinuousAutofocus(newTrack);
      lifetime.release(replacement);
      if (!current()) { replacement.getTracks().forEach(t => t.stop()); return false; }
      if (currentTrack) {
        target.removeTrack(currentTrack);
        currentTrack.stop();
      }
      target.addTrack(newTrack);
      setStream(new MediaStream(target.getTracks()));
      const facing = newTrack.getSettings?.().facingMode;
      if (facing === 'environment' || facing === 'back') setIsFrontCamera(false);
      else if (facing === 'user' || facing === 'front') setIsFrontCamera(true);
      setCaptureInfo(describeCapture(newTrack));
      setVideoQualityState(quality);
      return true;
    } catch {
      return false;
    }
  }, [cameras, fetchCameras, lifetime]);

  const toggleVideo = useCallback(() => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setIsVideoOn(track.enabled);
  }, []);

  const toggleAudio = useCallback(async () => {
    const track = streamRef.current?.getAudioTracks()[0];
    if (!track) {
      await addMicrophone();
      return;
    }
    track.enabled = !track.enabled;
    setIsAudioOn(track.enabled);
  }, [addMicrophone]);

  const stopAll = useCallback(() => {
    lifetime.invalidate();
    ++videoRevision.current;
    ++audioRevision.current;
    loadingRef.current = false;
    setLoading(false);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setStream(null);
    setIsVideoOn(false);
    setIsAudioOn(false);
  }, [lifetime]);

  const getStream = useCallback((): MediaStream | null => streamRef.current, []);

  useEffect(() => () => stopAll(), [stopAll]);

  return {
    stream,
    isVideoOn,
    isAudioOn,
    isFrontCamera,
    cameraPerm,
    micPerm,
    error,
    loading,
    captureInfo,
    cameras,
    startPreview,
    addMicrophone,
    flipCamera,
    setVideoQuality,
    videoQuality,
    toggleVideo,
    toggleAudio,
    stopAll,
    getStream,
    clearError: () => setError(null),
  };
}