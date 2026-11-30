import { describe, expect, it } from 'vitest';
import { parseAndroidRelease } from './androidRelease';
const asset = { name: 'VANTA-Android-123.apk', state: 'uploaded', size: 1000000,
  browser_download_url: 'https://github.com/alexjr5500/VANTA/releases/download/vanta-android-123/VANTA-Android-123.apk',
  digest: 'sha256:' + 'a'.repeat(64) };
const release = { tag_name: 'vanta-android-123', draft: false, prerelease: false,
  published_at: '2026-11-30T10:00:00Z', assets: [asset] };
describe('official Android release', () => {
  it('accepts only the versioned production asset', () => {
    expect(parseAndroidRelease(release)).toMatchObject({versionCode: 123, version: '0.1.123', url: asset.browser_download_url, sha256: 'a'.repeat(64)});
  });
  it.each([null, {}, {...release, draft: true}, {...release, prerelease: true},
    {...release, tag_name: 'debug'}, {...release, tag_name: 'vanta-android-0123'},
    {...release, published_at: 'invalid'}, {...release, assets: []},
    {...release, assets: [asset, asset]}, {...release, assets: [{...asset, size: 0}]},
    {...release, assets: [{...asset, digest: undefined}]},
    {...release, assets: [{...asset, name: 'app-debug.apk'}]},
    {...release, assets: [{...asset, browser_download_url: 'https://evil.example/app.apk'}]},
    {...release, assets: [{...asset, state: 'new'}]}])('fails closed for invalid metadata %#', value => {
      expect(parseAndroidRelease(value)).toBeNull();
  });
});
