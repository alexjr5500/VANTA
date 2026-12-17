import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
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
      const [goldRed, goldGreen, goldBlue] = gold!.split(' ').map(Number);
      expect(goldRed, token).toBeGreaterThan(goldGreen);
      expect(goldGreen, token).toBeGreaterThan(goldBlue);
      const [red, green, blue] = violet!.split(' ').map(Number);
      expect(blue, token).toBeGreaterThan(red);
      expect(red, token).toBeGreaterThan(green);
    }
  });

  it('compiles old violet/purple utilities and current accents to the same reversible tokens', async () => {
    const compiled = await postcss([tailwindcss({
      ...tailwindConfig,
      content: [{ raw: '<div class="text-violet-500 text-purple-500 text-theme-accent-base bg-violet-500/25 bg-purple-500/25 bg-theme-accent-base/25 shadow-glow-purple"></div>', extension: 'html' }],
    })]).process('@tailwind utilities;', { from: undefined });
    const declarations = new Map<string, string>();
    compiled.root.walkRules(rule => {
      rule.walkDecls(decl => { declarations.set(`${rule.selector}:${decl.prop}`, decl.value); });
    });
    expect(declarations.get('.text-violet-500:color')).toBe(declarations.get('.text-theme-accent-base:color'));
    expect(declarations.get('.text-purple-500:color')).toBe(declarations.get('.text-theme-accent-base:color'));
    expect(declarations.get('.text-theme-accent-base:color')).toContain('--theme-accent-base-rgb');
    expect(declarations.get('.bg-violet-500\\/25:background-color')).toBe(declarations.get('.bg-theme-accent-base\\/25:background-color'));
    expect(declarations.get('.bg-purple-500\\/25:background-color')).toBe(declarations.get('.bg-theme-accent-base\\/25:background-color'));
    expect(declarations.get('.bg-theme-accent-base\\/25:background-color')).toContain('--theme-accent-base-rgb');
    expect(declarations.get('.shadow-glow-purple:--tw-shadow')).toContain('--theme-accent-base-rgb');
  });

  it.each(['gold', 'violet', 'monochrome', null])('restores %s before hydration', (accent) => {
    const dataset: Record<string, string> = {};
    runInNewContext(appearanceBootstrapScript, {
      localStorage: { getItem: () => accent },
      document: { documentElement: { dataset } },
    });
    expect(dataset.accent).toBe(accent === 'violet' || accent === 'monochrome' ? 'violet' : 'gold');
  });

  it('does not reintroduce fixed Gold or Violet interface colors outside palette definitions', () => {
    // Detect the violet hue range rather than only the current accent hex.
    const isViolet = (r: number, g: number, b: number) => {
      const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
      if (max < 26 || delta / max < .22) return false;
      const raw = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
      const hue = (raw * 60 + 360) % 360;
      return hue >= 250 && hue <= 315;
    };
    const containsFixedViolet = (text: string) => {
      for (const [, hex] of text.matchAll(/#([0-9a-f]{6})(?:[0-9a-f]{2})?(?![0-9a-f])/gi)) {
        if (isViolet(...([0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16)) as [number, number, number]))) return true;
      }
      for (const [, r, g, b] of text.matchAll(/rgba?\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)(?=[ ,/)])/gi)) {
        if (isViolet(Number(r), Number(g), Number(b))) return true;
      }
      return false;
    };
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
          leaks.push(path.replace(source, '') + ' (fixed Gold utility)');
        }
        // The palette declarations are intentional; literal purple in any
        // other stylesheet declaration, SVG or inline style is not.
        if (entry.name === 'globals.css') {
          postcss.parse(text).walkRules(rule => {
            if (rule.selector === 'html[data-accent="violet"]' || rule.selector === 'html.light[data-accent="violet"] .vanta-post-polish') return;
            rule.walkDecls(decl => {
              if (containsFixedViolet(decl.value)) leaks.push(path.replace(source, '') + ' (fixed Violet: ' + decl.prop + ')');
            });
          });
        } else if (containsFixedViolet(text)) {
          leaks.push(path.replace(source, '') + ' (fixed Violet)');
        }
      }
    };
    walk(source);
    expect(containsFixedViolet(readFileSync(join(source, '../tailwind.config.ts'), 'utf8'))).toBe(false);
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
