import { createHmac } from 'node:crypto';
export type KlipyReference = { kind: 'gif' | 'sticker'; id: string; slug: string };
/** No provider fetch or media download is permitted on this server. */
export function parseKlipyReference(raw: unknown): KlipyReference | undefined {
  if (typeof raw !== 'string' || raw.length > 512) return;
  try {
    const o = JSON.parse(raw);
    if (!o || Object.keys(o).sort().join(',') !== 'id,kind,slug' ||
        (o.kind !== 'gif' && o.kind !== 'sticker') || typeof o.id !== 'string' ||
        !/^[1-9][0-9]{0,19}$/.test(o.id) || typeof o.slug !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,200}$/.test(o.slug)) return;
    return {kind:o.kind,id:o.id,slug:o.slug};
  } catch { /* invalid reference */ }
}
export function klipyClientConfig(user: string, env = process.env) {
  const appKey = env.KLIPY_CLIENT_APP_KEY?.trim();
  const secret = env.KLIPY_CUSTOMER_ID_SECRET?.trim();
  if (env.KLIPY_DIRECT_ENABLED !== 'true' || !appKey || !/^[a-zA-Z0-9_-]{8,200}$/.test(appKey) ||
      !secret || !/^[a-f0-9]{64}$/i.test(secret) ||
      (env.NODE_ENV === 'production' && env.KLIPY_DIRECT_PRODUCTION_APPROVED !== 'true')) return;
  return { appKey, customerId: createHmac('sha256', secret).update('klipy-customer:v1:' + user).digest('hex') };
}
