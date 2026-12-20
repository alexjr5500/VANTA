import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Home celebration placement', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/app/home/page.tsx'), 'utf8');

  it('keeps the Stories and Status tray and feed filters above the single seasonal banner', () => {
    const stories = source.indexOf('<StoryTray ');
    const live = source.indexOf('<LiveStrip ');
    const filters = source.indexOf('<HomeFeedNavigation ');
    const banner = source.indexOf('<HomeFestiveBrand />');
    const feed = source.indexOf('{loading && !items.length ? <FeedSkeleton/>');
    expect(stories).toBeGreaterThan(-1);
    expect(live).toBeGreaterThan(stories);
    expect(filters).toBeGreaterThan(live);
    expect(banner).toBeGreaterThan(filters);
    expect(feed).toBeGreaterThan(banner);
    expect(source.match(/<HomeFestiveBrand\s*\/>/g)).toHaveLength(1);
  });
});
