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
    // Crawl only the generated asset's exact Cloudinary account and random ID.
    // Check every playlist/segment discovered in this tiny fixture, including
    // URI attributes (e.g. fMP4 initialization segments), plus original and thumbnail.
    const safe = (value: string, base: string) => {
      const u = new URL(value, base);
      const decoded = decodeURIComponent(u.pathname);
      if (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com' ||
          u.port || u.username || u.password || u.hash ||
          !decoded.startsWith('/' + cloud + '/video/upload/') ||
          !decoded.includes('privacy-qa-' + id.split('privacy-qa-')[1])) {
        throw new Error('Unverified synthetic derivative URL');
      }
      return u.href;
    };
    const thumb = await cloudinary.uploader.explicit(id, {
      resource_type: 'video', type: 'upload',
      eager: [{ width: 160, height: 90, crop: 'fill', format: 'jpg' }],
      eager_async: false, timeout: 30000,
    });
    const thumbUrl = thumb.eager?.[0]?.secure_url;
    if (!thumbUrl || !uploaded.secure_url) throw new Error('Synthetic original or thumbnail missing');
    const pending = [safe(playlist, playlist), safe(uploaded.secure_url, playlist), safe(thumbUrl, playlist)];
    const verified = new Set<string>();
    let manifests = 0, segments = 0;
    while (pending.length) {
      const url = pending.shift()!;
      if (verified.has(url)) continue;
      if (verified.size >= 32) throw new Error('Synthetic derivative inventory exceeds bound');
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000), cache: 'no-store' });
      if (!response.ok) { await response.body?.cancel(); throw new Error('Synthetic derivative unavailable before erasure'); }
      if (new URL(url).pathname.endsWith('.m3u8')) {
        const data = await response.text();
        if (data.length > 65536 || !data.startsWith('#EXTM3U')) throw new Error('Invalid synthetic playlist');
        manifests++;
        for (const line of data.split(/\r?\n/).map(x => x.trim()).filter(Boolean)) {
          if (!line.startsWith('#')) pending.push(safe(line, url));
          else for (const match of line.matchAll(/URI="([^"]+)"/g)) pending.push(safe(match[1], url));
        }
      } else {
        if (/\.(ts|m4s|mp4|m4a)$/i.test(new URL(url).pathname) && url !== uploaded.secure_url) segments++;
        await response.body?.cancel();
      }
      verified.add(url);
    }
    if (manifests < 2 || segments < 1) throw new Error('Synthetic HLS derivative inventory incomplete');
    console.log('Synthetic video derivative inventory verified: ' + verified.size + ' URLs, ' + manifests + ' playlists, ' + segments + ' segments');
    await eraseOwned();
    await eraseOwned();
    console.log('Synthetic video origin erasure and retry verified');
    // Verify observed URLs at this delivery edge; no claim about other edges,
    // provider backup versions or derivatives created outside the fixture.
    let remaining = [...verified];
    for (let i = 0; i < 8 && remaining.length; i++) {
      const results = await Promise.all(remaining.map(async url => {
        const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000), cache: 'no-store' });
        const status = response.status; await response.body?.cancel();
        return status === 404 || status === 410 ? null : url;
      }));
      remaining = results.filter((url): url is string => url !== null);
      if (remaining.length && i < 7) await new Promise(resolve => setTimeout(resolve, 4000));
    }
    if (remaining.length) throw new Error('HLS delivery expiry not confirmed for ' + remaining.length + ' synthetic URLs');
    console.log('Synthetic HLS and thumbnail delivery absence verified for ' + verified.size + ' URLs at test edge');
  });
});
