import { describe, expect, it } from 'vitest';
import { featureCopy, featuredContent, featureDestination } from './discoverPresentation';

const empty = { live: [], reels: [], trending: [], posts: [], creators: [] };
const media = (item: Record<string, any>) => item.thumbnail || '';

describe('Discover feature presentation', () => {
  it('retains the current feature priority and identifies the source collection', () => {
    const live = { id: 'live-stream' };
    const reel = { id: 'video-reel' };
    const post = { id: 'post', thumbnail: 'image' };
    const creator = { username: 'creator' };
    const sources = { live: [live], reels: [reel], trending: [post], posts: [], creators: [creator] };
    expect(featuredContent(sources, media)).toEqual({ kind: 'live', item: live });
    expect(featuredContent({ ...sources, live: [] }, media)).toEqual({ kind: 'reel', item: reel });
    expect(featuredContent({ ...sources, live: [], reels: [] }, media)).toEqual({ kind: 'post', item: post });
    expect(featuredContent({ ...empty, creators: [creator] }, media)).toEqual({ kind: 'creator', item: creator });
    expect(featuredContent(empty, media)).toBeUndefined();
  });
  it('prefers a reel with a real preview without hiding other reels', () => {
    const missing = { id: 'missing' };
    const previewable = { id: 'preview', thumbnail: 'image' };
    expect(featuredContent({ ...empty, reels: [missing, previewable] }, media, item => Boolean(media(item)))?.item).toBe(previewable);
    expect(featuredContent({ ...empty, reels: [missing] }, media, () => false)?.item).toBe(missing);
  });
  it('does not let a posterless Reel displace an available image-backed feature', () => {
    const reel = { id: 'missing' };
    const post = { id: 'post', thumbnail: 'image' };
    const videoPost = { id: 'unpreviewable', thumbnail: 'video' };
    const sources = { ...empty, reels: [reel], trending: [videoPost, post] };
    expect(featuredContent(sources, media, () => false, item => media(item) === 'image')).toEqual({ kind: 'post', item: post });
    expect(featuredContent(sources, media, () => false, () => false)).toEqual({ kind: 'reel', item: reel });
  });
  it('chooses media-backed posts without inserting placeholder content', () => {
    const post = { id: 'post', thumbnail: 'image' };
    expect(featuredContent({ ...empty, trending: [{ id: 'text-only' }], posts: [post] }, media)?.item).toBe(post);
  });
  it('shows one clean title and real creator metadata, not repeated descriptions', () => {
    const result = featureCopy({ kind: 'reel', item: { title: 'A real title', caption: 'Long original caption', description: 'Long original caption', author: { fullName: 'ANIME', username: 'anime' } } });
    expect(result.title).toBe('A real title');
    expect(result.meta).toBe('ANIME · Reel');
    expect(result).not.toHaveProperty('description');
  });
  it('falls back to the caption rather than displaying an untitled Reel', () => {
    expect(featureCopy({ kind: 'reel', item: { title: 'Untitled Reel', caption: 'Actual\n caption' } }).title).toBe('Actual caption');
    expect(featureCopy({ kind: 'reel', item: {} }).title).toBe('Reel');
  });
  it('routes known source types even when the API does not provide type or duration', () => {
    expect(featureDestination({ kind: 'reel', item: { id: 'video-abc' } })).toBe('/reels?reel=abc');
    expect(featureDestination({ kind: 'live', item: { id: 'live-stream' } })).toBe('/live/stream');
    expect(featureDestination({ kind: 'creator', item: { username: 'creator' } })).toBe('/profile/creator');
    expect(featureDestination({ kind: 'post', item: { id: 'post' } })).toBeUndefined();
    expect(featureDestination({ kind: 'reel', item: {} })).toBeUndefined();
  });
});
