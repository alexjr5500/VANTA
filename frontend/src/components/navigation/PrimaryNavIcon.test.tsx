import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PrimaryNavIcon } from './PrimaryNavIcon';
import { PRIMARY_NAVIGATION, activePrimaryNavigation } from '@/lib/primaryNavigation';

describe('VANTA solid primary navigation', () => {
  for (const item of PRIMARY_NAVIGATION) {
    it(`uses independent neutral outline and solid gold states for ${item.label}`, () => {
      const inactive = renderToStaticMarkup(<PrimaryNavIcon name={item.key} active={false}/>);
      const active = renderToStaticMarkup(<PrimaryNavIcon name={item.key} active/>);
      expect(inactive).toContain('data-active="false"');
      expect(active).toContain('data-active="true"');
      expect(inactive).toMatch(/data-icon-layer="outline"[^>]+opacity="1"/);
      expect(inactive).toMatch(/data-icon-layer="solid"[^>]+opacity="0"/);
      expect(active).toMatch(/data-icon-layer="outline"[^>]+opacity="0"/);
      expect(active).toMatch(/data-icon-layer="solid"[^>]+opacity="1"/);
      expect(active).toContain('color="var(--active)" fill="currentColor"');
      expect(active).toContain('color="var(--text-secondary)" fill="none"');
      expect(active).toContain('viewBox="0 0 24 24" width="24" height="24"');
      expect(active).toContain('aria-hidden="true"');
      expect(active).toContain('motion-safe:transition-opacity');
      expect(activePrimaryNavigation(item.href)).toBe(item.key);
      expect(activePrimaryNavigation(item.href + '/nested')).toBe(item.key);
    });
  }
  it('cuts out the compass needle and reels play symbol from solid artwork', () => {
    for (const name of ['discover', 'reels'] as const) {
      expect(renderToStaticMarkup(<PrimaryNavIcon name={name} active/>)).toContain('fill-rule="evenodd"');
    }
  });
  it('selects exactly one primary route and never mislabels a secondary page', () => {
    for (const { href, key } of PRIMARY_NAVIGATION) {
      expect(PRIMARY_NAVIGATION.filter(item => item.key === activePrimaryNavigation(href))).toHaveLength(1);
      expect(activePrimaryNavigation(href)).toBe(key);
    }
    for (const route of ['/notifications', '/balance', '/settings', '/chatty', '/profile-old', null, undefined]) {
      expect(activePrimaryNavigation(route)).toBeNull();
    }
  });
});
