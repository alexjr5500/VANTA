import { describe, expect, it } from 'vitest';
import { accountSwitchDestination } from './accountSwitchDestination';
describe('account switch navigation', () => {
  it('keeps the current primary tab', () => {
    for (const path of ['/home','/discover','/reels','/chat','/profile','/settings']) {
      expect(accountSwitchDestination(path)).toBe(path);
    }
  });
  it('strips previous account detail paths, private conversation queries and fragments', () => {
    expect(accountSwitchDestination('/profile/alice')).toBe('/profile');
    expect(accountSwitchDestination('/reels/private-id')).toBe('/reels');
    expect(accountSwitchDestination('/chat/requests')).toBe('/chat');
    expect(accountSwitchDestination('/admin/secret')).toBe('/home');
    expect(accountSwitchDestination('//evil.example')).toBe('/home');
  });
});
