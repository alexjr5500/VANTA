import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { STORY_BACKGROUNDS } from '../components/story/storyPresets';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const rgb = (hex: string) => hex.slice(1).match(/../g)!.map(channel => parseInt(channel, 16));
const luminance = (channels: number[]) => channels.map(channel => {
  const v = channel / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);

function contrast(ink: string, background: string, opacity = 1) {
  const bg = rgb(background);
  const a = luminance(rgb(ink).map((value, i) => value * opacity + bg[i] * (1 - opacity)));
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe('composer readability', () => {
  it('maintains readable Status placeholder contrast at every preset color stop', () => {
    for (const background of STORY_BACKGROUNDS) {
      const stops = background.css.match(/#[0-9a-f]{6}/gi) || [];
      expect(stops.length).toBeGreaterThan(0);
      for (const stop of stops) expect(contrast(background.ink, stop, 0.9)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('keeps composer accent and error labels readable on light and dark surfaces', () => {
    for (const bg of ['#eaeaed', '#f4f4f6']) {
      expect(contrast('#75570a', bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast('#922b35', bg)).toBeGreaterThanOrEqual(4.5);
    }
    for (const bg of ['#1f2630', '#121719']) {
      expect(contrast('#dfbd55', bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast('#ff9b9b', bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('uses theme-aware placeholders and accessible readable counters', () => {
    const post = read('src/components/create/CreatePostModal.tsx');
    const text = read('src/components/story/TextStoryEditor.tsx');
    const status = read('src/components/story/StatusComposer.tsx');
    const counter = read('src/components/create/CharacterCounter.tsx');
    const css = read('src/app/globals.css');
    expect(post).toContain('placeholder:text-[var(--text-secondary)] placeholder:opacity-100');
    expect(text).toContain('placeholder:opacity-90 placeholder:text-current');
    expect(status).toContain('placeholder:text-white/75');
    for (const source of [post, text, status]) expect(source).toContain('aria-describedby={counterId}');
    expect(counter).toContain('text-[13px] font-semibold tabular-nums');
    expect(counter).toContain('over the limit');
    expect(css).toContain('html.light .vanta-post-polish');
    expect(css).toContain('--vanta-composer-accent-ink: #75570a');
    expect(css).toContain('.vanta-status-polish button:focus-visible');
  });
  it('removes writing-field focus boxes without removing button or forced-color focus indicators', () => {
    const css = read('src/app/globals.css');
    expect(css).toMatch(/\.vanta-post-polish textarea:focus,\s*\.vanta-status-polish textarea:focus\s*\{\s*outline: none;\s*box-shadow: none;\s*\}/);
    expect(css).toMatch(/\.vanta-post-polish button:focus-visible,\s*\.vanta-status-polish button:focus-visible\s*\{\s*outline: 2px solid currentColor;/);
    expect(css).toMatch(/@media \(forced-colors: active\)\s*\{\s*\.vanta-post-polish textarea:focus-visible,\s*\.vanta-status-polish textarea:focus-visible\s*\{\s*outline: 2px solid Highlight;/);
  });
});
