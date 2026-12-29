/**
 * Browser-side defense in depth for authenticated VANTA card-test orders.
 * Stripe's session URL is opaque; server-side test identity, order binding
 * and paid verification are authoritative. Keep the exact hosted provider
 * origin and reject malformed, credential-bearing or obvious live links.
 */
export function isHostedCardTestCheckoutUrl(url: unknown, provider: unknown): url is string {
  if (typeof url !== 'string' || !/^https:\/\//i.test(url) || /[\s\\]/.test(url) || Array.from(url).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    if (provider === 'paystack') return u.hostname === 'checkout.paystack.com' && /^\/[A-Za-z0-9_-]+$/.test(u.pathname);
    if (provider != null && provider !== 'stripe') return false;
    return u.hostname === 'checkout.stripe.com' && !/cs_live_/i.test(u.pathname + u.search + u.hash) &&
      (u.pathname !== '/' || !!u.search || !!u.hash);
  } catch { return false; }
}
