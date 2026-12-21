import { prisma } from '../prisma';
import { homeFeedListings } from '../services/home-feed-listings';

jest.mock('../prisma', () => ({ prisma: { propertyListing: { findMany: jest.fn() } } }));

it('restricts previews to published homes from visible owners and scopes saves to the viewer', async () => {
  const find = prisma.propertyListing.findMany as jest.Mock;
  find.mockResolvedValueOnce([{ id: 'a', saves: [{}] }, { id: 'b', saves: [] }]);
  expect(await homeFeedListings('me')).toEqual([{ id: 'a', isSaved: true }, { id: 'b', isSaved: false }]);
  const query = find.mock.calls[0][0];
  expect(query.where).toMatchObject({
    availabilityStatus: 'PUBLISHED',
    owner: {
      status: 'ACTIVE',
      blockedUsers: { none: { targetId: 'me' } },
      blockedBy: { none: { userId: 'me' } },
      mutedBy: { none: { userId: 'me' } },
    },
  });
  expect(query.select.saves.where).toEqual({ userId: 'me' });
  expect(query.select.media).toMatchObject({ take: 1, where: { uploadedFile: { deletedAt: null } } });
  expect(query.select.owner).toBeUndefined();
  expect(query.select.address).toBeUndefined();
});
