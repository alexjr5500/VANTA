import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import tailwindConfig from '../../tailwind.config';
import { ACCENTS, appearanceBootstrapScript, normalizeAccent } from './appearanceAccent';
import VerificationBadge from '../components/ui/VerificationBadge';

const source = join(__dirname, '..');
const css = readFileSync(join(source, 'app/globals.css'), 'utf8');

describe('account accent coverage', () => {
  const paletteSelector = (accent: string) => accent === 'gold' ? ':root' : `html[data-accent="${accent}"]`;
  const expectedBase = {
    gold: '201 162 39', violet: '167 139 250', sapphire: '96 165 250',
    emerald: '52 211 153', ruby: '248 113 113', rose: '244 114 182', platinum: '203 213 225',
  };
  const rgbToHex = (value: string) => '#' + value.split(' ').map(channel => Number(channel).toString(16).padStart(2, '0')).join('');

  it('defines every shared RGB utility in all seven distinct palettes', () => {
    const values = new Map(ACCENTS.map(accent => [paletteSelector(accent), new Map<string, string>()]));
    postcss.parse(css).walkRules(rule => {
      const palette = values.get(rule.selector);
      if (palette) rule.walkDecls(/^--theme-accent-.*-rgb$/, decl => { palette.set(decl.prop, decl.value); });
    });
    const colors = tailwindConfig.theme?.extend?.colors as Record<string, Record<string, string>>;
    const utilities = colors['theme-accent'];
    expect(Object.keys(utilities).length).toBeGreaterThan(7);
    for (const [name, definition] of Object.entries(utilities)) {
      const token = `--theme-accent-${name}-rgb`;
      expect(definition).toContain(`var(${token})`);
      const shades = ACCENTS.map(accent => {
        const value = values.get(paletteSelector(accent))?.get(token);
        expect(value, `${accent} ${token}`).toMatch(/^\d+ \d+ \d+$/);
        const [r, g, b] = value!.split(' ').map(Number);
        expect([r, g, b].every(channel => channel >= 0 && channel <= 255)).toBe(true);
        const hueMatches = {
          gold: r > g && g > b,
          violet: b > r && r > g,
          sapphire: b > g && g > r,
          emerald: g > b && b > r,
          ruby: r > g && r > b,
          rose: r > b && b > g,
          platinum: b > g && g > r && b - r <= 40,
        };
        expect(hueMatches[accent], `${accent} ${token}: ${value}`).toBe(true);
        return value;
      });
      expect(new Set(shades).size, token).toBe(ACCENTS.length);
    }
    const page = readFileSync(join(source, 'app/settings/appearance/page.tsx'), 'utf8');
    for (const accent of ACCENTS) {
      expect(values.get(paletteSelector(accent))?.get('--theme-accent-base-rgb')).toBe(expectedBase[accent]);
      expect(page).toContain(`value: '${accent}',`);
      expect(page).toContain(`swatch: 'bg-[${rgbToHex(expectedBase[accent])}]'`);
    }
  });

  it('gives every non-Gold palette the same complete set of legacy aliases', () => {
    const values = new Map(ACCENTS.filter(accent => accent !== 'gold').map(accent => [paletteSelector(accent), new Map<string, string>()]));
    postcss.parse(css).walkRules(rule => {
      const aliases = values.get(rule.selector);
      if (aliases) rule.walkDecls(/^--/, declaration => { aliases.set(declaration.prop, declaration.value); });
    });
    const violet = values.get(paletteSelector('violet'))!;
    expect(violet.size).toBeGreaterThan(40);
    for (const accent of ACCENTS.filter(accent => accent !== 'gold')) {
      const aliases = values.get(paletteSelector(accent))!;
      expect(new Set(aliases.keys()), accent).toEqual(new Set(violet.keys()));
      expect(aliases.get('--vanta-gold')).toBe(rgbToHex(expectedBase[accent]));
      expect(aliases.get('--active')).toBe('var(--vanta-gold)');
      expect(aliases.get('--settings-accent')).toBe('var(--active)');
      expect(aliases.get('--vc-gold')).toBe('var(--active)');
      expect(aliases.get('--gradient-gold')).toContain(rgbToHex(expectedBase[accent]));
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

  it.each([...ACCENTS, 'monochrome', 'unknown', null])('restores %s before hydration', (accent) => {
    const dataset: Record<string, string> = {};
    runInNewContext(appearanceBootstrapScript, {
      localStorage: { getItem: () => accent },
      document: { documentElement: { dataset } },
    });
    expect(dataset.accent).toBe(normalizeAccent(accent) ?? 'gold');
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

  it('renders Gold verification permanently gold and Blue verification permanently blue', () => {
    const gold = renderToStaticMarkup(createElement(VerificationBadge, { type: 'GOLD' }));
    const blue = renderToStaticMarkup(createElement(VerificationBadge, { type: 'BLUE' }));
    for (const name of ['bright', 'base', 'deep']) {
      expect(gold).toContain(`stop-color="var(--badge-gold-${name})"`);
    }
    expect(gold).not.toContain('--theme-accent-');
    expect(blue).toContain('stop-color="#C7E6FF"');
    expect(blue).toContain('stop-color="#9BD0FF"');
    expect(blue).toContain('stop-color="#78B8F2"');
    const fixed = new Map<string, string>();
    postcss.parse(css).walkRules(rule => {
      rule.walkDecls(/^--badge-gold-/, decl => {
        expect(rule.selector).toBe(':root');
        expect(fixed.has(decl.prop)).toBe(false);
        fixed.set(decl.prop, decl.value);
      });
    });
    expect(fixed.get('--badge-gold-bright')).toBe('#dfbd55');
    expect(fixed.get('--badge-gold-base')).toBe('#c9a227');
    expect(fixed.get('--badge-gold-deep')).toBe('#a48220');
    expect(css).toMatch(/\.verified-badge-gold\s*\{[^}]+background: var\(--badge-gold-gradient\)/);
    expect(css).toMatch(/\.level-badge-gold\s*\{[^}]+background: var\(--badge-gold-gradient\)/);
  });

  it('keeps story rings theme-driven', () => {
    const story = readFileSync(join(source, 'components/ui/StoryCircle.tsx'), 'utf8');
    expect(story).toContain('conic-gradient(from_210deg_at_50%_50%,rgb(var(--theme-accent-bright-rgb))');
    expect(readFileSync(join(source, 'components/story/StoryCard.tsx'), 'utf8')).toContain('stroke="rgb(var(--theme-accent-bright-rgb))"');
  });
});
