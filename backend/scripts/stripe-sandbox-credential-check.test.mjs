import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyStripeSandboxCredential } from './stripe-sandbox-credential-check.mjs';

const key = ['rk','test','syntheticFixture123'].join('_');
const expectedAccount = 'acct_SyntheticOnly';
function fixture(overrides = {}) {
  const calls = [];
  const fetcher = async (url, options) => {
    const path = url.pathname;
    calls.push(path);
    assert.equal(url.origin, 'https://api.stripe.com');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    assert.equal(options.headers['Stripe-Version'], '2024-06-20');
    assert.equal(options.headers['Stripe-Account'], undefined);
    if (path !== '/v1/account' && path !== '/v1/balance') assert.equal(url.searchParams.get('limit'), '1');
    if (Object.hasOwn(overrides, path)) return overrides[path]();
    if (path === '/v1/account') return Response.json({ object: 'account', id: expectedAccount, email: 'private@example.invalid' });
    if (path === '/v1/balance') return Response.json({ object: 'balance', livemode: false, available: [{ amount: 987654 }] });
    return Response.json({ object: 'list', data: [{ id: 'private_provider_id', livemode: false }] });
  };
  return { calls, fetcher };
}
test('checks eight fixed GET endpoints and emits only a non-settlement summary', async () => {
  const f = fixture();
  const result = await verifyStripeSandboxCredential({ key, expectedAccount, fetcher: f.fetcher });
  assert.deepEqual(f.calls, ['/v1/account','/v1/balance','/v1/balance_transactions','/v1/checkout/sessions',
    '/v1/payment_intents','/v1/charges','/v1/refunds','/v1/disputes']);
  assert.equal(result.probesPassed, 8);
  assert.equal(result.checkoutVerified, false);
  assert.equal(result.settlementVerified, false);
  assert.equal(result.cashEligibleCents, 0);
  assert.doesNotMatch(JSON.stringify(result), /private|987654|synthetic|Synthetic/);
});
test('refuses missing, live and unrestricted credentials and missing account before network', async () => {
  const f = fixture();
  for (const invalid of [undefined, ['rk','live','syntheticFixture123'].join('_'), ['sk','test','syntheticFixture123'].join('_')]) {
    await assert.rejects(verifyStripeSandboxCredential({ key: invalid, expectedAccount, fetcher: f.fetcher }), /Restricted/);
  }
  await assert.rejects(verifyStripeSandboxCredential({ key, expectedAccount: '', fetcher: f.fetcher }), /Pinned/);
  assert.equal(f.calls.length, 0);
});
test('refuses wrong account before checking balances', async () => {
  const f = fixture({ '/v1/account': () => Response.json({ object: 'account', id: 'acct_wrong' }) });
  await assert.rejects(verifyStripeSandboxCredential({ key, expectedAccount, fetcher: f.fetcher }), /^Error: Stripe sandbox account mismatch$/);
  assert.deepEqual(f.calls, ['/v1/account']);
});
test('refuses live balance or live list data', async () => {
  const f = fixture({ '/v1/balance': () => Response.json({ object: 'balance', livemode: true }) });
  await assert.rejects(verifyStripeSandboxCredential({ key, expectedAccount, fetcher: f.fetcher }), /sandbox mode not verified/);
  const g = fixture({ '/v1/charges': () => Response.json({ object: 'list', data: [{ livemode: true }] }) });
  await assert.rejects(verifyStripeSandboxCredential({ key, expectedAccount, fetcher: g.fetcher }), /live-mode Stripe list/);
});
test('denied requests disclose only endpoint label and HTTP status, not provider response', async () => {
  const f = fixture({ '/v1/refunds': () => new Response(key + ' private', { status: 403 }) });
  await assert.rejects(verifyStripeSandboxCredential({ key, expectedAccount, fetcher: f.fetcher }), /^Error: Stripe GET denied: refunds \(HTTP 403\)$/);
  assert.equal(f.calls.at(-1), '/v1/refunds');
});
test('redacts thrown transport failures', async () => {
  const f = fixture({ '/v1/account': () => { throw new Error(key + ' private'); } });
  await assert.rejects(verifyStripeSandboxCredential({ key, expectedAccount, fetcher: f.fetcher }), /^Error: Stripe GET failed: account identity$/);
});
test('rejects malformed and oversized provider responses without echoing content', async () => {
  const f = fixture({ '/v1/account': () => new Response('private' + 'x'.repeat(1024*1024)) });
  await assert.rejects(verifyStripeSandboxCredential({ key, expectedAccount, fetcher: f.fetcher }), /^Error: Invalid Stripe response: account identity$/);
  const g = fixture({ '/v1/checkout/sessions': () => Response.json({ object: 'list', data: [null] }) });
  await assert.rejects(verifyStripeSandboxCredential({ key, expectedAccount, fetcher: g.fetcher }), /^Error: Invalid or live-mode Stripe list: checkout sessions$/);
});
