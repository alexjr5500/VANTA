import { describe, expect, it } from 'vitest';
import { publicVideoPoster, videoPosterCandidates, isVideoMediaSource } from './postVideoPoster';

const original = 'https://res.cloudinary.com/demo/video/upload/v123/vanta/post-video/clip.mp4';
const generated = 'https://res.cloudinary.com/demo/video/upload/so_0,c_limit,w_640,q_auto/v123/vanta/post-video/clip.jpg';

describe('public video poster fallback', () => {
  it('uses a small frame from the original video asset', () => {
    expect(publicVideoPoster(original)).toBe(generated);
    expect(videoPosterCandidates(original)).toEqual([generated]);
    expect(videoPosterCandidates(original, 'https://example.com/creator.jpg')).toEqual(['https://example.com/creator.jpg', generated]);
  });
  it('does not rewrite private, signed, transformed, or foreign sources', () => {
    for (const source of [
      original.replace('/upload/', '/authenticated/'),
      original.replace('/upload/', '/upload/c_limit/'),
      original + '?token=private',
      original.replace('res.cloudinary.com', 'example.com'),
      original.replace('https:', 'http:'),
      'https://res.cloudinary.com/demo/video/upload/s--signature--/v123/clip.mp4',
    ]) expect(publicVideoPoster(source)).toBe('');
  });
  it('rejects video sources, generic play artwork and duplicates as posters', () => {
    expect(isVideoMediaSource('https://example.com/clip.m3u8?token=abc')).toBe(true);
    expect(videoPosterCandidates(original, original)).toEqual([generated]);
    expect(videoPosterCandidates(original, 'https://example.com/video-placeholder.png')).toEqual([generated]);
    expect(videoPosterCandidates(original, generated)).toEqual([generated]);
  });
});
