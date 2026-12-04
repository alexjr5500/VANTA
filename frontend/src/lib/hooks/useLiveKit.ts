'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Room, RoomEvent, RemoteParticipant, LocalParticipant, ConnectionState, VideoPresets, Track, type AudioCaptureOptions, type VideoCaptureOptions, type TrackPublishOptions } from 'livekit-client';
import { apiGet } from '@/lib/apiClient';
import { applyContinuousAutofocus } from '@/lib/cameraCapture';
import { settleMediaPair, stopRoomTracks } from '@/lib/liveMediaOperations';
import { resolveLiveKitUrl } from '@/lib/liveSignalingUrl';
import { LIVE_VIDEO_ROOM_OPTIONS, LIVE_VIDEO_PUBLISH_OPTIONS, liveEncodingForCapture } from '@/lib/liveVideoQuality';

interface UseLiveKitOptions {
  token?: string;
  roomName?: string;
  autoConnect?: boolean;
}

interface PublishOptions {
  camera: boolean;
  microphone: boolean;
  cameraDeviceId?: string;
  microphoneDeviceId?: string;
  mediaStream?: MediaStream;
}

interface UseLiveKitReturn {
  room: Room | null;
  token: string | null;
  participants: RemoteParticipant[];
  localParticipant: LocalParticipant | null;
  connectionState: ConnectionState;
  connectionQuality: number;
  isConnecting: boolean;
  error: string | null;
  connect: (token: string, roomName: string, publish?: PublishOptions, signalingUrl?: string) => Promise<void>;
  disconnect: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  toggleMicrophone: () => Promise<void>;
  screenShare: () => Promise<void>;
  isCameraOn: boolean;
  isMicrophoneOn: boolean;
  isScreenSharing: boolean;
  activeSpeakers: string[];
  participantCount: number;
}

