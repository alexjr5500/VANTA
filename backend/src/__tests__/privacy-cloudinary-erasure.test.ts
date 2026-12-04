// All provider calls are mocked. Never contact a real cloud or use its credentials.
jest.mock('../prisma', () => ({ prisma: {} }));
jest.mock('../services/private-media.service', () => ({ createPrivateMediaUrl: jest.fn() }));
jest.mock('../services/image-optimizer.service', () => ({ imageOptimizer: {} }));
jest.mock('../services/cloudinary-storage-config', () => ({
  isCloudinaryStorageConfigured: () => true,
  assertVerificationUploadAvailable: jest.fn(),
}));
jest.mock('cloudinary', () => ({ v2: {
  config: jest.fn(), uploader: { destroy: jest.fn() }, api: { resource: jest.fn() },
} }));
import { v2 as cloudinary } from 'cloudinary';
import { UploadService } from '../services/upload.service';

const service = new UploadService();
const asset = { filename: 'fixture.jpg', path: 'cloudinary:image:vanta/avatar/synthetic-fixture', category: 'avatar' };
const resource = cloudinary.api.resource as jest.Mock;
const destroy = cloudinary.uploader.destroy as jest.Mock;
const missing = { http_code: 404 };

beforeEach(() => {
  resource.mockReset(); destroy.mockReset();
  resource.mockRejectedValue(missing);
  destroy.mockResolvedValue({ result: 'ok' });
});

test('requires authenticated absence before destroy and origin absence after destroy', async () => {
  await expect(service.purgeDeletedAccountImage(asset)).resolves.toBeUndefined();
  expect(resource).toHaveBeenNthCalledWith(1, 'vanta/avatar/synthetic-fixture', { resource_type: 'image', type: 'authenticated', timeout: 10000 });
  expect(destroy).toHaveBeenCalledWith('vanta/avatar/synthetic-fixture', { resource_type: 'image', type: 'upload', invalidate: true, timeout: 10000 });
  expect(resource).toHaveBeenNthCalledWith(2, 'vanta/avatar/synthetic-fixture', { resource_type: 'image', type: 'upload', timeout: 10000 });
  expect(resource.mock.invocationCallOrder[0]).toBeLessThan(destroy.mock.invocationCallOrder[0]);
  expect(destroy.mock.invocationCallOrder[0]).toBeLessThan(resource.mock.invocationCallOrder[1]);
});
test('authenticated asset or uncertain preflight blocks destruction', async () => {
  resource.mockResolvedValueOnce({ public_id: 'synthetic-fixture' });
  await expect(service.purgeDeletedAccountImage(asset)).rejects.toThrow('Authenticated asset');
  resource.mockRejectedValueOnce({ http_code: 503 });
  await expect(service.purgeDeletedAccountImage(asset)).rejects.toEqual({ http_code: 503 });
  expect(destroy).not.toHaveBeenCalled();
});
test('provider acknowledgement is not sufficient while public origin remains', async () => {
  resource.mockRejectedValueOnce(missing).mockResolvedValueOnce({ public_id: 'synthetic-fixture' });
  await expect(service.purgeDeletedAccountImage(asset)).rejects.toThrow('Public asset still present');
});
test('missing origin on idempotent retry succeeds only after verification', async () => {
  destroy.mockResolvedValue({ result: 'not found' });
  await expect(service.purgeDeletedAccountImage(asset)).resolves.toBeUndefined();
  expect(resource).toHaveBeenCalledTimes(2);
});
test('unexpected destroy result and mismatched category fail closed', async () => {
  destroy.mockResolvedValue({ result: 'error' });
  await expect(service.purgeDeletedAccountImage(asset)).rejects.toThrow('Provider did not confirm');
  destroy.mockClear();
  await expect(service.purgeDeletedAccountImage({ ...asset, category: 'story' })).rejects.toThrow('Unverified Cloudinary asset');
  expect(destroy).not.toHaveBeenCalled();
});
