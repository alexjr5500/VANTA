import { randomUUID } from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import sharp from 'sharp';
import fs from 'fs';
import os from 'os';
import path from 'path';

// The actual erasure method is tested; only the database is stubbed because
// this test owns no customer metadata. No cloud calls occur unless explicitly enabled.
jest.mock('../prisma', () => ({ prisma: {} }));
const suite = process.env.VANTA_RUN_PRIVACY_CLOUD_QA === '1' ? describe : describe.skip;
suite('Live Cloudinary origin erasure in a dedicated QA cloud', () => {
  jest.setTimeout(120000);
  let service: import('../services/upload.service').UploadService;
  let root: string;
  const fixtures: Array<{ id: string; type: 'upload' | 'authenticated' }> = [];
  const expected = process.env.VANTA_PRIVACY_QA_CLOUD_NAME;
  beforeAll(async () => {
    if (process.env.CI !== 'true' || process.env.VANTA_PRIVACY_QA_ISOLATED !== 'true' ||
      !expected || expected !== process.env.CLOUDINARY_CLOUD_NAME ||
      !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET ||
      process.env.CLOUDINARY_URL || process.env.VANTA_DURABLE_QUEUE_MEDIA_PRODUCER === 'true') {
      throw new Error('A separately approved dedicated QA Cloudinary account is required');
    }
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-cloud-privacy-')));
    process.env.UPLOAD_STORAGE_DIR = root;
    service = new (await import('../services/upload.service')).UploadService();
  });
  afterAll(async () => {
    // Only delete exact IDs minted by this run, never enumerate cloud content.
    for (const f of fixtures) {
      const result = await cloudinary.uploader.destroy(f.id, {
        resource_type: 'image', type: f.type, invalidate: true, timeout: 10000,
      });
      if (!['ok','not found'].includes(result.result)) throw new Error('Synthetic fixture cleanup not confirmed');
    }
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });
  async function createFixture(type: 'upload' | 'authenticated') {
    const suffix = 'privacy-qa-' + randomUUID();
    const id = 'vanta/avatar/' + suffix;
    const filename = suffix + '.png';
    const file = path.join(root, filename);
    await sharp({ create: { width: 32, height: 32, channels: 3, background: '#334455' } }).png().toFile(file);
    // Register cleanup before upload in case the response is lost.
    fixtures.push({ id, type });
    const uploaded = await cloudinary.uploader.upload(file, {
      public_id: id, resource_type: 'image', type, overwrite: false,
      unique_filename: false, timeout: 15000,
    });
    expect(uploaded.public_id).toBe(id);
    await expect(cloudinary.api.resource(id, { resource_type: 'image', type, timeout: 10000 })).resolves.toMatchObject({ public_id: id });
    return { filename, path: 'cloudinary:image:' + id, category: 'avatar', id };
  }
  test('erases a newly uploaded public synthetic image and verifies idempotent retry', async () => {
    const file = await createFixture('upload');
    await service.purgeDeletedAccountImage(file);
    await expect(cloudinary.api.resource(file.id, { resource_type: 'image', type: 'upload', timeout: 10000 })).rejects.toMatchObject({ http_code: 404 });
    await expect(service.purgeDeletedAccountImage(file)).resolves.toBeUndefined();
  });
  test('refuses an authenticated synthetic image and leaves it retrievable', async () => {
    const file = await createFixture('authenticated');
    await expect(service.purgeDeletedAccountImage(file)).rejects.toThrow('Authenticated asset');
    await expect(cloudinary.api.resource(file.id, { resource_type: 'image', type: 'authenticated', timeout: 10000 })).resolves.toMatchObject({ public_id: file.id });
  });
});
