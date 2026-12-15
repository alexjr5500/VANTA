// Exact public frontend authorities. Next's req.nextUrl.origin may instead
// contain an internal listener authority behind Railway/Next standalone.
const origins = new Map([
  ['vanta-nu.vercel.app', 'https://vanta-nu.vercel.app'],
  ['vanta-frontend-production-26cc360d.up.railway.app', 'https://vanta-frontend-production-26cc360d.up.railway.app'],
]);
export function resolveDeviceAccountOrigin(headers: Headers, nextOrigin: string, method: string): string | null {
  if (headers.get('sec-fetch-site') !== 'same-origin') return null;
  if (headers.get('x-vanta-device-request') !== '1') return null;
  const forwardedProto = headers.get('x-forwarded-proto');
  if (forwardedProto && forwardedProto !== 'https') return null;
  const host = headers.get('host');
  const forwarded = headers.get('x-forwarded-host');
  // Never accept comma-separated or arbitrary forwarding authorities.
  if (host?.includes(',') || forwarded?.includes(',')) return null;
  const matches = new Set<string>();
  for (const candidate of [host, forwarded]) {
    const publicOrigin = candidate && origins.get(candidate.toLowerCase());
    if (publicOrigin) matches.add(publicOrigin);
  }
  if ([...origins.values()].includes(nextOrigin)) matches.add(nextOrigin);
  if (matches.size !== 1) return null;
  const origin = [...matches][0];
  // The origin of a state-changing browser request must be present and exact.
  // A GET may omit Origin; when supplied it must still match.
  const browserOrigin = headers.get('origin');
  if ((method === 'POST' || browserOrigin !== null) && browserOrigin !== origin) return null;
  return origin;
}
