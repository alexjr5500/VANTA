import { describe, expect, it } from 'vitest';
import { accountSwitchDestination, canRemountSwitchInPlace } from './accountSwitchDestination';
describe('account switch navigation', () => {
  it('keeps the current primary tab', () => {
    for (const path of ['/home','/discover','/reels','/chat','/profile','/settings']) {
      expect(accountSwitchDestination(path)).toBe(path);
      expect(canRemountSwitchInPlace(path,'','',path)).toBe(true);
    }
  });
  it('strips previous account detail paths, private conversation queries and fragments', () => {
    expect(accountSwitchDestination('/profile/alice')).toBe('/profile');
    expect(accountSwitchDestination('/reels/private-id')).toBe('/reels');
    expect(accountSwitchDestination('/chat/requests')).toBe('/chat');
    expect(accountSwitchDestination('/admin/secret')).toBe('/home');
    expect(accountSwitchDestination('//evil.example')).toBe('/home');
    expect(canRemountSwitchInPlace('/profile/alice','','','/profile')).toBe(false);
    expect(canRemountSwitchInPlace('/chat','?conversation=old','','/chat')).toBe(false);
    expect(canRemountSwitchInPlace('/home','','#draft','/home')).toBe(false);
  });
});
