import { describe, expect, it } from 'vitest';
import { isHostedCardTestCheckoutUrl } from './shopCardCheckoutUrl';

describe('hosted test checkout navigation', () => {
  it.each([
    'https://checkout.stripe.com/c/pay/cs_test_fixture',
    'https://checkout.stripe.com/pay/cs_test_fixture',
    'https://checkout.stripe.com/c/session/opaque-synthetic-fixture#synthetic',
  ])('accepts official Stripe hosted URLs, including an opaque path', url => {
    expect(isHostedCardTestCheckoutUrl(url, 'stripe')).toBe(true);
    expect(isHostedCardTestCheckoutUrl(url, undefined)).toBe(true);
  });
  it.each([
    'https://checkout.stripe.com/c/pay/cs_live_fixture',
    'https://checkout.stripe.com/c/session/opaque?session=cs_live_fixture',
    'https://checkout.stripe.com.evil.test/c/pay/cs_test_fixture',
    'https://user@checkout.stripe.com/c/session/opaque',
    'https://checkout.stripe.com:444/c/session/opaque',
    'http://checkout.stripe.com/c/session/opaque',
    ' https://checkout.stripe.com/c/session/opaque',
    'https://checkout.stripe.com/',
    'https://evil.test/c/session/opaque',
    'javascript:alert(1)', null,
  ])('rejects untrusted URLs', url => expect(isHostedCardTestCheckoutUrl(url, 'stripe')).toBe(false));
  it('keeps Paystack restricted to its existing host and path', () => {
    expect(isHostedCardTestCheckoutUrl('https://checkout.paystack.com/test_checkout-123','paystack')).toBe(true);
    expect(isHostedCardTestCheckoutUrl('https://checkout.paystack.com/test/checkout','paystack')).toBe(false);
    expect(isHostedCardTestCheckoutUrl('https://checkout.stripe.com/c/session/opaque','paystack')).toBe(false);
    expect(isHostedCardTestCheckoutUrl('https://checkout.stripe.com/c/session/opaque','other')).toBe(false);
  });
});
