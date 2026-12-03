import { publishComposerPost } from '../services/composer-publication';
import { prisma } from '../prisma';

jest.mock('../prisma', () => ({ prisma: { postPublicationReceipt: { findUnique: jest.fn() }, uploadedFile: { findMany: jest.fn() }, $transaction: jest.fn() } }));
jest.mock('../services/cache.service', () => ({ cacheService: { delPattern: jest.fn().mockResolvedValue(undefined), del: jest.fn().mockResolvedValue(undefined) }, CACHE_KEYS: { TRENDING: 'trending', EXPLORE: 'explore' } }));
jest.mock('../services/notification.service', () => ({ notificationService: { notifyPublishedMentions: jest.fn().mockResolvedValue(undefined) } }));

describe('composer publish receipts', () => {
  const key = 'test-publication-12345';
  const payload = { clientPublishId: key, content: 'Hello VANTA', media: { fileIds: [] }, replyAudience: 'EVERYONE' };
  let receipt: any;
  const tx = {
    postPublicationReceipt: { create: jest.fn(), update: jest.fn() },
    post: { create: jest.fn().mockResolvedValue({ id: 'post-one' }) },
    uploadedFile: { updateMany: jest.fn() },
  };
  beforeEach(() => {
    jest.clearAllMocks(); receipt = null;
    (prisma.postPublicationReceipt.findUnique as jest.Mock).mockImplementation(async () => receipt);
    tx.postPublicationReceipt.create.mockImplementation(async ({ data }) => { receipt = { ...data }; });
    tx.postPublicationReceipt.update.mockImplementation(async ({ data }) => { receipt = { ...receipt, ...data }; });
    (prisma.$transaction as jest.Mock).mockImplementation(async callback => callback(tx));
  });
  it('returns the same result after a repeated publication request', async () => {
    const first = await publishComposerPost('owner', payload);
    expect(first).toEqual({ id: 'post-one', type: 'post' });
    await expect(publishComposerPost('owner', payload)).resolves.toEqual(first);
    expect(tx.post.create).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
  it('rejects a reused key with different content', async () => {
    await publishComposerPost('owner', payload);
    await expect(publishComposerPost('owner', { ...payload, content: 'Changed' })).rejects.toThrow('different content');
    expect(tx.post.create).toHaveBeenCalledTimes(1);
  });
  it('rejects missing media and avoids creating a receipt', async () => {
    (prisma.uploadedFile.findMany as jest.Mock).mockResolvedValue([]);
    await expect(publishComposerPost('owner', { ...payload, media: { fileIds: ['missing'] } })).rejects.toThrow('Missing or invalid media upload');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
