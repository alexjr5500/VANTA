export const postActions = ['like', 'repost', 'bookmark', 'reply', 'share'] as const;
export type PostAction = typeof postActions[number];
export type Action = 'follow' | 'join' | PostAction;
export const labels: Record<Action, string> = {
  follow: 'Follow', join: 'Join', like: 'Like', repost: 'Repost', bookmark: 'Bookmark', reply: 'Reply', share: 'Share',
};

export function intentPath(action: Action, target: string) {
  const key = action === 'follow' ? 'username' : action === 'join' ? 'communityId' : 'postId';
  const valid = action === 'follow' ? /^[A-Za-z0-9_-]{3,30}$/ : /^[A-Za-z0-9_-]{1,128}$/;
  if (!valid.test(target) || (action === 'join' && target.startsWith('invite-'))) return null;
  return '/intent/' + action + '?' + key + '=' + target;
}

// Reconstruct only known internal destinations. Never accept a return URL from a link.
export function parseIntent(path: string) {
  const match = /^\/intent\/(follow|join|like|repost|bookmark|reply|share)\?([a-zA-Z]+)=([A-Za-z0-9_-]+)$/.exec(path);
  if (!match) return null;
  const action = match[1] as Action;
  const target = match[3];
  if (intentPath(action, target) !== path) return null;
  const page = action === 'follow' ? 'profile' : action === 'join' ? 'communities' : 'post';
  return { action, target, destination: '/' + page + '/' + target + '?intent=' + action };
}

export function resumeIntent(path: string, signedIn: boolean) {
  const intent = parseIntent(path);
  if (!intent) return null;
  return signedIn ? intent.destination : '/login?next=' + encodeURIComponent(path);
}
