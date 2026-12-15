import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const COOKIE = '__Secure-vanta-device-roster';
const operations = new Set(['initialize', 'enroll', 'remove', 'switch', 'recover']);
function reject(status: number) {
  return NextResponse.json({ error: 'Account operation unavailable.' }, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
async function forward(req: NextRequest, context: { params: Promise<{ operation?: string[] }> }) {
  if (process.env.DEVICE_ACCOUNT_PREVIEW !== 'true') return reject(404);
  const parts = (await context.params).operation ?? [];
  const op = parts.join('/');
  if ((req.method === 'GET' && op !== '') || (req.method === 'POST' && !operations.has(op))) return reject(404);
  const origin = req.nextUrl.origin;
  // Browser request must be same-origin, including for cookie-authenticated GET.
  if (!origin.startsWith('https://') || req.headers.get('sec-fetch-site') !== 'same-origin' ||
      (req.method === 'POST' && req.headers.get('origin') !== origin) ||
      req.headers.get('x-vanta-device-request') !== '1') return reject(403);
  const authorization = req.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ') || authorization.length > 8192) return reject(401);
  const base = process.env.NEXT_PUBLIC_API_URL;
  if (!base) return reject(503);
  let upstream: URL;
  try {
    upstream = new URL('/api/auth/device-accounts' + (op ? '/' + op : ''), base);
    if (upstream.protocol !== 'https:' || upstream.username || upstream.password) return reject(503);
  } catch { return reject(503); }
  const headers = new Headers({ authorization, origin, 'x-vanta-device-request': '1', 'content-type': 'application/json' });
  const cookie = req.cookies.get(COOKIE)?.value;
  if (cookie && /^[a-f0-9]{64}$/.test(cookie)) headers.set('cookie', COOKIE + '=' + cookie);
  let body: string | undefined;
  if (req.method === 'POST') {
    body = await req.text();
    if (body.length > 12000) return reject(413);
  }
  try {
    const response = await fetch(upstream, { method: req.method, headers, body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) });
    const result = new NextResponse(await response.text(), { status: response.status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' } });
    const setCookie = response.headers.get('set-cookie');
    if (op === 'initialize' && response.status === 201 && setCookie?.startsWith(COOKIE + '=')) result.headers.set('set-cookie', setCookie);
    return result;
  } catch { return reject(503); }
}
export const GET = forward;
export const POST = forward;
