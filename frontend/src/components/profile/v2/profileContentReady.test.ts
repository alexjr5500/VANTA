import { describe, expect, it } from 'vitest';
import { canLoadProfileContent } from './profileContentReady';

const own = { own: true, authLoading: false, token: 'session-token', viewerId: 'bob', username: '' };

describe('profile content loading', () => {
  it('starts the authenticated own-profile feed alongside the header without restarting once it arrives', () => {
    expect(canLoadProfileContent(own)).toBe(true);
    expect(canLoadProfileContent({ ...own, profileId: 'bob', profileUsername: 'bob' })).toBe(true);
  });
  it('does not start own-profile content while restoring authentication or with a mismatched header', () => {
    expect(canLoadProfileContent({ ...own, authLoading: true })).toBe(false);
    expect(canLoadProfileContent({ ...own, token: null })).toBe(false);
    expect(canLoadProfileContent({ ...own, viewerId: undefined })).toBe(false);
    expect(canLoadProfileContent({ ...own, profileId: 'alice' })).toBe(false);
  });
  it('keeps public content gated on the exact public profile', () => {
    const publicPage = { ...own, own: false, username: 'alice', token: null };
    expect(canLoadProfileContent(publicPage)).toBe(false);
    expect(canLoadProfileContent({ ...publicPage, profileId: 'bob', profileUsername: 'bob' })).toBe(false);
    expect(canLoadProfileContent({ ...publicPage, profileId: 'alice', profileUsername: 'Alice' })).toBe(true);
  });
});
