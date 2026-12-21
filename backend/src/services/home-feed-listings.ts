import { prisma } from '../prisma';

// A small authenticated preview. Keep contact information, street addresses,
// and the rest of the photo gallery on the appropriate detail surfaces.
export async function homeFeedListings(viewerId: string) {
  const rows = await prisma.propertyListing.findMany({
    where: {
      availabilityStatus: 'PUBLISHED',
      owner: {
        status: 'ACTIVE',
        blockedUsers: { none: { targetId: viewerId } },
        blockedBy: { none: { userId: viewerId } },
        mutedBy: { none: { userId: viewerId } },
      },
    },
    orderBy: [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    take: 12,
    select: {
      id: true, title: true, propertyType: true, currency: true, rentAmount: true, rentPeriod: true,
      area: true, city: true, bedrooms: true, bathrooms: true, furnished: true,
      saves: { where: { userId: viewerId }, take: 1, select: { listingId: true } },
      media: {
        where: { uploadedFile: { deletedAt: null } },
        orderBy: [{ isCover: 'desc' }, { order: 'asc' }], take: 1,
        select: { id: true, type: true, thumbnailUrl: true, uploadedFile: { select: { url: true, thumbnailUrl: true } } },
      },
    },
  });
  return rows.map(({ saves, ...listing }) => ({ ...listing, isSaved: saves.length > 0 }));
}