export function useLiveKit(options: UseLiveKitOptions = {}): UseLiveKitReturn {
  const [room, setRoom] = useState<Room | null>(null);
  const [liveKitToken, setLiveKitToken] = useState<string | null>(options.token || null);
  const [participants, setParticipants] = useState<RemoteParticipant[]>([]);
  const [localParticipant, setLocalParticipant] = useState<LocalParticipant | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>(ConnectionState.Disconnected);
  const [connectionQuality, setConnectionQuality] = useState(0);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [isMicrophoneOn, setIsMicrophoneOn] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [activeSpeakers, setActiveSpeakers] = useState<string[]>([]);
  const [participantCount, setParticipantCount] = useState(0);

  const roomRef = useRef<Room | null>(null);
  const generationRef = useRef(0);
  const closingRef = useRef<Promise<void>>(Promise.resolve());

  // Disconnect is asynchronous in LiveKit. Serialize teardown before another
  // room can claim the same participant identity or camera/microphone.
  const closeRoom = useCallback((oldRoom: Room | null): Promise<void> => {
    if (oldRoom) {
      stopRoomTracks(oldRoom);
      closingRef.current = closingRef.current.then(async () => {
        try {
          await oldRoom.disconnect();
        } catch (err) {
          console.warn('LiveKit room teardown failed:', err);
        } finally { stopRoomTracks(oldRoom); }
      });
    }
    return closingRef.current;
  }, []);

  const resetRoomState = useCallback(() => {
    setRoom(null);
    setParticipants([]);
    setLocalParticipant(null);
    setParticipantCount(0);
    setConnectionState(ConnectionState.Disconnected);
    setConnectionQuality(0);
    setActiveSpeakers([]);
    setIsCameraOn(false);
    setIsMicrophoneOn(false);
    setIsScreenSharing(false);
  }, []);

  /** Last camera options used to publish — reused if the user toggles the camera
   *  back on, so re-acquired capture keeps the preview's native orientation
   *  instead of snapping back to a cropped 16:9 default. */
  const lastCameraOptionsRef = useRef<VideoCaptureOptions | undefined>(undefined);

  const updateParticipants = useCallback((currentRoom: Room) => {
    const remoteParticipants: RemoteParticipant[] = [];
    currentRoom.remoteParticipants.forEach((participant) => {
      remoteParticipants.push(participant);
    });
    setParticipants(remoteParticipants);
    setParticipantCount(remoteParticipants.length + (currentRoom.localParticipant ? 1 : 0));
  }, []);

  const connect = useCallback(async (token: string, roomName: string, publish?: PublishOptions, signalingUrl?: string) => {
    const generation = ++generationRef.current;
    const previousRoom = roomRef.current;
    roomRef.current = null;
    resetRoomState();
    setIsConnecting(true);
    setError(null);
    setLiveKitToken(token);
    let currentRoom: Room | null = null;
    const assertCurrent = () => {
      if (generation !== generationRef.current) {
        throw new Error('Live connection cancelled');
      }
    };

    try {
      await closeRoom(previousRoom);
      assertCurrent();
      // Never reuse an engine across separate connection or role attempts.
      {
        // Camera tracks are published by re-acquiring the same hardware the
        // preview used. `videoCaptureDefaults` must NOT cap at 720p: passing
        // 1080p as an `ideal` keeps the published track at the device's native
        // resolution while still falling back gracefully on weak webcams.
        // When a verified preview stream is handed in, the default resolution is
        // derived from the ACTUAL preview capture (which already preserves the
        // device's native portrait orientation). This keeps ANY LiveKit
        // self-acquisition (e.g. toggling the camera back on) on the same
        // natural head/shoulders framing instead of re-cropping a portrait phone
        // sensor to 16:9.
        const previewTrack = publish?.mediaStream?.getVideoTracks()[0];
        const previewSettings =
          typeof previewTrack?.getSettings === 'function' ? previewTrack.getSettings() : null;
        const captureResolution = previewSettings?.width && previewSettings?.height
          ? {
              width: previewSettings.width,
              height: previewSettings.height,
              frameRate: previewSettings.frameRate ?? 30,
            }
          : VideoPresets.h1080.resolution;
        const newRoom = new Room({
          ...LIVE_VIDEO_ROOM_OPTIONS,
          videoCaptureDefaults: {
            resolution: captureResolution,
            facingMode: 'user',
          },
          audioCaptureDefaults: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          publishDefaults: {
            // Match the captured resolution and allow congestion control to
            // trade resolution and frame rate rather than freezing motion.
            videoEncoding: liveEncodingForCapture(captureResolution.width, captureResolution.height),
            ...LIVE_VIDEO_PUBLISH_OPTIONS,
          },
        });

        currentRoom = newRoom;
        roomRef.current = newRoom;
        setRoom(newRoom);
        const isCurrent = () => generation === generationRef.current && roomRef.current === newRoom;

        // Setup event listeners
        newRoom.on(RoomEvent.ParticipantConnected, () => {
          if (!isCurrent()) return;
          updateParticipants(newRoom);
        });

        newRoom.on(RoomEvent.ParticipantDisconnected, () => {
          if (!isCurrent()) return;
          updateParticipants(newRoom);
        });

        newRoom.on(RoomEvent.TrackPublished, () => {
          if (!isCurrent()) return;
          updateParticipants(newRoom);
        });

        newRoom.on(RoomEvent.TrackUnpublished, () => {
          if (!isCurrent()) return;
          updateParticipants(newRoom);
        });

        newRoom.on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) => {
          if (!isCurrent()) return;
          setConnectionState(state);
          
          
          if (state === ConnectionState.Disconnected) {
            setIsConnecting(false);
            setLocalParticipant(null);
          }
        });

        newRoom.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
          if (!isCurrent() || participant !== newRoom.localParticipant) return;
          setConnectionQuality(quality as unknown as number);
        });

        newRoom.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
          if (!isCurrent()) return;
          setActiveSpeakers(speakers.map(s => s.identity));
        });

        newRoom.on(RoomEvent.MediaDevicesChanged, () => {
          if (!isCurrent()) return;
          const cam = newRoom.localParticipant?.isCameraEnabled ?? false;
          const mic = newRoom.localParticipant?.isMicrophoneEnabled ?? false;
          setIsCameraOn(cam);
          setIsMicrophoneOn(mic);
        });

        newRoom.on(RoomEvent.TrackMuted, (pub, participant) => {
          if (!isCurrent() || participant !== newRoom.localParticipant) return;
          if (pub.source === Track.Source.Camera) setIsCameraOn(false);
          if (pub.source === Track.Source.Microphone) setIsMicrophoneOn(false);
        });

        newRoom.on(RoomEvent.TrackUnmuted, (pub, participant) => {
          if (!isCurrent() || participant !== newRoom.localParticipant) return;
          if (pub.source === Track.Source.Camera) setIsCameraOn(true);
          if (pub.source === Track.Source.Microphone) setIsMicrophoneOn(true);
        });

        newRoom.on(RoomEvent.Disconnected, () => {
          if (!isCurrent()) return;
          setIsScreenSharing(false);
          setParticipants([]);
          setParticipantCount(0);
          setActiveSpeakers([]);
          setIsCameraOn(false);
          setIsMicrophoneOn(false);
          setConnectionQuality(0);
        });

        newRoom.on(RoomEvent.Reconnecting, () => {
          if (!isCurrent()) return;
          setIsConnecting(true);
        });

        newRoom.on(RoomEvent.Reconnected, () => {
          if (!isCurrent()) return;
          setLocalParticipant(newRoom.localParticipant);
          updateParticipants(newRoom);
          setIsCameraOn(newRoom.localParticipant.isCameraEnabled);
          setIsMicrophoneOn(newRoom.localParticipant.isMicrophoneEnabled);
          setIsScreenSharing(newRoom.localParticipant.isScreenShareEnabled);
          setIsConnecting(false);
        });
      }

      // Connect to the room. Resolve the signaling URL for this session and
      // retry with short backoff so a server that is still coming up (e.g.
      // right after the PC restarts, before the background LiveKit service has
      // finished starting) does not fail the very first go-live attempt. Only
      // after every attempt fails is the "LiveKit is not connected" error
      // surfaced — i.e. when the server is genuinely unavailable.
      const liveKitUrl = getLiveKitUrl(signalingUrl);
      const activeRoom = currentRoom;
      if (!activeRoom) throw new Error('Live room initialization failed');
      let lastConnectError: unknown;

      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (attempt > 0) {
          const backoff = attempt === 1 ? 400 : 1200;
          await new Promise((resolve) => setTimeout(resolve, backoff));
        }
        assertCurrent();
        setIsConnecting(true);
        try {
          await activeRoom.connect(liveKitUrl, token);
          assertCurrent();
          lastConnectError = null;
          break;
        } catch (err) {
          assertCurrent();
          lastConnectError = err;
          // Leave the room object in a clean state for the next attempt.
          try {
            await activeRoom.disconnect();
          } catch {
            // Room may not be connected yet; nothing to tear down.
          }
        }
      }

      if (lastConnectError) {
        throw new Error(
          `Could not connect to LiveKit at ${liveKitUrl} after 3 attempts. Check that the VANTA frontend URL and backend LiveKit credentials belong to the same LiveKit Cloud project, then retry. Connection detail: ${lastConnectError instanceof Error ? lastConnectError.message : String(lastConnectError)}`
        );
      }

      assertCurrent();
      if (publish) {
        const previewVideo = publish.mediaStream?.getVideoTracks()[0];
        const previewAudio = publish.mediaStream?.getAudioTracks()[0];
        if (publish.camera && (!previewVideo || previewVideo.readyState !== 'live')) throw new Error('Camera track is not live');
        if (publish.microphone && (!previewAudio || previewAudio.readyState !== 'live')) throw new Error('Microphone track is not live');

        // Build capture options from the PREVIEW track's actual device/resolution.
        // This is what actually preserves the camera the user chose (deviceId)
        // AND the captured resolution through publish — LiveKit would otherwise
        // re-acquire the default front camera at 720p.
        let cameraCaptureOptions: VideoCaptureOptions | undefined;
        if (publish.camera && previewVideo) {
          const settings = typeof previewVideo.getSettings === 'function' ? previewVideo.getSettings() : null;
          const deviceId = publish.cameraDeviceId ?? settings?.deviceId;
          // Prefer the dimensions the preview is actually capturing at; fall
          // back to a 1080p ideal so weak webcams still publish sharply.
          cameraCaptureOptions = {
            deviceId: deviceId ? { ideal: deviceId } : undefined,
            facingMode:
              settings?.facingMode === 'environment'
                ? 'environment'
                : settings?.facingMode === 'user'
                  ? 'user'
                  : undefined,
            resolution: {
              width: settings?.width ?? VideoPresets.h1080.resolution.width,
              height: settings?.height ?? VideoPresets.h1080.resolution.height,
              frameRate: settings?.frameRate ?? VideoPresets.h1080.resolution.frameRate,
            },
          };
          // Remember the granted device/orientation so a camera toggle (off→on)
          // re-acquires the same natural framing instead of the room's default.
          lastCameraOptionsRef.current = cameraCaptureOptions;
        }

        // Same treatment for the microphone: carry the PREVIEW audio track's
        // actual device (and the same echo/suppression processing the preview
        // used) into the LiveKit published track. Without the deviceId, LiveKit
        // re-acquires the OS default mic, which on phones with earbuds/headsets
        // is a DIFFERENT microphone than the one the user granted — the user
        // speaks but the published track is silent. Carrying the granted device
        // keeps the published mic identical to the verified preview mic.
        let microphoneCaptureOptions: AudioCaptureOptions | undefined;
        if (publish.microphone && previewAudio) {
          const settings = typeof previewAudio.getSettings === 'function' ? previewAudio.getSettings() : null;
          const micDeviceId = publish.microphoneDeviceId ?? settings?.deviceId;
          microphoneCaptureOptions = {
            deviceId: micDeviceId ? { ideal: micDeviceId } : undefined,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          };
        }

        const publishOptions: TrackPublishOptions = {
          videoEncoding: liveEncodingForCapture(cameraCaptureOptions?.resolution?.width, cameraCaptureOptions?.resolution?.height),
          ...LIVE_VIDEO_PUBLISH_OPTIONS,
        };

        // LiveKit acquires the same selected hardware after the verified preview
        // tracks are released. This avoids two simultaneous captures of one camera.
        publish.mediaStream?.getTracks().forEach(track => track.stop());
        const [cameraPub, micPub] = await settleMediaPair(
          publish.camera
            ? activeRoom.localParticipant.setCameraEnabled(true, cameraCaptureOptions, publishOptions)
            : Promise.resolve(undefined),
          publish.microphone
            ? activeRoom.localParticipant.setMicrophoneEnabled(true, microphoneCaptureOptions)
            : Promise.resolve(undefined),
        );

        assertCurrent();
        if (publish.camera) {
          let pub = cameraPub;
          if (!pub) {
            // find the camera publication (setCameraEnabled may resolve before
            // the publication is observable through isCameraEnabled).
            for (const publication of activeRoom.localParticipant.videoTrackPublications.values()) {
              if (publication.source === Track.Source.Camera) { pub = publication; break; }
            }
          }
          const mt = pub?.track?.mediaStreamTrack;
          if (!mt || mt.readyState !== 'live') throw new Error('Camera was not published');
          await applyContinuousAutofocus(mt);
        }
        assertCurrent();
        if (publish.microphone) {
          let mpub = micPub;
          if (!mpub) {
            // find the microphone publication the same way as the camera above.
            for (const publication of activeRoom.localParticipant.audioTrackPublications.values()) {
              if (publication.source === Track.Source.Microphone) { mpub = publication; break; }
            }
          }
          const mt = mpub?.track?.mediaStreamTrack;
          if (!mt || mt.readyState !== 'live') throw new Error('Microphone was not published');
        }
      }
      
      assertCurrent();
      setLocalParticipant(activeRoom.localParticipant);
      updateParticipants(activeRoom);

      const cam = activeRoom.localParticipant?.isCameraEnabled ?? false;
      const mic = activeRoom.localParticipant?.isMicrophoneEnabled ?? false;
      setIsCameraOn(cam);
      setIsMicrophoneOn(mic);
      setIsConnecting(false);

    } catch (err: any) {
      if (generation === generationRef.current) {
        console.error('LiveKit connection error:', err);
        roomRef.current = null;
        resetRoomState();
        setLiveKitToken(null);
        setError(err.message || 'Failed to connect to the stream');
        setIsConnecting(false);
      }
      // A cancelled room may finish connecting/publishing after its initial
      // disconnect. Always tear down that captured room again, never roomRef.
      await closeRoom(currentRoom);
      throw err;
    }
  }, [closeRoom, resetRoomState, updateParticipants]);

  const disconnect = useCallback((): Promise<void> => {
    ++generationRef.current;
    const oldRoom = roomRef.current;
    roomRef.current = null;
    resetRoomState();
    setLiveKitToken(null);
    setIsConnecting(false);
    setError(null);
    return closeRoom(oldRoom);
  }, [closeRoom, resetRoomState]);

  const mediaControls = useRef(new WeakMap<Room, Set<string>>());
  const runMediaControl = useCallback(async (kind: string, action: (target: Room) => Promise<unknown>) => {
    const target = roomRef.current;
    if (!target || target.state !== ConnectionState.Connected) return;
    const generation = generationRef.current;
    const busy = mediaControls.current.get(target) ?? new Set<string>();
    mediaControls.current.set(target, busy);
    if (busy.has(kind)) return;
    busy.add(kind);
    const current = () => roomRef.current === target && generationRef.current === generation;
    try {
      await action(target);
      if (current()) {
        setIsCameraOn(target.localParticipant.isCameraEnabled);
        setIsMicrophoneOn(target.localParticipant.isMicrophoneEnabled);
        setIsScreenSharing(target.localParticipant.isScreenShareEnabled);
      }
    } catch (error) {
      if (current()) console.error('Error changing live media:', error);
    } finally {
      busy.delete(kind);
      if (!current()) await closeRoom(target);
    }
  }, [closeRoom]);

  const toggleCamera = useCallback(() => runMediaControl('camera', target =>
    target.localParticipant.setCameraEnabled(!target.localParticipant.isCameraEnabled, lastCameraOptionsRef.current)), [runMediaControl]);
  const toggleMicrophone = useCallback(() => runMediaControl('microphone', target =>
    target.localParticipant.setMicrophoneEnabled(!target.localParticipant.isMicrophoneEnabled)), [runMediaControl]);
  const screenShare = useCallback(() => runMediaControl('screen', target =>
    target.localParticipant.setScreenShareEnabled(!target.localParticipant.isScreenShareEnabled)), [runMediaControl]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      ++generationRef.current;
      const oldRoom = roomRef.current;
      roomRef.current = null;
      void closeRoom(oldRoom);
    };
  }, [closeRoom]);

  return {
    room,
    token: liveKitToken,
    participants,
    localParticipant,
    connectionState,
    connectionQuality,
    isConnecting,
    error,
    connect,
    disconnect,
    toggleCamera,
    toggleMicrophone,
    screenShare,
    isCameraOn,
    isMicrophoneOn,
    isScreenSharing,
    activeSpeakers,
    participantCount,
  };
}

// Resolve the public signaling endpoint supplied with the server token.
export function getLiveKitUrl(signalingUrl?: string): string {
  const location = typeof window !== 'undefined' ? window.location : undefined;
  return resolveLiveKitUrl({
    signalingUrl,
    configuredUrl: process.env.NEXT_PUBLIC_LIVEKIT_URL,
    development: process.env.NODE_ENV === 'development',
    hostname: location?.hostname,
    secure: location?.protocol === 'https:',
  });
}

export async function getLiveKitToken(streamId: string, token: string, role: 'host' | 'viewer' = 'viewer'): Promise<{ token: string; signalingUrl?: string }> {
  const endpoint = role === 'host' ? `/api/live/${streamId}/host-token` : `/api/live/${streamId}/viewer-token`;
  return apiGet<{ token: string; signalingUrl?: string }>(endpoint, token);
}
