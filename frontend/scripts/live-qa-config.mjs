// QA-only, fail-closed build validation. Never import backend credentials.
const denied = /^(?:DATABASE_URL|REDIS_URL|LIVEKIT_(?:HOST|API_KEY|API_SECRET)|JWT_SECRET|JWT_REFRESH_SECRET|ENCRYPTION_(?:KEY|SALT)|(?:STRIPE|SMTP|SENDGRID|CLOUDINARY|SUPERTOKENS|TWILIO|FIREBASE|GOOGLE|APPLE|VAPID|FIREBLOCKS|VANTA_TREASURY|NEXT_PUBLIC_(?:SUPABASE|FIREBASE|GOOGLE|SENTRY|STRIPE))_.*)$/i;
const prodWeb = /(?:^|\.)(?:vanta\.app|sparkliveapp\.xyz|vanta-nu\.vercel\.app)$/i;
function exact(value, label, protocol, comparisonOnly = false) {
  if (!value) throw Error('LIVE QA build blocked: missing ' + label);
  let u;
  try { u = new URL(value); } catch { throw Error('LIVE QA build blocked: invalid ' + label); }
  if (u.protocol !== protocol || u.origin !== value || u.username || u.password || u.port || (!comparisonOnly && prodWeb.test(u.hostname)) || u.hostname === 'localhost' || u.hostname.endsWith('.railway.internal')) {
    throw Error('LIVE QA build blocked: unsafe ' + label);
  }
  return u;
}
function cloud(value, label) {
  if (!/^[a-z0-9-]+\.livekit\.cloud$/.test(value || '')) throw Error('LIVE QA build blocked: invalid ' + label);
  return value;
}
export function liveQaConfig(env = process.env) {
  if (env.NEXT_PUBLIC_VANTA_LIVE_QA !== '1') return null;
  for (const [name, value] of Object.entries(env)) {
    if (value && denied.test(name)) throw Error('LIVE QA build blocked: forbidden variable ' + name);
  }
  const api = exact(env.NEXT_PUBLIC_API_URL, 'NEXT_PUBLIC_API_URL', 'https:');
  const socket = exact(env.NEXT_PUBLIC_SOCKET_URL, 'NEXT_PUBLIC_SOCKET_URL', 'https:');
  const expected = exact(env.VANTA_LIVE_QA_EXPECTED_API_ORIGIN, 'expected QA API origin', 'https:');
  const productionApi = exact(env.VANTA_LIVE_QA_PRODUCTION_API_ORIGIN, 'production API comparison origin', 'https:', true);
  if (api.origin !== expected.origin || socket.origin !== api.origin || api.origin === productionApi.origin) throw Error('LIVE QA build blocked: API/socket isolation mismatch');
  const testHost = cloud(env.VANTA_LIVE_QA_TEST_LIVEKIT_HOST, 'test LiveKit hostname');
  const productionHost = cloud(env.VANTA_LIVE_QA_PRODUCTION_LIVEKIT_HOST, 'production LiveKit hostname');
  const rtc = exact(env.NEXT_PUBLIC_LIVEKIT_URL, 'NEXT_PUBLIC_LIVEKIT_URL', 'wss:');
  if (testHost === productionHost || rtc.hostname !== testHost) throw Error('LIVE QA build blocked: LiveKit isolation mismatch');
  const csp = [
    "default-src 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
    "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:", "img-src 'self' data: blob: " + api.origin,
    "media-src 'self' blob: data: " + api.origin,
    "connect-src 'self' " + api.origin + " wss://" + api.hostname + " " + rtc.origin + " https://" + rtc.hostname,
    "worker-src 'self' blob:", "frame-src 'none'", "form-action 'self'"
  ].join('; ');
  return {api: api.origin, socket: socket.origin, rtc: rtc.origin, csp};
}
