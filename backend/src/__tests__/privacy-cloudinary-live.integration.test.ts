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
suite('Live Cloudinary origin erasure with synthetic-only fixtures', () => {
  jest.setTimeout(120000);
  let service: import('../services/upload.service').UploadService;
  let root: string;
  const fixtures: Array<{ id: string; type: 'upload' | 'authenticated'; marker: string }> = [];
  const sharedApproved = process.env.VANTA_PRIVACY_SYNTHETIC_SHARED_CLOUD_APPROVED === 'true';
  const missing = (e: any) => e?.http_code === 404 || e?.error?.http_code === 404;
  async function lookup(id: string, type: 'upload' | 'authenticated') {
    try { return await cloudinary.api.resource(id, { resource_type: 'image', type, tags: true, timeout: 10000 }); }
    catch (e) { if (missing(e)) return null; throw e; }
  }
  async function assertOwned(f: { id: string; type: 'upload' | 'authenticated'; marker: string }) {
    const asset = await lookup(f.id, f.type);
    if (!asset || !asset.tags?.includes(f.marker)) throw new Error('Synthetic fixture ownership not confirmed');
  }
  const expected = process.env.VANTA_PRIVACY_QA_CLOUD_NAME;
  beforeAll(async () => {
    if (process.env.CI !== 'true' || (process.env.VANTA_PRIVACY_QA_ISOLATED !== 'true' && !sharedApproved) ||
      !expected || expected !== process.env.CLOUDINARY_CLOUD_NAME ||
      !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET ||
      process.env.CLOUDINARY_URL || process.env.VANTA_DURABLE_QUEUE_MEDIA_PRODUCER === 'true') {
      throw new Error('Explicit isolated or synthetic-only shared cloud approval and matching cloud identity required');
    }
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-cloud-privacy-')));
    process.env.UPLOAD_STORAGE_DIR = root;
    service = new (await import('../services/upload.service')).UploadService();
  });
  afterAll(async () => {
    // Never delete an asset unless its exact random ID AND run-specific ownership tag match.
    // Attempt every fixture's cleanup, even if a previous cleanup fails.
    let failed = false;
    try {
      for (const f of fixtures) {
        try {
          const found = await lookup(f.id, f.type);
          if (!found) continue;
          if (!found.tags?.includes(f.marker)) throw new Error('Unexpected asset ownership; do not delete');
          const result = await cloudinary.uploader.destroy(f.id, {
            resource_type: 'image', type: f.type, invalidate: true, timeout: 10000,
          });
          if (!['ok','not found'].includes(result.result) || await lookup(f.id, f.type)) throw new Error('Synthetic fixture cleanup not confirmed');
        } catch { failed = true; console.error('Synthetic fixture requires manual review: ' + f.id); }
      }
    } finally { if (root) fs.rmSync(root, { recursive: true, force: true }); }
    if (failed) throw new Error('One or more synthetic fixtures require review');
  });
  async function createFixture(type: 'upload' | 'authenticated') {
    const suffix = 'privacy-qa-' + randomUUID();
    const id = 'vanta/avatar/' + suffix;
    const filename = suffix + '.png';
    const file = path.join(root, filename);
    await sharp({ create: { width: 32, height: 32, channels: 3, background: '#334455' } }).png().toFile(file);
    if (await lookup(id, 'upload') || await lookup(id, 'authenticated')) throw new Error('Unexpected synthetic ID collision');
    const marker = 'privacy-fixture-' + randomUUID();
    // A lost response may be cleaned up only after ownership is independently proven.
    const fixture = { id, type, marker };
    fixtures.push(fixture);
    const uploaded = await cloudinary.uploader.upload(file, {
      public_id: id, resource_type: 'image', type, overwrite: false,
      unique_filename: false, tags: [marker], timeout: 15000,
    });
    expect(uploaded.public_id).toBe(id);
    await assertOwned(fixture);
    return { filename, path: 'cloudinary:image:' + id, category: 'avatar', id, type, marker };
  }
  test('erases a newly uploaded public synthetic image and verifies idempotent retry', async () => {
    const file = await createFixture('upload');
    await assertOwned(file);
    await service.purgeDeletedAccountImage(file);
    expect(await lookup(file.id, 'upload')).toBeNull();
    await expect(service.purgeDeletedAccountImage(file)).resolves.toBeUndefined();
  });
  test('refuses an authenticated synthetic image and leaves it retrievable', async () => {
    const file = await createFixture('authenticated');
    await assertOwned(file);
    await expect(service.purgeDeletedAccountImage(file)).rejects.toThrow('Authenticated asset');
    await expect(cloudinary.api.resource(file.id, { resource_type: 'image', type: 'authenticated', timeout: 10000 })).resolves.toMatchObject({ public_id: file.id });
  });
});
