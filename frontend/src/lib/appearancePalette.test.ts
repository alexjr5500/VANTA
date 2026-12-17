import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import tailwindConfig from '../../tailwind.config';
import { appearanceBootstrapScript } from './appearanceAccent';

const source = join(__dirname, '..');
const css = readFileSync(join(source, 'app/globals.css'), 'utf8');

describe('account accent coverage', () => {
  it('defines every shared RGB utility in both palettes, including classic and tinted surfaces', () => {
    const values: Record<string, Map<string, string>> = { ':root': new Map(), 'html[data-accent="violet"]': new Map() };
    postcss.parse(css).walkRules(rule => {
      const palette = values[rule.selector];
      if (palette) rule.walkDecls(/^--theme-accent-.*-rgb$/, decl => { palette.set(decl.prop, decl.value); });
    });
    const colors = tailwindConfig.theme?.extend?.colors as Record<string, Record<string, string>>;
    const utilities = colors['theme-accent'];
    expect(Object.keys(utilities).length).toBeGreaterThan(7);
    for (const [name, definition] of Object.entries(utilities)) {
      const token = `--theme-accent-${name}-rgb`;
      expect(definition).toContain(`var(${token})`);
      const gold = values[':root'].get(token);
      const violet = values['html[data-accent="violet"]'].get(token);
      expect(gold, token).toMatch(/^\d+ \d+ \d+$/);
      expect(violet, token).toMatch(/^\d+ \d+ \d+$/);
      expect(violet, token).not.toBe(gold);
      const [red, green, blue] = violet!.split(' ').map(Number);
      expect(blue, token).toBeGreaterThan(red);
      expect(red, token).toBeGreaterThan(green);
    }
  });

  it.each(['gold', 'violet', 'monochrome', null])('restores %s before hydration', (accent) => {
    const dataset: Record<string, string> = {};
    runInNewContext(appearanceBootstrapScript, {
      localStorage: { getItem: () => accent },
      document: { documentElement: { dataset } },
    });
    expect(dataset.accent).toBe(accent === 'violet' || accent === 'monochrome' ? 'violet' : 'gold');
  });

  it('does not reintroduce hard-coded brand gold utilities in application chrome', () => {
    const leaks: string[] = [];
    const walk = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) { walk(path); continue; }
        if (!/\.(tsx?|css)$/.test(entry.name) || /\.(test|spec)\./.test(entry.name)) continue;
        // The explicit gold swatch, selectable user artwork, and gift assets are
        // independently colored content, not account-theme UI accents.
        if (/settings\/appearance\/page\.tsx|storyPresets\.ts|GiftArtwork|GiftScene3D|GiftAnimationOverlay/.test(path)) continue;
        const text = readFileSync(path, 'utf8');
        if (/(?:bg|text|border|ring|outline|accent|from|via|to|stroke|fill|shadow)-\[#(?:c9a227|dfbd55|d6a83f|f2c75c|d9a83f|b78929|e0bb4f|d4af37|e4c65d|fbbf24)\]/i.test(text)) {
          leaks.push(path.replace(source, ''));
        }
      }
    };
    walk(source);
    expect(leaks).toEqual([]);
  });

  it('keeps the verification seal and story rings theme-driven without altering blue verification', () => {
    const badge = readFileSync(join(source, 'components/ui/VerificationBadge.tsx'), 'utf8');
    expect(badge).toContain("color: 'rgb(var(--theme-accent-bright-rgb))'");
    expect(badge).toContain("color: 'rgb(var(--theme-accent-base-rgb))'");
    expect(badge).toContain("color: '#C7E6FF'");
    const story = readFileSync(join(source, 'components/ui/StoryCircle.tsx'), 'utf8');
    expect(story).toContain('conic-gradient(from_210deg_at_50%_50%,rgb(var(--theme-accent-bright-rgb))');
    expect(readFileSync(join(source, 'components/story/StoryCard.tsx'), 'utf8')).toContain('stroke="rgb(var(--theme-accent-bright-rgb))"');
  });
});
