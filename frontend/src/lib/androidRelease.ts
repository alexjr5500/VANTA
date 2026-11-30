// Only the official public repository and versioned production asset are trusted.
const releaseRoot = 'https://github.com/alexjr5500/VANTA/releases/download/';
export const androidReleaseApi = 'https://api.github.com/repos/alexjr5500/VANTA/releases/latest';
export type AndroidRelease = {
  versionCode: number; version: string; url: string; bytes: number;
  publishedAt: string; sha256: string;
};
export function parseAndroidRelease(value: unknown): AndroidRelease | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  if (r.draft !== false || r.prerelease !== false || typeof r.tag_name !== 'string') return null;
  const match = /^vanta-android-([1-9][0-9]{0,9})$/.exec(r.tag_name);
  if (!match || typeof r.published_at !== 'string' || !Number.isFinite(Date.parse(r.published_at))) return null;
  const versionCode = Number(match[1]);
  if (versionCode > 2100000000 || !Array.isArray(r.assets)) return null;
  const name = 'VANTA-Android-' + versionCode + '.apk';
  const url = releaseRoot + r.tag_name + '/' + name;
  const assets = r.assets.filter((a: unknown) => a && typeof a === 'object' && (a as Record<string, unknown>).name === name);
  if (assets.length !== 1) return null;
  const a = assets[0] as Record<string, unknown>;
  if (a.browser_download_url !== url || a.state !== 'uploaded' ||
      typeof a.size !== 'number' || !Number.isSafeInteger(a.size) || a.size <= 0 ||
      typeof a.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(a.digest)) return null;
  return { versionCode, version: '0.1.' + versionCode, url, bytes: a.size,
    publishedAt: r.published_at, sha256: a.digest.slice(7) };
}
