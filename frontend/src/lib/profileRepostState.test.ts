import { describe, expect, it } from 'vitest';
import { applyProfileRepostResult } from './profileRepostState';

const content = () => ({
  posts: [{ id: 'same', type: 'post', isReposted: true, reposts: 2 }],
  likes: [], media: [], live: [],
  reels: [{ id: 'same', type: 'reel', isReposted: true, reposts: 5 }],
  reposts: [
    { id: 'same', repostId: 'p1', repostKind: 'post', isReposted: true, reposts: 2 },
    { id: 'same', repostId: 'r1', repostKind: 'reel', isReposted: true, reposts: 5 },
  ],
});
describe('profile repost synchronization', () => {
  it('removes only the undone post from the viewer’s own reposts and updates its count', () => {
    const original = content();
    const next = applyProfileRepostResult(original, 'same', 'post', { reposted: false, reposts: 1 }, true);
    expect(next.reposts.map(row => row.repostId)).toEqual(['r1']);
    expect(next.posts[0]).toMatchObject({ isReposted: false, reposts: 1 });
    expect(next.reels[0]).toMatchObject({ isReposted: true, reposts: 5 });
    expect(original.reposts).toHaveLength(2);
  });
  it('does not remove another user’s repost when the viewer undoes their own', () => {
    const next = applyProfileRepostResult(content(), 'same', 'reel', { reposted: false, reposts: 4 }, false);
    expect(next.reposts).toHaveLength(2);
    expect(next.reposts[1]).toMatchObject({ isReposted: false, reposts: 4 });
    expect(next.reposts[0]).toMatchObject({ isReposted: true, reposts: 2 });
  });
});
