/** Prefer the token issuer's signaling URL, with an explicit build-time
 *  fallback for older backends. Never guess a production signaling port. */
export function resolveLiveKitUrl(options: {
  signalingUrl?: string;
  configuredUrl?: string;
  development?: boolean;
  hostname?: string;
  secure?: boolean;
}): string {
  const raw = options.signalingUrl || options.configuredUrl;
  if (raw) {
    let url: URL;
    try { url = new URL(raw); } catch { throw new Error('Invalid Live signaling configuration'); }
    if (url.username || url.password || url.search || url.hash ||
        (url.protocol !== 'ws:' && url.protocol !== 'wss:')) {
      throw new Error('Invalid Live signaling configuration');
    }
    if (options.secure && url.protocol !== 'wss:') {
      throw new Error('Secure Live signaling is required');
    }
    return url.toString();
  }
  if (options.development) {
    const host = options.hostname || 'localhost';
    return options.secure ? `wss://${host}:7443` : `ws://${host}:7880`;
  }
  throw new Error('Live signaling is not configured. Please try again later.');
}
