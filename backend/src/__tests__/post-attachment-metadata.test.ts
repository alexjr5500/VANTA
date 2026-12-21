import { orderedPostAttachments, parseAttachmentMetadata, validatePostTags } from '../services/post-attachment-metadata';
import { prisma } from '../prisma';

jest.mock('../prisma', () => ({ prisma: {
  user: { findMany: jest.fn() }, userSettings: { findMany: jest.fn() },
  follow: { findMany: jest.fn() }, blockedUser: { findMany: jest.fn() },
} }));

const a = { id: 'a', url: '/a.jpg', fileType: 'IMAGE' };
const b = { id: 'b', url: '/b.jpg', fileType: 'IMAGE' };

describe('photo attachment metadata', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'target' }]);
    (prisma.userSettings.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.follow.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.blockedUser.findMany as jest.Mock).mockResolvedValue([]);
  });
  it('preserves explicit order and maps descriptions by file identity', () => {
    const metadata = parseAttachmentMetadata({ descriptions: [{ fileId: 'a', altText: 'A photo' }], location: ' Lagos ' }, [b, a]);
    expect(metadata.location).toBe('Lagos');
    expect(orderedPostAttachments([a, b], metadata)).toEqual([
      expect.objectContaining({ id: 'b', altText: undefined }),
      expect.objectContaining({ id: 'a', altText: 'A photo' }),
    ]);
    expect(orderedPostAttachments([a, b], null).map(x => x.id)).toEqual(['a', 'b']);
  });
  it('serializes a real video poster without replacing the original or other attachments', () => {
    const video = { id: 'v', url: '/clip.mp4', fileType: 'VIDEO', thumbnailUrl: '/frame.jpg' };
    const result = orderedPostAttachments([a, video], null);
    expect(result[1]).toMatchObject({ id: 'v', url: '/clip.mp4', thumbnailUrl: '/frame.jpg', type: 'VIDEO' });
    expect(result[0]).not.toHaveProperty('thumbnailUrl');
  });
  it('rejects foreign files, duplicate descriptions and excessive lengths', () => {
    expect(() => parseAttachmentMetadata({ descriptions: [{ fileId: 'other', altText: 'x' }] }, [a])).toThrow();
    expect(() => parseAttachmentMetadata({ descriptions: [{ fileId: 'a', altText: 'x' }, { fileId: 'a', altText: 'y' }] }, [a])).toThrow();
    expect(() => parseAttachmentMetadata({ descriptions: [{ fileId: 'a', altText: 'x'.repeat(1001) }] }, [a])).toThrow();
    expect(() => parseAttachmentMetadata({ location: 'x'.repeat(121) }, [a])).toThrow();
  });
  it('allows eligible users and rejects restricted or blocked targets', async () => {
    await expect(validatePostTags('author', ['target'])).resolves.toBeUndefined();
    (prisma.userSettings.findMany as jest.Mock).mockResolvedValue([{ userId: 'target', tagPermissions: 'nobody' }]);
    await expect(validatePostTags('author', ['target'])).rejects.toThrow();
    (prisma.userSettings.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.blockedUser.findMany as jest.Mock).mockResolvedValue([{ userId: 'target', targetId: 'author' }]);
    await expect(validatePostTags('author', ['target'])).rejects.toThrow();
  });
});
