import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Avatar from './Avatar';
import UserAvatar from './UserAvatar';
import { AVATAR_COLORS, avatarColor, avatarInitials } from '@/lib/avatarFallback';
import { DEFAULT_AVATAR } from '@/lib/mediaUrl';

function whiteContrast(hex: string) {
  const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 1.05 / (0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2] + 0.05);
}

describe('personalized VANTA avatars', () => {
  it('uses up to two Unicode initials from public display names and handles', () => {
    expect(avatarInitials('Tarek')).toBe('T');
    expect(avatarInitials('Kehinde Gbemisoye')).toBe('KG');
    expect(avatarInitials('  José   Álvarez  ')).toBe('JÁ');
    expect(avatarInitials('@verifiedyesu')).toBe('V');
    expect(avatarInitials('张 伟')).toBe('张伟');
    expect(avatarInitials('🌸 Dee')).toBe('D');
    expect(avatarInitials('')).toBe('?');
  });

  it('keeps each account color stable despite display name changes, uses a varied palette and meets AA contrast', () => {
    expect(avatarColor('account-1', 'First Name')).toBe(avatarColor('account-1', 'Renamed'));
    expect(avatarColor(undefined, ' @Alex ')).toBe(avatarColor(undefined, 'alex'));
    expect(new Set(Array.from({ length: 32 }, (_, i) => avatarColor('account-' + i))).size).toBeGreaterThan(4);
    for (const color of [...AVATAR_COLORS, avatarColor()]) expect(whiteContrast(color)).toBeGreaterThanOrEqual(4.5);
  });

  it('renders initials, not an image request or old silhouette, for missing and legacy default photos', () => {
    for (const src of [undefined, null, '', DEFAULT_AVATAR]) {
      const markup = renderToStaticMarkup(<Avatar src={src} userId="account-1" name="Kehinde Gbemisoye" alt="Kehinde" />);
      expect(markup).toContain('data-avatar-initials');
      expect(markup).toContain('>KG<');
      expect(markup).toContain(avatarColor('account-1'));
      expect(markup).toContain('aria-label="Kehinde"');
      expect(markup).not.toContain('<img');
    }
  });

  it('preserves a real photo and verification/status indicators', () => {
    const markup = renderToStaticMarkup(<Avatar src="https://example.com/photo.jpg" userId="account-1" alt="Kehinde" verified verificationType="GOLD" status="online" />);
    expect(markup).toContain('src="https://example.com/photo.jpg"');
    expect(markup).not.toContain('data-avatar-initials');
    expect(markup).toContain('aria-label="Gold verified"');
    expect(markup).toContain('aria-label="online"');
  });

  it('uses the same identity fallback in legacy creator and stream cards', () => {
    const markup = renderToStaticMarkup(<UserAvatar userId="account-1" alt="Kehinde Gbemisoye" />);
    expect(markup).toContain('>KG<');
    expect(markup).toContain(avatarColor('account-1'));
  });
});
