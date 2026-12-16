type ContentIdentity = {
  own: boolean;
  authLoading: boolean;
  token: string | null;
  viewerId?: string;
  profileId?: string;
  profileUsername?: string;
  username: string;
};

/** Own /me content is bound to the authenticated token, not a public username.
 * It can load alongside the header once auth restoration finishes. Public
 * content must still wait for the matching header and its access checks.
 */
export function canLoadProfileContent({ own, authLoading, token, viewerId, profileId, profileUsername, username }: ContentIdentity): boolean {
  if (own) {
    return !authLoading && Boolean(token && (viewerId || profileId) && (!viewerId || !profileId || viewerId === profileId));
  }
  return Boolean(profileId && profileUsername?.toLowerCase() === username.toLowerCase());
}
