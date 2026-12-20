import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('Home Christmas decoration', () => {
  const source = read('src/app/home/page.tsx');

  it('keeps status circles, feed filters and posts in order without a seasonal banner', () => {
    const stories = source.indexOf('<StoryTray ');
    const live = source.indexOf('<LiveStrip ');
    const filters = source.indexOf('<HomeFeedNavigation ');
    const feed = source.indexOf('{loading && !items.length ? <FeedSkeleton/>');
    expect(stories).toBeGreaterThan(-1);
    expect(live).toBeGreaterThan(stories);
    expect(filters).toBeGreaterThan(live);
    expect(feed).toBeGreaterThan(filters);
    expect(source).not.toContain('<HomeFestiveBrand');
    expect(source).not.toContain('<SeasonalBanner');
  });

  it('scopes avatar hats and snowfall to eligible Christmas Home viewers', () => {
    expect(source).toContain("events.find(event => event.kind === 'christmas')");
    expect(source).toContain('data-vanta-home-christmas={showChristmas');
    expect(source).toContain('const showChristmas = !!christmasScope && !highContrast;');
    expect(source).toContain('<HomeChristmasSnow scope={showChristmas && !reducedMotion ? christmasScope : null}');
    const css = read('src/components/celebrations/celebrations.css');
    expect(css).toContain('[data-vanta-home-christmas="on"] [data-vanta-avatar]::before');
    expect(css).toContain('[data-vanta-home-christmas="on"] [data-vanta-story-circle]::before');
    expect(css).toContain('[data-vanta-home-christmas="on"] [data-vanta-story-circle] [data-vanta-avatar]::before { display: none; }');
    expect(css).toMatch(/\.vanta-home-christmas-snow\s*\{[^}]*position: absolute;[^}]*pointer-events: none;/);
    expect(css).toContain('data:image/webp;base64,');
    expect(read('src/components/ui/Avatar.tsx')).toContain('data-vanta-avatar=""');
    expect(read('src/components/ui/StoryCircle.tsx')).toContain('data-vanta-story-circle=""');
  });
});
