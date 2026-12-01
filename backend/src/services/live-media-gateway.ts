import http, { type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { verifyMediaAdmission, type MediaAdmission } from '../security/live-media-admission';

type Options = { key: string; secret: string; upstream: string; authorize: (request: MediaAdmission) => Promise<void> };
const AUTH_TIMEOUT = 4000;
const MAX_PENDING = 128;

export function createLiveMediaGateway(options: Options) {
  const upstream = new URL(options.upstream);
  // Run next to LiveKit. Never proxy to a browser-controlled target or expose
  // LiveKit administration endpoints. The upstream HTTP port MUST be private.
  if (upstream.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(upstream.hostname) || upstream.username || upstream.password ||
      upstream.pathname !== '/' || upstream.search || upstream.hash) throw new Error('Private loopback LiveKit upstream required');
  if (!options.key || !options.secret) throw new Error('LiveKit signing credentials required');
  let pending = 0;
  async function admit(req: IncomingMessage, expected: string) {
    if (pending >= MAX_PENDING) throw new Error('Admission busy');
    if (!req.url?.startsWith('/') || req.url.startsWith('//') || req.url.length > 12000) throw new Error('Invalid request');
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== expected) throw new Error('Invalid media endpoint');
    const values = url.searchParams.getAll('access_token');
    if (values.length > 1) throw new Error('Ambiguous credential');
    const header = req.headers.authorization;
    const bearer = header?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (header && !bearer) throw new Error('Invalid credential');
    if (bearer && values[0] && bearer !== values[0]) throw new Error('Ambiguous credential');
    const grant = verifyMediaAdmission(bearer || values[0] || '', options.key, options.secret);
    pending++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Keep the concurrency slot occupied until the actual policy read settles,
    // even if the caller's deadline expires.
    const check = Promise.resolve().then(() => options.authorize(grant)).finally(() => pending--);
    try {
      await Promise.race([check, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Admission timeout')), AUTH_TIMEOUT); })]);
    } finally { if (timer) clearTimeout(timer); }
    return url;
  }
  const headers = (req: IncomingMessage) => ({
    host: upstream.host,
    ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}),
    ...(req.headers.origin ? { origin: req.headers.origin } : {}),
    ...(req.headers['user-agent'] ? { 'user-agent': req.headers['user-agent'] } : {}),
  });
  const server = http.createServer({ maxHeaderSize: 16384, requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    // No cookies are forwarded; bearer credentials are required for admission.
    if (origin && !/[\r\n]/.test(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
    if (req.method === 'OPTIONS' && req.url?.split('?')[0] === '/rtc/validate') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.writeHead(204).end(); return;
    }
    if (req.method !== 'GET' || req.url?.split('?')[0] !== '/rtc/validate') { res.writeHead(404).end(); return; }
    try {
      const url = await admit(req, '/rtc/validate');
      if (res.destroyed) return;
      const outgoing = http.request(new URL(url.pathname + url.search, upstream), { method: 'GET', headers: headers(req), timeout: 5000 }, response => {
        res.writeHead(response.statusCode || 502, { 'Content-Type': response.headers['content-type'] || 'text/plain' });
        response.pipe(res);
      });
      outgoing.on('timeout', () => outgoing.destroy());
      outgoing.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      res.on('close', () => outgoing.destroy());
      outgoing.end();
    } catch { if (!res.destroyed) res.writeHead(403).end(); }
  });
  server.on('upgrade', async (req, client: Duplex, head) => {
    client.on('error', () => client.destroy());
    const reject = (status = '403 Forbidden') => {
      if (!client.destroyed) client.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    };
    try {
      if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket' || head.length > 16384) return reject();
      client.pause();
      const url = await admit(req, '/rtc');
      if (client.destroyed) return;
      const outgoing = http.request(new URL(url.pathname + url.search, upstream), {
        method: 'GET', timeout: 5000, headers: {
          ...headers(req), connection: 'Upgrade', upgrade: 'websocket',
          'sec-websocket-key': req.headers['sec-websocket-key'] || '',
          'sec-websocket-version': req.headers['sec-websocket-version'] || '13',
          ...(req.headers['sec-websocket-protocol'] ? { 'sec-websocket-protocol': req.headers['sec-websocket-protocol'] } : {}),
          ...(req.headers['sec-websocket-extensions'] ? { 'sec-websocket-extensions': req.headers['sec-websocket-extensions'] } : {}),
        },
      });
      outgoing.on('timeout', () => outgoing.destroy());
      outgoing.on('error', () => reject('502 Bad Gateway'));
      outgoing.on('response', response => { response.resume(); reject(response.statusCode === 401 || response.statusCode === 403 ? '403 Forbidden' : '502 Bad Gateway'); });
      outgoing.on('upgrade', (response, remote, upstreamHead) => {
        if (client.destroyed || response.statusCode !== 101) { remote.destroy(); return; }
        remote.setTimeout(0);
        client.write('HTTP/1.1 101 Switching Protocols\r\n' + response.rawHeaders.reduce((lines: string[], value, i, arr) => i % 2 ? lines : [...lines, value + ': ' + arr[i + 1]], []).join('\r\n') + '\r\n\r\n');
        if (upstreamHead.length) client.write(upstreamHead);
        if (head.length) remote.write(head);
        remote.on('error', () => client.destroy());
        remote.on('close', () => client.destroy());
        client.on('close', () => remote.destroy());
        client.pipe(remote).pipe(client);
        client.resume();
      });
      client.on('close', () => outgoing.destroy());
      outgoing.end();
    } catch { reject(); }
  });
  return server;
}
