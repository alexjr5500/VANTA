import { mapCurrentReelPosters, recoverReelPosters } from '../services/reel-posters';
import { prisma } from '../prisma';

jest.mock('../prisma', () => ({ prisma: { uploadedFile: { findMany: jest.fn() } } }));

describe('legacy Reel poster recovery', () => {
  const reel = { id: 'reel', creatorId: 'owner', videoUrl: 'current.mp4', thumbnailUrl: null };
  const file = { recordId: reel.id, userId: reel.creatorId, url: reel.videoUrl, thumbnailUrl: 'current.jpg' };
  beforeEach(() => jest.clearAllMocks());
  it('exposes only the poster associated with the current owned file', () => {
    const files = [
      { ...file, url: 'old.mp4', thumbnailUrl: 'stale.jpg' },
      { ...file, userId: 'other', thumbnailUrl: 'private.jpg' },
      { ...file, recordId: 'other', thumbnailUrl: 'unrelated.jpg' },
      file,
      { ...file, thumbnailUrl: 'older.jpg' },
    ];
    expect(mapCurrentReelPosters([reel], files)).toEqual(new Map([[reel.id, file.thumbnailUrl]]));
    expect(mapCurrentReelPosters([{ ...reel, thumbnailUrl: 'selected.jpg' }], files).size).toBe(0);
  });
  it('queries only available reel uploads linked to the current page', async () => {
    (prisma.uploadedFile.findMany as jest.Mock).mockResolvedValue([file]);
    expect(await recoverReelPosters([reel])).toEqual(new Map([[reel.id, file.thumbnailUrl]]));
    expect(prisma.uploadedFile.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        recordType: 'Video', recordId: { in: [reel.id] }, userId: { in: [reel.creatorId] },
        url: { in: [reel.videoUrl] }, category: 'reel', fileType: 'VIDEO', deletedAt: null, thumbnailUrl: { not: null },
      },
    }));
  });
  it('does not query when posters already exist and keeps the feed usable on lookup failure', async () => {
    expect((await recoverReelPosters([{ ...reel, thumbnailUrl: 'selected.jpg' }])).size).toBe(0);
    expect(prisma.uploadedFile.findMany).not.toHaveBeenCalled();
    (prisma.uploadedFile.findMany as jest.Mock).mockRejectedValue(new Error('unavailable'));
    expect((await recoverReelPosters([reel])).size).toBe(0);
  });
});
