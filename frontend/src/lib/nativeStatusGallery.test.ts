import { describe, expect, it } from 'vitest';
import { parseNativeGallery } from './nativeStatusGallery';

const origin = 'https://vanta-nu.vercel.app';
const nonce = 'fa17caaa-20d1-4000-9000-fb852af70b3d';
const prefix = origin + '/__vanta_native_gallery/' + nonce + '/';

describe('native Status gallery permission and media responses', () => {
  it('validates legitimate local gallery image/video entries', () => {
    const item = { id: 'i42', name: 'photo.jpg', mimeType: 'image/jpeg', size: 8000,
      thumbnailUrl: prefix + 'thumb/i42', mediaUrl: prefix + 'full/i42' };
    const result = parseNativeGallery(JSON.stringify({ status: 'ready', items: [item] }), origin, nonce);
    expect(result.status).toBe('ready');
    expect(result.items).toEqual([item]);
  });

  it('preserves valid optional album metadata without breaking older APKs', () => {
    const item = { id: 'i42', name: 'photo.jpg', mimeType: 'image/jpeg', size: 8000,
      thumbnailUrl: prefix + 'thumb/i42', mediaUrl: prefix + 'full/i42' };
    const album = { albumId: '42', albumName: 'Camera' };
    const result = parseNativeGallery(JSON.stringify({ status: 'ready', items: [
      { ...item, ...album }, { ...item, albumId: '42', albumName: 'x'.repeat(121) }, item,
    ] }), origin, nonce);
    expect(result.items).toEqual([{ ...item, ...album }, item, item]);
  });

  it('never leaks photos before permission', () => {
    const result = parseNativeGallery(JSON.stringify({
      status: 'permission', items: [{ id: 'i42', name: 'secret.jpg' }],
    }), origin, nonce);
    expect(result).toEqual({ status: 'permission', items: [] });
  });

  it('rejects forged non-local media URLs', () => {
    const result = parseNativeGallery(JSON.stringify({ status: 'ready', items: [{
      id: 'i42', name: 'photo.jpg', mimeType: 'image/jpeg', size: 12,
      thumbnailUrl: 'https://other.example/photo', mediaUrl: prefix + 'full/i42',
    }] }), origin, nonce);
    expect(result.items).toEqual([]);
  });

  it('handles malformed data and clips untrusted result count', () => {
    expect(parseNativeGallery('{bad', origin, nonce)).toEqual({ status: 'error', items: [] });
    expect(parseNativeGallery('null', origin, nonce)).toEqual({ status: 'error', items: [] });
  });
});

it('keeps valid video duration metadata optional for older gallery bridges', () => {
  const video = { id: 'v7', name: 'clip.mp4', mimeType: 'video/mp4', size: 2000,
    thumbnailUrl: prefix + 'thumb/v7', mediaUrl: prefix + 'full/v7' };
  const parse = (durationMs?: unknown) => parseNativeGallery(
    JSON.stringify({ status: 'ready', items: [{ ...video, durationMs }] }), origin, nonce
  ).items[0];
  expect(parse(12345)).toEqual({ ...video, durationMs: 12345 });
  for (const bad of [undefined, -1, 0, '1234', 2.5]) expect(parse(bad)).toEqual(video);
});
