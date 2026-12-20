import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import AppearanceSettingsPage from '../app/settings/appearance/page';

const preference = vi.hoisted(() => ({ accent: 'gold', density: 'compact' }));
vi.mock('@/context/ThemeContext', () => ({ useTheme: () => ({ ...preference, setAccent: vi.fn(), setDensity: vi.fn() }) }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ token: 'test' }) }));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ error: vi.fn() }) }));
vi.mock('@/context/AccessibilityContext', () => ({ useAccessibility: () => ({ reducedMotion: false, toggleReducedMotion: vi.fn() }) }));
vi.mock('@/lib/apiClient', () => ({ apiGet: vi.fn(), apiPut: vi.fn() }));
vi.mock('@/lib/suspensionActions', () => ({ blockSuspendedAction: vi.fn() }));
vi.mock('@/lib/i18n/useLocalizedUiText', () => ({ useLocalizedUiText: () => (label: string) => label }));
vi.mock('@/components/ui/PageHeader', () => ({ default: () => null }));
vi.mock('@/components/settings/SettingsUI', () => ({ ToggleRow: () => null, SettingsLink: () => null }));
vi.mock('@/components/celebrations/CelebrationPreferences', () => ({ default: () => null }));

const palette = [
  ['gold', 'Gold'], ['violet', 'Violet Purple'], ['sapphire', 'Sapphire Blue'],
  ['emerald', 'Emerald Green'], ['ruby', 'Ruby Red'], ['rose', 'Rose Quartz'], ['platinum', 'Platinum Silver'],
];

const markup = () => renderToStaticMarkup(createElement(AppearanceSettingsPage));

describe('Appearance settings palette and preview', () => {
  it.each(palette)('renders %s as the selected accessible swatch and labels the preview', (value, label) => {
    preference.accent = value;
    preference.density = 'compact';
    const html = markup();
    for (const [, name] of palette) {
      const button = html.match(new RegExp('<button[^>]*aria-label="' + name + '"[^>]*>'))?.[0];
      expect(button).toContain('aria-pressed="' + (name === label) + '"');
      expect(button).toContain('disabled'); // await account hydration
    }
    expect(html).toContain('aria-label="Appearance preview: ' + label + ', Compact"');
    expect(html.match(/role="img"[^>]+/)?.[0]).toContain('gap-2.5 p-3');
  });

  it('uses visibly different spacing for Comfortable and a non-interactive sample', () => {
    preference.accent = 'gold';
    preference.density = 'comfortable';
    const html = markup();
    expect(html).toContain('aria-label="Appearance preview: Gold, Comfortable"');
    expect(html.match(/role="img"[^>]+/)?.[0]).toContain('gap-4 p-4');
    expect(html).not.toMatch(/<button[^>]*>Follow<\/button>/);
    expect(html).not.toContain('VANTA uses its slate dark theme');
  });
});
