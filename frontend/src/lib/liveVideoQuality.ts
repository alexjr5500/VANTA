import { VideoPresets } from 'livekit-client';

/**
 * VANTA's video elements render combined native MediaStreams through srcObject.
 * They do not register LiveKit element attachments, so SDK visibility-based
 * adaptiveStream is incompatible with this renderer. Simulcast and network
 * congestion adaptation remain active; viewers request the best available layer.
 */
export const LIVE_VIDEO_ROOM_OPTIONS = {
  adaptiveStream: false,
  dynacast: true,
} as const;

/** Preserve motion as well as sharpness when congestion forces a tradeoff. */
export const LIVE_VIDEO_PUBLISH_OPTIONS = {
  degradationPreference: 'balanced',
  simulcast: true,
} as const;

/** Use the capture's short edge to match encoding budget, independent of
 * portrait or landscape orientation. Do not treat a 480p camera as 1080p. */
export function liveEncodingForCapture(width?: number, height?: number) {
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) {
    return VideoPresets.h720.encoding;
  }
  const shortEdge = Math.min(width, height);
  // This SDK exposes 4:3 and 16:9 preset families, not a portable h480 key.
  // Use an explicit compatible 480p encoding budget rather than dereferencing
  // a missing preset. Network congestion control can reduce it further.
  if (shortEdge <= 480) return { maxBitrate: 500_000, maxFramerate: 30 };
  if (shortEdge <= 720) return VideoPresets.h720.encoding;
  return VideoPresets.h1080.encoding;
}

/** Keep the entire host frame visible on both desktop and portrait phones. */
export const LIVE_FULL_FRAME_FIT = 'object-contain object-center';
