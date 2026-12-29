import { shopSandboxEnabled } from './shop-sandbox.config';
export function shopCardEnabled(): boolean {
  return shopSandboxEnabled() && process.env.VANTA_SHOP_CARD_TEST_ENABLED === 'true'
    // Preserve existing sandbox keys and permit a least-privilege restricted test key.
    // The sandbox/test-mode gate above still refuses every production runtime.
    && /^(?:sk_test_[A-Za-z0-9]+|rk_test_[A-Za-z0-9_]{10,200})$/.test(process.env.VANTA_SHOP_STRIPE_SECRET_KEY || '')
    && /^whsec_[A-Za-z0-9]+$/.test(process.env.VANTA_SHOP_STRIPE_WEBHOOK_SECRET || '');
}
