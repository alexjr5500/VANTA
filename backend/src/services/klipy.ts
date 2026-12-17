import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_MEDIA_BYTES = 8 * 1024 * 1024;
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const BASE = 'https://api.klipy.com/api/v1/';
type Kind = 'gif' | 'sticker';
type Grant = { user: string; url: string; exp: number };
export function klipyKey(): string | undefined {
  return process.env.KLIPY_ENABLED === 'true' ? process.env.KLIPY_API_KEY?.trim() || undefined : undefined;
}
export function safeKlipyUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 2048) return;
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && url.hostname === 'static.klipy.com' && !url.port && !url.username && !url.password && !url.hash && !url.search) return url.href;
  } catch { /* reject invalid URL */ }
}
const mac = (key: string, value: string) => createHmac('sha256', key).update(value).digest('base64url');
export function grantMedia(key: string, user: string, url: string, now = Date.now()): string {
  const data = Buffer.from(JSON.stringify({ user: mac(key, 'user:' + user), url, exp: now + 10 * 60_000 })).toString('base64url');
  return data + '.' + mac(key, 'media:' + data);
}
export function readGrant(key: string, user: string, token: unknown, now = Date.now()): string | undefined {
  if (typeof token !== 'string' || token.length > 4096) return;
  const [data, sig, extra] = token.split('.');
  if (!data || !sig || extra !== undefined) return;
  const expected = Buffer.from(mac(key, 'media:' + data));
  const actual = Buffer.from(sig);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return;
  try {
    const grant = JSON.parse(Buffer.from(data, 'base64url').toString()) as Grant;
    if (grant.user === mac(key, 'user:' + user) && Number.isSafeInteger(grant.exp) && grant.exp > now) return safeKlipyUrl(grant.url);
  } catch { /* reject malformed grant */ }
}
export async function boundedBody(response: Response, limit: number): Promise<Buffer> {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('Invalid provider response');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) throw new Error('Provider response too large');
      chunks.push(value);
    }
    return Buffer.concat(chunks, length);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
export function parseCatalogInput(body: unknown): { kind: Kind; query: string; page: number } | undefined {
  if (!body || typeof body !== 'object') return;
  const { kind, query = '', page = 1 } = body as Record<string, unknown>;
  if ((kind !== 'gif' && kind !== 'sticker') || typeof query !== 'string' || query.length > 80 || /[\x00-\x1f\x7f]/.test(query) || typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > 10) return;
  return { kind, query: query.trim(), page };
}
export async function catalog(key: string, user: string, input: NonNullable<ReturnType<typeof parseCatalogInput>>, request = fetch) {
  const { kind, query, page } = input;
  const params = new URLSearchParams({ page: String(page), per_page: '24', customer_id: mac(key, 'customer:' + user), content_filter: 'high', format_filter: 'gif' });
  if (query) params.set('q', query);
  const url = BASE + encodeURIComponent(key) + '/' + (kind === 'gif' ? 'gifs' : 'stickers') + '/' + (query ? 'search' : 'trending') + '?' + params;
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
  const payload = JSON.parse((await boundedBody(response, MAX_CATALOG_BYTES)).toString('utf8'));
  if (payload?.result !== true || !Array.isArray(payload?.data?.data)) throw new Error('Invalid provider catalog');
  const seen = new Set<string>();
  const items = [];
  for (const item of payload.data.data.slice(0, 24)) {
    if (!item || (item.type && item.type !== 'gif' && item.type !== 'sticker') || !Number.isSafeInteger(item.id) || seen.has(String(item.id)) || typeof item.title !== 'string') continue;
    const variants = ['hd', 'md', 'sm', 'xs'].map(size => item.file?.[size]?.gif);
    const eligible = variants.filter(media => media && safeKlipyUrl(media.url) && Number.isSafeInteger(media.size) && media.size > 0 && media.size <= MAX_MEDIA_BYTES && media.width > 0 && media.height > 0 && media.width <= 2048 && media.height <= 2048);
    const full = eligible[0];
    if (!full) continue;
    const preview = eligible[eligible.length - 1];
    seen.add(String(item.id));
    items.push({ id: 'klipy-' + kind + '-' + item.id, name: item.title.slice(0, 120), preview: safeKlipyUrl(preview.url), grant: grantMedia(key, user, safeKlipyUrl(full.url)!) });
  }
  return { items, hasMore: page < 10 && (payload.data.has_next === true || (payload.data.has_next !== false && payload.data.data.length === 24)) };
}
export async function downloadGif(url: string, request = fetch): Promise<Buffer> {
  if (!safeKlipyUrl(url)) throw new Error('Invalid media host');
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'image/gif') {
    await response.body?.cancel(); throw new Error('Invalid GIF content type');
  }
  const bytes = await boundedBody(response, MAX_MEDIA_BYTES);
  const signature = bytes.subarray(0, 6).toString('ascii');
  if (bytes.length < 14 || (signature !== 'GIF87a' && signature !== 'GIF89a') || !bytes.readUInt16LE(6) || !bytes.readUInt16LE(8) || bytes.readUInt16LE(6) > 2048 || bytes.readUInt16LE(8) > 2048) throw new Error('Invalid GIF');
  return bytes;
}
