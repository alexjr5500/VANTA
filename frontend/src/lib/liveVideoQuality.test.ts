import { describe, expect, it } from 'vitest';
import { VideoPresets } from 'livekit-client';
import { LIVE_VIDEO_ROOM_OPTIONS, LIVE_VIDEO_PUBLISH_OPTIONS, liveEncodingForCapture, LIVE_FULL_FRAME_FIT } from './liveVideoQuality';

describe('VANTA Live video quality policy', () => {
  it('does not run element-based adaptive streaming on raw MediaStreams', () => {
    expect(LIVE_VIDEO_ROOM_OPTIONS).toEqual({ adaptiveStream: false, dynacast: true });
  });
  it('keeps simulcast and balanced congestion handling enabled', () => {
    expect(LIVE_VIDEO_PUBLISH_OPTIONS).toEqual({ degradationPreference: 'balanced', simulcast: true });
  });
  it('matches encoding to landscape and portrait captures', () => {
    expect(liveEncodingForCapture(320, 180)).toEqual({ maxBitrate: 500_000, maxFramerate: 30 });
    expect(liveEncodingForCapture(854, 480)).toEqual({ maxBitrate: 500_000, maxFramerate: 30 });
    expect(liveEncodingForCapture(480, 854)).toEqual({ maxBitrate: 500_000, maxFramerate: 30 });
    expect(liveEncodingForCapture(1280, 720)).toEqual(VideoPresets.h720.encoding);
    expect(liveEncodingForCapture(720, 1280)).toEqual(VideoPresets.h720.encoding);
    expect(liveEncodingForCapture(1920, 1080)).toEqual(VideoPresets.h1080.encoding);
    expect(liveEncodingForCapture(1080, 1920)).toEqual(VideoPresets.h1080.encoding);
  });
  it('uses a conservative encoding budget for unknown capture dimensions', () => {
    expect(liveEncodingForCapture()).toEqual(VideoPresets.h720.encoding);
    expect(liveEncodingForCapture(NaN, 1080)).toEqual(VideoPresets.h720.encoding);
  });
  it('never crops the main full-frame video on phones', () => {
    expect(LIVE_FULL_FRAME_FIT).toBe('object-contain object-center');
  });
});
