import { describe, expect, it } from 'vitest';
import { liveCaptureQuality, liveEncodingTier, sameMediaTracks, reconcileLiveMedia } from './livePerformance';

describe('live performance policy', () => {
  it('uses balanced Auto while retaining explicit capture settings', () => {
    expect(liveCaptureQuality('auto')).toBe('720p');
    for (const quality of ['480p', '720p', '1080p'] as const) expect(liveCaptureQuality(quality)).toBe(quality);
  });
  it('selects encoding from actual capture, independent of orientation', () => {
    expect(liveEncodingTier()).toBe('720p');
    expect(liveEncodingTier({width:0,height:1080})).toBe('720p');
    expect(liveEncodingTier({width:720,height:1280})).toBe('720p');
    expect(liveEncodingTier({width:1280,height:720})).toBe('720p');
    expect(liveEncodingTier({width:480,height:854})).toBe('480p');
    expect(liveEncodingTier({width:1920,height:1080})).toBe('1080p');
  });
  it('retains identical tracks despite reordering and detects replacement', () => {
    const a = {id:'a',readyState:'live'} as MediaStreamTrack, b = {id:'b',readyState:'live'} as MediaStreamTrack;
    const replacement = {id:'a',readyState:'live'} as MediaStreamTrack;
    const stream = {getTracks:()=>[a,b]} as MediaStream;
    expect(sameMediaTracks([a,b],[b,a])).toBe(true);
    expect(reconcileLiveMedia(stream,[b,a,a])).toBe(stream);
    expect(reconcileLiveMedia(stream,[])).toBeNull();
    expect(sameMediaTracks([a,b],[replacement,b])).toBe(false);
    expect(sameMediaTracks([a,b],[a])).toBe(false);
    expect(sameMediaTracks([a,b],[a,a])).toBe(false);
  });
});
