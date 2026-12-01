import { describe, expect, it } from 'vitest';
import { sameMediaTracks, reconcileLiveMedia } from './liveMediaIdentity';
describe('stable live playback', () => {
  it('retains identical tracks across reorder and duplicate events', () => {
    const a = {id:'a',readyState:'live'} as MediaStreamTrack, b = {id:'b',readyState:'live'} as MediaStreamTrack;
    const replacement = {id:'a',readyState:'live'} as MediaStreamTrack;
    const ended = {id:'ended',readyState:'ended'} as MediaStreamTrack;
    const stream = {getTracks:()=>[a,b]} as MediaStream;
    expect(sameMediaTracks([a,b],[b,a])).toBe(true);
    expect(reconcileLiveMedia(stream,[b,a,a,ended])).toBe(stream);
    expect(reconcileLiveMedia(stream,[ended])).toBeNull();
    expect(sameMediaTracks([a,b],[replacement,b])).toBe(false);
    expect(sameMediaTracks([a,b],[a])).toBe(false);
    expect(sameMediaTracks([a,b],[a,a])).toBe(false);
  });
});
