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
    expect(css).toMatch(/bottom: 81%;[\s\S]*?left: -3%;[\s\S]*?width: 112%;/);
    expect(css).toMatch(/\[data-vanta-home-feed-paint\] \{\s*padding-top: 24px;\s*margin-top: -24px;/);
    expect(css).toMatch(/\[data-vanta-story-scroll\] \{\s*padding-top: 24px;\s*margin-top: -24px;/);
    expect(source).toContain('data-vanta-home-feed-card="" className="vanta-content-reveal flow-root"');
    expect(source).toContain('data-vanta-home-feed-paint=""');
    expect(read('src/components/ui/Avatar.tsx')).toContain('data-vanta-avatar=""');
    expect(read('src/components/ui/StoryCircle.tsx')).toContain('data-vanta-story-circle=""');
  });

  it('never replaces normal status rings with a festive frame', () => {
    const tray = read('src/components/story/StoryTray.tsx');
    const card = read('src/components/story/StoryCard.tsx');
    expect(tray).not.toContain('festiveFrame');
    expect(tray).not.toContain('festiveOwn');
    expect(card).not.toContain('data-festive-avatar-frame');
    expect(card).toContain('active={hasUnviewed}');
    expect(card).toContain('aria-label="Add a Status or Story"');
    expect(tray.match(/data-vanta-story-scroll=""/g)).toHaveLength(2);
  });
});
