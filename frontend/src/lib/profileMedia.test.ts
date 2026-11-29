import { describe, expect, it, vi } from 'vitest';
vi.mock('./api', () => ({ API_BASE_URL: 'https://api.example.test' }));
import { versionProfileMediaUpdate, mediaUrlsMatch } from './profileMedia';

describe('profile media events', () => {
  it('does not clear avatars on banner-only updates', () => {
    const update = versionProfileMediaUpdate({ userId: 'u1', bannerUrl: '/uploads/banner.png', updatedAt: 1 }, 2);
    expect(update.avatar).toBeUndefined();
    expect(update.bannerUrl).toBe('/uploads/banner.png?v=2');
  });
  it('preserves an explicit avatar removal without touching the banner', () => {
    const update = versionProfileMediaUpdate({ userId: 'u1', avatar: null, updatedAt: 1 }, 2);
    expect(update.avatar).toBeNull();
    expect(update.bannerUrl).toBeUndefined();
  });
  it('replaces an existing version instead of accumulating cache busters', () => {
    expect(versionProfileMediaUpdate({ userId: 'u1', avatar: '/uploads/a.png?v=1', updatedAt: 1 }, 2).avatar).toBe('/uploads/a.png?v=2');
    expect(mediaUrlsMatch('/uploads/a.png?v=1', '/uploads/a.png?v=2')).toBe(true);
  });
});
