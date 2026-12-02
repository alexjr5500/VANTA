jest.mock('../prisma', () => ({ prisma: { $transaction: jest.fn(), uploadedFile: { updateMany: jest.fn() } } }));
jest.mock('../services/upload.service', () => ({ uploadService: { purgeDeletedAccountImage: jest.fn() } }));
import { prisma } from '../prisma';
import { uploadService } from '../services/upload.service';
import { sweepDeletedAccountImages } from '../services/privacy-media-erasure.service';

const file = { id: 'image-1', filename: 'avatar.png', path: 'cloudinary:image:vanta/avatar/test', category: 'avatar' };
const tx = { $queryRaw: jest.fn(), uploadedFile: { updateMany: jest.fn() } };
beforeEach(() => {
  jest.clearAllMocks();
  (prisma.$transaction as jest.Mock).mockImplementation(async callback => callback(tx));
  tx.$queryRaw.mockResolvedValueOnce([file]).mockResolvedValue([]);
  tx.uploadedFile.updateMany.mockResolvedValue({ count: 1 });
  (prisma.uploadedFile.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
});
test('storage confirmation precedes durable tombstone', async () => {
  (uploadService.purgeDeletedAccountImage as jest.Mock).mockResolvedValue(undefined);
  const now = new Date('2026-12-02T00:00:00Z');
  await expect(sweepDeletedAccountImages(now)).resolves.toEqual({ erased: 1, failed: 0 });
  expect(tx.uploadedFile.updateMany).toHaveBeenCalledWith({ where: { id: file.id, deletedAt: null, path: file.path }, data: { deletedAt: now } });
  expect((uploadService.purgeDeletedAccountImage as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(tx.uploadedFile.updateMany.mock.invocationCallOrder[0]);
});
test('provider failure leaves metadata intact for retry', async () => {
  (uploadService.purgeDeletedAccountImage as jest.Mock).mockRejectedValue(new Error('provider unavailable'));
  await expect(sweepDeletedAccountImages()).resolves.toEqual({ erased: 0, failed: 1 });
  expect(tx.uploadedFile.updateMany).not.toHaveBeenCalled();
  expect(prisma.uploadedFile.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: file.id, deletedAt: null }, data: { updatedAt: expect.any(Date) } }));
});
test('a held or shared asset excluded by the query is not sent to storage', async () => {
  tx.$queryRaw.mockReset().mockResolvedValue([]);
  await expect(sweepDeletedAccountImages()).resolves.toEqual({ erased: 0, failed: 0 });
  expect(uploadService.purgeDeletedAccountImage).not.toHaveBeenCalled();
});
