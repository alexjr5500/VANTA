/** Derive the browser signaling endpoint from the server that issues the token.
 *  For LiveKit Cloud, the server host is authoritative. Self-hosted setups may
 *  expose a different public WSS bridge, which must be configured explicitly.
 *  Never forward credentials or query parameters from environment URLs.
 */
function websocketUrl(raw?: string): URL | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw.trim());
    if (url.username || url.password || url.search || url.hash) return undefined;
    if (url.protocol === 'https:') url.protocol = 'wss:';
    else if (url.protocol === 'http:') url.protocol = 'ws:';
    if (url.protocol !== 'wss:' && url.protocol !== 'ws:') return undefined;
    return url;
  } catch { return undefined; }
}

export function resolveLiveSignalingUrl(host?: string, browserUrl?: string): string | undefined {
  const server = websocketUrl(host);
  if (server?.hostname.endsWith('.livekit.cloud')) {
    server.protocol = 'wss:';
    return server.toString();
  }
  const configured = websocketUrl(browserUrl);
  if (configured) return configured.toString();
  // A public HTTPS endpoint can serve as the signaling endpoint; do not expose
  // a private HTTP service address or guess a port in a browser deployment.
  if (server?.protocol === 'wss:') return server.toString();
  return undefined;
}
