import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const STRIPE_ORIGIN = 'https://api.stripe.com';
const API_VERSION = '2024-06-20';
const MAX_RESPONSE_BYTES = 1024 * 1024;
const PROBES = Object.freeze([
  { name: 'account identity', path: '/v1/account', object: 'account' },
  { name: 'sandbox balance', path: '/v1/balance', object: 'balance' },
  { name: 'balance transactions', path: '/v1/balance_transactions?limit=1', object: 'list' },
  { name: 'checkout sessions', path: '/v1/checkout/sessions?limit=1', object: 'list' },
  { name: 'payment intents', path: '/v1/payment_intents?limit=1', object: 'list' },
  { name: 'charges', path: '/v1/charges?limit=1', object: 'list' },
  { name: 'refunds', path: '/v1/refunds?limit=1', object: 'list' },
  { name: 'disputes', path: '/v1/disputes?limit=1', object: 'list' },
]);
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Provider responses are parsed in memory only, with a bounded body.
// Never include the provider response, account ID, request URL or credential
// in errors, summaries, GitHub logs or artifacts.
async function boundedJson(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing response');
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error('Response too large');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** A credential/permission probe, NOT completed-payment, order, ledger or bank
 * settlement evidence. Fixed-origin GET only, with no connected-account header.
 * Injected fetch is exclusively a test seam. */
export async function verifyStripeSandboxCredential({ key, expectedAccount, fetcher = fetch }) {
  if (typeof key !== 'string' || !/^rk_test_[A-Za-z0-9_]{10,200}$/.test(key)) {
    throw new Error('Restricted Stripe sandbox key required');
  }
  if (typeof expectedAccount !== 'string' || !/^acct_[A-Za-z0-9]{1,140}$/.test(expectedAccount)) {
    throw new Error('Pinned Stripe sandbox account ID required');
  }

  const passed = [];
  for (const probe of PROBES) {
    let response;
    try {
      response = await fetcher(new URL(probe.path, STRIPE_ORIGIN), {
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + key, 'Stripe-Version': API_VERSION, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new Error('Stripe GET failed: ' + probe.name);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      // Only the fixed probe name and an HTTP status; no Stripe error body.
      const status = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599
        ? response.status : 'unknown';
      throw new Error('Stripe GET denied: ' + probe.name + ' (HTTP ' + status + ')');
    }
    let value;
    try { value = await boundedJson(response); }
    catch { throw new Error('Invalid Stripe response: ' + probe.name); }
    if (!isObject(value) || value.object !== probe.object) {
      throw new Error('Invalid Stripe response: ' + probe.name);
    }
    if (probe.object === 'account' && value.id !== expectedAccount) {
      throw new Error('Stripe sandbox account mismatch');
    }
    if (probe.object === 'balance' && value.livemode !== false) {
      throw new Error('Stripe sandbox mode not verified');
    }
    if (value.livemode === true) throw new Error('Live-mode response refused');
    if (probe.object === 'list' && (!Array.isArray(value.data) || value.data.length > 1 ||
      value.data.some(row => !isObject(row) || row.livemode === true))) {
      throw new Error('Invalid or live-mode Stripe list: ' + probe.name);
    }
    passed.push(probe.name);
  }
  return { provider: 'stripe', mode: 'test', result: 'CREDENTIAL_READ_PROBE_PASSED',
    probesPassed: passed.length, probes: passed, checkoutVerified: false,
    settlementVerified: false, cashEligibleCents: 0 };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (process.env.NODE_ENV !== 'test' || process.env.RUNNER_DEBUG === '1') {
    console.error('Use an isolated test process with debugging disabled.');
    process.exitCode = 1;
  } else {
    try {
      const report = await verifyStripeSandboxCredential({
        key: process.env.VANTA_STRIPE_RECONCILIATION_TEST_KEY,
        expectedAccount: process.env.VANTA_STRIPE_RECONCILIATION_ACCOUNT,
      });
      console.log(JSON.stringify(report, null, 2));
    } catch (error) {
      // Only our fixed, sanitized messages are reachable through this CLI.
      console.error(error instanceof Error ? error.message : 'Stripe sandbox credential check failed');
      process.exitCode = 1;
    }
  }
}
