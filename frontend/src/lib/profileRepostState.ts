import { cleanPostId, type ProfileItem, type ProfileTab } from '@/components/profile/v2/profileTypes';

export type RepostKind = 'post' | 'reel';
const kindOf = (row: ProfileItem, tab: ProfileTab): RepostKind =>
  row.repostKind === 'reel' || row.type === 'reel' || tab === 'reels' ? 'reel' : 'post';

export function applyProfileRepostResult(
  content: Record<ProfileTab, ProfileItem[]>, id: string, kind: RepostKind,
  result: { reposted: boolean; reposts: number }, own: boolean,
): Record<ProfileTab, ProfileItem[]> {
  const matches = (row: ProfileItem, tab: ProfileTab) => cleanPostId(row) === id && kindOf(row, tab) === kind;
  const next = { ...content };
  for (const tab of Object.keys(content) as ProfileTab[]) {
    next[tab] = content[tab].flatMap(row => {
      if (!matches(row, tab)) return [row];
      // Only the viewer's own Reposts tab loses the item. Another account's
      // repost remains present when the viewer undoes their independent repost.
      if (tab === 'reposts' && own && !result.reposted) return [];
      return [{ ...row, isReposted: result.reposted, reposts: result.reposts }];
    });
  }
  return next;
}
