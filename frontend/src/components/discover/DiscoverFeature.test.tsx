import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { DiscoverFeature } from './DiscoverFeature';
import type { DiscoverFeatureData } from '@/lib/discoverPresentation';

const render = (feature?: DiscoverFeatureData) => renderToStaticMarkup(<DiscoverFeature feature={feature}
  mediaOf={item => item.thumbnail || ''} videoSourceOf={item => item.videoUrl || ''}
  thumbnailOf={item => item.thumbnail || ''} open={() => {}}/>);

describe('Discover media-first feature', () => {
  it('renders no fake feature on an empty feed', () => expect(render()).toBe(''));
  it('renders one bounded title and creator metadata plus a compact fallback', () => {
    const html = render({ kind: 'reel', item: { title: 'A real title', description: 'Long duplicate description', videoUrl: 'https://example.test/reel.mp4', author: { username: 'anime' } } });
    expect(html).toContain('Discover pick');
    expect(html).toContain('data-discover-feature-title');
    expect(html).toContain('truncate-2');
    expect(html).toContain('A real title');
    expect(html).toContain('anime · Reel');
    expect(html).not.toContain('Long duplicate description');
    expect(html).toContain('data-discover-feature-compact');
    expect(html).not.toContain('data-discover-feature-media');
    expect(html).not.toContain('<video');
    expect(html).not.toContain('src="https://example.test/reel.mp4"');
  });
  it('uses a real poster when one is supplied without requesting the video', () => {
    const html = render({ kind: 'reel', item: { title: 'Real Reel', videoUrl: 'https://example.test/reel.mp4', thumbnail: 'https://example.test/poster.jpg' } });
    expect(html).toContain('src="https://example.test/poster.jpg"');
    expect(html).toContain('data-discover-feature-media');
    expect(html).not.toContain('data-discover-feature-compact');
    expect(html).not.toContain('src="https://example.test/reel.mp4"');
  });
  it('uses the existing profile avatar for a creator feature', () => {
    const html = render({ kind: 'creator', item: { id: 'creator', fullName: 'Creator name', username: 'creator' } });
    expect(html).toContain('data-vanta-avatar');
    expect(html).toContain('@creator · Creator');
  });
});
