import { randomUUID } from 'crypto';
import { execFileSync } from 'child_process';
import { v2 as cloudinary } from 'cloudinary';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { prepareCloudinaryMedia } from '../services/cloudinary-media-job';

const suite = process.env.VANTA_RUN_PRIVACY_VIDEO_QA === '1' ? describe : describe.skip;
suite('Synthetic Cloudinary video and HLS origin acceptance', () => {
  jest.setTimeout(180000);
  const id = 'vanta/reel/privacy-qa-' + randomUUID();
  const marker = 'privacy-fixture-' + randomUUID();
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;
  let root: string;
  let attempted = false;
  const missing = (e: any) => e?.http_code === 404 || e?.error?.http_code === 404;
  async function lookup(type: 'upload' | 'authenticated' | 'private') {
    try { return await cloudinary.api.resource(id, { resource_type: 'video', type, tags: true, timeout: 10000 }); }
    catch (e) { if (missing(e)) return null; throw e; }
  }
  async function owned() {
    const found = await lookup('upload');
    if (!found || !found.tags?.includes(marker)) throw new Error('Synthetic fixture ownership not confirmed');
    return found;
  }
  async function eraseOwned() {
    const found = await lookup('upload');
    if (!found) return;
    if (!found.tags?.includes(marker)) throw new Error('Synthetic fixture ownership not confirmed');
    if (await lookup('authenticated') || await lookup('private')) throw new Error('Unexpected protected asset collision');
    const result = await cloudinary.uploader.destroy(id, { resource_type: 'video', type: 'upload', invalidate: true, timeout: 15000 });
    if (!['ok','not found'].includes(result.result) || await lookup('upload')) throw new Error('Video origin erasure not confirmed');
  }
  beforeAll(() => {
    if (process.env.CI !== 'true' ||
      (process.env.VANTA_PRIVACY_QA_ISOLATED !== 'true' && process.env.VANTA_PRIVACY_SYNTHETIC_SHARED_CLOUD_APPROVED !== 'true') ||
      !cloud || !/^[A-Za-z0-9_-]+$/.test(cloud) || cloud !== process.env.VANTA_PRIVACY_QA_CLOUD_NAME ||
      !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET ||
      process.env.CLOUDINARY_URL || process.env.VANTA_DURABLE_QUEUE_MEDIA_PRODUCER === 'true') {
      throw new Error('Explicit synthetic-only cloud approval and matching cloud identity required');
    }
    cloudinary.config({ cloud_name: cloud, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET, secure: true });
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-video-privacy-')));
  });
  afterAll(async () => {
    try { if (attempted) await eraseOwned(); }
    catch { throw new Error('Synthetic fixture requires manual review: ' + id); }
    finally { if (root) fs.rmSync(root, { recursive: true, force: true }); }
  });
  test('generates a managed HLS playlist, erases its synthetic source and checks delivery', async () => {
    const source = path.join(root, 'synthetic.mp4');
    execFileSync('ffmpeg', ['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=320x180:r=24','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',source], { timeout: 20000 });
    if (await lookup('upload') || await lookup('authenticated') || await lookup('private')) throw new Error('Unexpected synthetic ID collision');
    attempted = true;
    const uploaded = await cloudinary.uploader.upload(source, { public_id: id, resource_type: 'video', type: 'upload', overwrite: false, unique_filename: false, tags: [marker], timeout: 30000 });
    if (uploaded.public_id !== id) throw new Error('Unexpected synthetic upload identity');
    await owned();
    let playlist: string | undefined;
    const record = { id: 'synthetic', path: 'cloudinary:video:' + id, category: 'reel', fileType: 'VIDEO', deletedAt: null };
    await prepareCloudinaryMedia('cloudinary:video:transcode', { fileId: record.id }, {
      findById: async () => record,
      saveDerivative: async (_record, _kind, url) => { playlist = url; return true; },
    }, { cloudName: cloud!, explicit: (publicId, options) => cloudinary.uploader.explicit(publicId, { ...options, timeout: 45000 }) });
    if (!playlist) throw new Error('Managed HLS playlist not confirmed');
    // prepareCloudinaryMedia verifies exact account, resource, type and public ID.
    const read = await fetch(playlist, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!read.ok || !(await read.text()).startsWith('#EXTM3U')) throw new Error('Managed HLS playlist unavailable before erasure');
    console.log('Synthetic video and managed HLS playlist verified before deletion');
    await eraseOwned();
    await eraseOwned(); // idempotency; independent origin lookup
    console.log('Synthetic video origin erasure and retry verified');
    // Confirm one delivery edge, not global CDN propagation or backup removal.
    let status = 0;
    for (let i = 0; i < 8; i++) {
      const response = await fetch(playlist, { redirect: 'error', signal: AbortSignal.timeout(8000), cache: 'no-store' });
      status = response.status; await response.body?.cancel();
      if (status === 404 || status === 410) break;
      if (i < 7) await new Promise(resolve => setTimeout(resolve, 4000));
    }
    if (status !== 404 && status !== 410) throw new Error('HLS delivery expiry not confirmed');
    console.log('Synthetic HLS playlist delivery absence verified at test edge');
  });
});
