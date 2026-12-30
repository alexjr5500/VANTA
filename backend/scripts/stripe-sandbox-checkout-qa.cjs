// Operator-only GitHub-hosted runner. Never imported by the API or workers.
// Test payments only. No public checkout link, provider IDs, raw errors or secrets.
const { createHash, randomBytes } = require('node:crypto');
const { readFileSync, writeFileSync, unlinkSync, existsSync } = require('node:fs');
const { join, resolve, isAbsolute } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { spawnSync } = require('node:child_process');

const DB_NAME = 'vanta_stripe_checkout_qa';
const WRITE_URL = 'postgresql://test:test@127.0.0.1:5432/' + DB_NAME;
const READ_URL = 'postgresql://stripeqa_reader:stripeqa_reader@127.0.0.1:5432/' + DB_NAME;
const PAYER = 'vanta_stripe_sandbox_qa_payer';
const PACKAGE = 'pkg_starter';
const BRANCH = 'refs/heads/prepare-monetization-release-safety';
const MODE = 'VANTA_CI_STRIPE_CHECKOUT_QA';
const CHECKOUT_KEY = 'VANTA_STRIPE_CHECKOUT_TEST_KEY';
const READ_KEY = 'VANTA_STRIPE_RECONCILIATION_TEST_KEY';
const ACCOUNT = 'VANTA_STRIPE_RECONCILIATION_ACCOUNT';
const SECRET_NAMES = [CHECKOUT_KEY, READ_KEY, ACCOUNT, 'VANTA_SHOP_STRIPE_SECRET_KEY', 'VANTA_SHOP_STRIPE_WEBHOOK_SECRET'];
const SAFE_TIMEOUT_MS = 15 * 60 * 1000;
class QaError extends Error {}
const report = line => process.stdout.write(line + '\n');
function requireCondition(ok, message) { if (!ok) throw new QaError(message); }

function assertRunner(env, phase) {
  requireCondition(['prepare', 'read-preflight', 'checkout', 'evidence'].includes(phase), 'Unknown checkout QA phase');
  requireCondition(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    env.GITHUB_REPOSITORY === 'alexjr5500/VANTA' && env.NODE_ENV === 'test' &&
    env[MODE] === 'yes' && env.RUNNER_DEBUG !== '1', 'Only the designated hosted-runner test environment is allowed');
  if (phase !== 'prepare') {
    requireCondition(env.GITHUB_REF === BRANCH &&
      ['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) &&
      env.VANTA_STRIPE_SANDBOX_CHECKOUT_APPROVED === 'true' &&
      env.VANTA_FINANCE_SANDBOX_APPROVED === 'true', 'Protected checkout branch and operator opt-ins required');
  }
  if (phase === 'prepare' || phase === 'checkout') {
    requireCondition(env.DATABASE_URL === WRITE_URL && !env.VANTA_FINANCE_SANDBOX_DATABASE_URL,
      'Exact disposable writer database required');
  } else if (phase === 'evidence') {
    requireCondition(!env.DATABASE_URL && env.VANTA_FINANCE_SANDBOX_DATABASE_URL === READ_URL,
      'Exact disposable read-only database required');
  } else {
    requireCondition(!env.DATABASE_URL && !env.VANTA_FINANCE_SANDBOX_DATABASE_URL,
      'Credential preflight may not connect to a database');
  }
  const allowed = phase === 'checkout' ? [CHECKOUT_KEY, ACCOUNT] :
    phase === 'read-preflight' || phase === 'evidence' ? [READ_KEY, ACCOUNT] : [];
  requireCondition(SECRET_NAMES.every(name => allowed.includes(name) || !env[name]),
    'Unexpected credentials for this runner phase');
}

function validKey(key) { return typeof key === 'string' && /^rk_test_[A-Za-z0-9_]{10,200}$/.test(key); }
function validAccount(account) { return typeof account === 'string' && /^acct_[A-Za-z0-9]{1,140}$/.test(account); }
function digest(key) { return createHash('sha256').update(key).digest('hex'); }
function fingerprintPath(env) {
  requireCondition(typeof env.RUNNER_TEMP === 'string' && isAbsolute(env.RUNNER_TEMP), 'Private runner temporary directory required');
  return join(env.RUNNER_TEMP, 'vanta-stripe-checkout-readkey.sha256');
}
function assertSeparateKey(checkoutKey, readFingerprint) {
  requireCondition(validKey(checkoutKey) && /^[a-f0-9]{64}$/.test(readFingerprint),
    'Restricted test checkout credential and verified read credential required');
  requireCondition(digest(checkoutKey) !== readFingerprint, 'Checkout and reconciliation keys must be different');
}
function assertVerifiedReadKey(readKey, readFingerprint) {
  requireCondition(validKey(readKey) && digest(readKey) === readFingerprint, 'Read credential differs from protected preflight');
}

function starterCatalog() {
  const config = require('../dist/config/wallet.config');
  const starter = config.VANTA_COIN_PACKAGES.find(p => p.id === PACKAGE);
  requireCondition(starter?.id === PACKAGE && starter.coins === 100 && starter.price === 1,
    'Canonical starter package changed; review QA expectation before running');
  return starter;
}
function assertWallet(wallet, coins) {
  requireCondition(wallet && wallet.coinBalance === coins && wallet.totalCoinsPurchased === coins &&
    wallet.earningsBalance === 0 && wallet.lifetimeEarnings === 0 && wallet.bonusCoins === 0 &&
    wallet.lockedCoins === 0 && wallet.totalWithdrawn === 0 && wallet.totalCoinsReceived === 0 &&
    wallet.totalCoinsSent === 0 && wallet.isFrozen === false, 'Unexpected sandbox wallet projection');
}
function assertOrder(order, card, completed) {
  requireCondition(order && card && order.userId === PAYER && order.recipientUserId === null &&
    order.packageId === PACKAGE && order.coins === 100 && order.amount === 1 && order.currency === 'USD' &&
    order.provider === 'stripe' && order.paymentMethod === 'stripe-card' && order.paymentMode === 'test' &&
    card.orderId === order.id && card.payerId === PAYER && card.product === 'coins' && card.amountCents === 100 &&
    typeof card.sessionId === 'string' && /^cs_test_[A-Za-z0-9_]+$/.test(card.sessionId),
    'Checkout/order binding mismatch');
  if (completed) {
    requireCondition(order.status === 'COMPLETED' && order.providerOrderId === 'test:' + order.id &&
      order.providerReference === null && order.refundedAt === null && order.confirmedAt instanceof Date &&
      card.paidAt instanceof Date && card.settledAt instanceof Date && card.paidAt <= order.confirmedAt &&
      card.settledAt >= order.confirmedAt && /^pi_[A-Za-z0-9]+$/.test(card.paymentIntentId || ''),
      'Completed checkout proof missing or inconsistent');
  } else {
    requireCondition(order.status === 'PENDING' && order.providerOrderId === null && order.confirmedAt === null &&
      card.paidAt === null && card.settledAt === null && card.paymentIntentId === null,
      'Unpaid order was prematurely credited');
  }
}
function assertPurchaseLedger(rows, order, wallet) {
  requireCondition(rows.length === 1, 'Expected exactly one wallet purchase ledger entry');
  const row = rows[0];
  let meta;
  try { meta = JSON.parse(row.metadata || 'null'); } catch { throw new QaError('Invalid purchase ledger metadata'); }
  requireCondition(row.walletId === wallet.id && row.userId === PAYER && row.reference === order.id &&
    row.type === 'PURCHASE' && row.currency === 'VANTA' && row.amount === 100 && row.fee === 0 &&
    row.balanceBefore === 0 && row.balance === 100 && row.status === 'COMPLETED' &&
    meta?.paymentMethod === 'stripe-card' && meta.provider === 'stripe' && meta.mode === 'test' &&
    meta.providerOrderId === 'test:' + order.id, 'Wallet purchase ledger mismatch');
}
async function assertDatabase(db, reader) {
  const [row] = await db.$queryRawUnsafe("SELECT current_database() AS name, current_user AS role_name, current_setting('transaction_read_only') AS read_only");
  requireCondition(row?.name === DB_NAME && row.role_name === (reader ? 'stripeqa_reader' : 'test') &&
    row.read_only === (reader ? 'on' : 'off'), 'Disposable database identity or access mode mismatch');
}
async function singleOrder(db) {
  const orders = await db.purchaseOrder.findMany({ take: 2 });
  requireCondition(orders.length === 1 && orders[0].userId === PAYER, 'Expected exactly one synthetic purchase order');
  const order = orders[0];
  const cards = await db.shopCardCheckout.findMany({ take: 2 });
  requireCondition(cards.length === 1 && cards[0].orderId === order.id, 'Expected exactly one synthetic checkout');
  return [order, cards[0]];
}
async function assertFixture(db, completed) {
  const starter = starterCatalog();
  const users = await db.user.findMany({ take: 2, select: { id: true, email: true, phone: true, phoneNumber: true, role: true } });
  requireCondition(users.length === 1 && users[0].id === PAYER && users[0].email === null &&
    users[0].phone === null && users[0].phoneNumber === null && users[0].role === 'USER', 'Non-synthetic user or unexpected fixture state');
  const packages = await db.sparkCoinPackage.findMany({ take: 2 });
  requireCondition(packages.length === 1 && packages[0].id === PACKAGE && packages[0].isActive &&
    packages[0].coins === starter.coins && packages[0].price === starter.price && packages[0].bonusCoins === 0,
    'Canonical synthetic package mismatch');
  const wallets = await db.wallet.findMany({ take: 2 });
  requireCondition(wallets.length === 1 && wallets[0].userId === PAYER, 'Unexpected wallet population');
  assertWallet(wallets[0], completed ? 100 : 0);
  const rows = await db.walletTransaction.findMany({ take: 2 });
  if (!completed) {
    requireCondition(rows.length === 0, 'Unpaid order changed the wallet ledger');
    requireCondition(await db.walletAuditLog.count() === 0, 'Unpaid order changed wallet audit history');
    return;
  }
  const [order, card] = await singleOrder(db);
  assertOrder(order, card, true);
  assertPurchaseLedger(rows, order, wallets[0]);
  const audits = await db.walletAuditLog.findMany({ take: 2, select: { userId: true, action: true } });
  requireCondition(audits.length === 1 && audits[0].userId === PAYER && audits[0].action === 'COIN_PURCHASE_COMPLETED',
    'Missing or duplicate purchase audit entry');
  return order.id;
}
function newDatabase(url) {
  const { PrismaClient } = require('../node_modules/@prisma/client');
  return new PrismaClient({ datasources: { db: { url } }, log: [] });
}
async function prepare() {
  const db = newDatabase(WRITE_URL);
  let serviceDb;
  try {
    await assertDatabase(db, false);
    const starter = starterCatalog();
    await db.$transaction(async tx => {
      for (const model of [tx.user, tx.wallet, tx.purchaseOrder, tx.shopCardCheckout, tx.walletTransaction, tx.walletAuditLog, tx.sparkCoinPackage]) {
        requireCondition(await model.count() === 0, 'Database must be freshly provisioned, not a copied or reused database');
      }
      await tx.user.create({data: {id: PAYER, username: PAYER, dateOfBirth: new Date('1990-01-01T00:00:00Z')}});
      await tx.wallet.create({data: {userId: PAYER}});
      await tx.sparkCoinPackage.create({data: {id: starter.id, name: starter.name, coins: starter.coins, price: starter.price, bonusCoins: 0, isActive: true}});
    });
    await assertFixture(db, false);
    // Rehearse loading the real compiled service without credentials or making
    // a provider request, including its normal dependency imports.
    serviceDb = require('../dist/prisma').prisma;
    const service = require('../dist/services/shop-card.service');
    const {shopCardEnabled} = require('../dist/config/shop-card.config');
    requireCondition(typeof service.createShopCardCheckout === 'function' &&
      typeof service.checkShopCardCheckout === 'function' && !shopCardEnabled(), 'Compiled checkout service is unavailable or enabled without credentials');
    report('DISPOSABLE_STRIPE_CHECKOUT_FIXTURE_READY: 1 synthetic payer, 0 coins, 0 earnings, $1.00 canonical test package');
  } finally { try { if (serviceDb) await serviceDb.$disconnect(); } finally { await db.$disconnect(); } }
}
async function readPreflight(env) {
  requireCondition(validKey(env[READ_KEY]) && validAccount(env[ACCOUNT]), 'Restricted reconciliation test credential and pinned sandbox account required');
  const { verifyStripeSandboxCredential } = await import('./stripe-sandbox-credential-check.mjs');
  let result;
  try { result = await verifyStripeSandboxCredential({key: env[READ_KEY], expectedAccount: env[ACCOUNT]}); }
  catch { throw new QaError('Reconciliation credential preflight failed; inspect the prior protected read-only workflow and Stripe Workbench'); }
  requireCondition(result.result === 'CREDENTIAL_READ_PROBE_PASSED' && result.probesPassed === 8, 'Incomplete reconciliation credential preflight');
  writeFileSync(fingerprintPath(env), digest(env[READ_KEY]), {flag: 'wx', mode: 0o600});
  report('RECONCILIATION_CREDENTIAL_REVERIFIED: 8 read-only probes');
}

// Ensure both own account identity and test mode before any Checkout mutation.
// No connected-account headers, no live key, no checkout URL in logs.
async function assertCheckoutCredential(env) {
  assertSeparateKey(env[CHECKOUT_KEY], readFileSync(fingerprintPath(env), 'utf8'));
  requireCondition(validAccount(env[ACCOUNT]), 'Pinned sandbox account required');
  const Stripe = require('../node_modules/stripe');
  const stripe = new Stripe(env[CHECKOUT_KEY], {timeout: 10000, maxNetworkRetries: 0});
  const account = await stripe.accounts.retrieve();
  requireCondition(account.object === 'account' && account.id === env[ACCOUNT], 'Checkout credential sandbox account mismatch');
  const balance = await stripe.balance.retrieve();
  requireCondition(balance.object === 'balance' && balance.livemode === false, 'Checkout credential did not verify test mode');
}
// Exact allowlists only: never print a raw provider error, URL, identifier,
// response body, database diagnostic, request header, or unexpected property.
function sanitizedCheckoutFailure(stage, error) {
  const reason = ['SESSION_LIVE','SESSION_ID_MISMATCH','URL_MISSING','URL_NOT_HTTPS',
    'URL_HOST_MISMATCH','URL_AUTHORITY_INVALID','URL_LEGACY_TEST_PATH','URL_PATH_MISMATCH','URL_INVALID',
    'URL_LIVE_MARKER','URL_EMPTY_ROUTE','SESSION_BINDING_MISMATCH','SESSION_NOT_OPEN_UNPAID']
    .includes(error?.checkoutQaReason) ? ' (' + error.checkoutQaReason + ')' : '';
  const status = Number.isInteger(error?.statusCode) && error.statusCode >= 100 && error.statusCode <= 599
    ? ' (HTTP ' + error.statusCode + ')' : '';
  const db = ['P2002','P2003','P2025','P2028','P2034'].includes(error?.code) ? ' (DB ' + error.code + ')' : '';
  const app = ['Could not bind checkout session','Card test checkout unavailable','Order unavailable',
    'Coin package unavailable','Unexpected provider session'].includes(error?.message)
    ? ' (' + error.message + ')' : '';
  return 'Checkout QA failed at ' + stage + status + db + reason + app +
    '; inspect Stripe sandbox Workbench if an API call failed';
}
async function checkout(env) {
  const db = newDatabase(WRITE_URL);
  let serviceDb;
  let stage = 'initial state';
  try {
    await assertDatabase(db, false);
    await assertFixture(db, false);
    requireCondition(await db.purchaseOrder.count() === 0 && await db.shopCardCheckout.count() === 0, 'Checkout already exists; use a fresh disposable run');
    stage = 'checkout key account validation';
    await assertCheckoutCredential(env);
    // These are process-only sandbox flags, never persisted as app configuration.
    Object.assign(process.env, {
      VANTA_SHOP_SANDBOX_ENABLED: 'true',
      VANTA_COIN_PAYMENT_MODE: 'test',
      VANTA_SHOP_CARD_TEST_ENABLED: 'true',
      VANTA_MONETIZATION_PAUSED: 'false',
      VANTA_SHOP_STRIPE_SECRET_KEY: env[CHECKOUT_KEY],
      // The status-reconciliation path is tested, not a provider webhook.
      VANTA_SHOP_STRIPE_WEBHOOK_SECRET: 'whsec_' + randomBytes(32).toString('hex'),
      VANTA_COIN_PAYMENT_TEST_SECRET: randomBytes(32).toString('hex'),
      APP_PUBLIC_URL: 'http://localhost:3000',
      FRONTEND_URL: 'http://localhost:3000',
    });
    serviceDb = require('../dist/prisma').prisma;
    const { createShopCardCheckout, checkShopCardCheckout, isStripeTestCheckoutUrl } = require('../dist/services/shop-card.service');
    stage = 'create Stripe test checkout';
    const created = await createShopCardCheckout(PAYER, {product: 'coins', packageId: PACKAGE});
    requireCondition(created.mode === 'card-test' && created.amount === 1 && created.currency === 'USD' &&
      isStripeTestCheckoutUrl(created.checkoutUrl), 'Unexpected hosted sandbox checkout');
    const [order, card] = await singleOrder(db);
    requireCondition(created.orderId === order.id, 'Returned order mismatch');
    assertOrder(order, card, false);
    // Order creation alone must not mint coins. Check the real status handler once
    // before telling the operator that the provider-hosted test page is ready.
    stage = 'unpaid checkout status';
    const pending = await checkShopCardCheckout(PAYER, order.id);
    requireCondition(pending.status === 'PENDING' && pending.success === false, 'Expected unpaid checkout to remain pending');
    await assertFixture(db, false);
    report('CHECKOUT_READY: Open Stripe Vanta sandbox Workbench Logs, find the latest POST /v1/checkout/sessions made by the dedicated checkout QA key, and open the URL from its response privately. Use the documented Stripe test card only. Do not share the URL.');
    report('Checkout is waiting for operator test payment for up to 15 minutes. No production redirect is configured.');
    stage = 'wait for verified test payment';
    const until = Date.now() + SAFE_TIMEOUT_MS;
    let completed = false;
    while (Date.now() < until) {
      await sleep(10000);
      const result = await checkShopCardCheckout(PAYER, order.id);
      if (result.status === 'COMPLETED' && result.success === true) { completed = true; break; }
      requireCondition(result.status === 'PENDING' && result.success === false, 'Checkout not in expected payable state');
      await assertFixture(db, false);
    }
    requireCondition(completed, 'Operator test payment did not complete in time; do not pay an old checkout after this run stops');
    stage = 'completed purchase and replay verification';
    await assertFixture(db, true);
    const replay = await Promise.all([checkShopCardCheckout(PAYER, order.id), checkShopCardCheckout(PAYER, order.id)]);
    requireCondition(replay.every(x => x.success && x.status === 'COMPLETED'), 'Checkout status replay failed');
    await assertFixture(db, true);
    report('VANTA_SANDBOX_CHECKOUT_COMPLETED: 100 spendable test coins, 0 earnings, exactly 1 purchase ledger entry, 2 completed-order replays');
  } catch (error) {
    if (error instanceof QaError) throw error;
    // Stripe SDK errors can contain credentials, private account IDs, URLs,
    // response bodies and headers. Only a fixed stage and numeric status pass.
    throw new QaError(sanitizedCheckoutFailure(stage, error));
  } finally {
    delete process.env.VANTA_SHOP_STRIPE_SECRET_KEY;
    delete process.env.VANTA_SHOP_STRIPE_WEBHOOK_SECRET;
    try { if (serviceDb) await serviceDb.$disconnect(); } finally { await db.$disconnect(); }
  }
}
// Independently validate only the sanitized versioned evidence summary. The
// USD purchase is distinct from the processor balance in its own currency.
function assertEvidenceSummary(value) {
  const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
  requireCondition(value?.version === 2 && value.provider === 'stripe' && value.mode === 'test' &&
    ['SANDBOX_BALANCE_AVAILABLE', 'SANDBOX_BALANCE_PENDING'].includes(value.status) &&
    value.purchaseCurrency === 'USD' && value.grossCents === 100 &&
    ['USD','AUD'].includes(value.settlementCurrency) &&
    nonnegative(value.settlementGrossMinor) && value.settlementGrossMinor > 0 &&
    nonnegative(value.settlementFeeMinor) && nonnegative(value.settlementNetMinor) &&
    value.settlementGrossMinor - value.settlementFeeMinor === value.settlementNetMinor &&
    value.refundCents === 0 && value.lostDisputeCents === 0 && value.cashEligibleCents === 0,
    'Independent sandbox evidence requires review; not a clean completed checkout');
  if (value.settlementCurrency === 'USD') {
    requireCondition(value.settlementExchangeRate === null && value.settlementGrossMinor === 100,
      'Independent sandbox USD amount mismatch');
    return;
  }
  // The candidate only accepts decimal positive rates; repeat the exact
  // positive half-up conversion for the canonical $1 purchase here.
  const rate = value.settlementExchangeRate;
  const parts = typeof rate === 'number' && Number.isFinite(rate) && rate > 0 &&
    /^(\d+)(?:\.(\d+))?$/.exec(String(rate));
  requireCondition(parts, 'Independent sandbox FX rate mismatch');
  const fraction = parts[2] || '';
  const den = BigInt('1' + '0'.repeat(fraction.length));
  const num = 100n * BigInt(parts[1] + fraction);
  requireCondition((2n * num + den) / (2n * den) === BigInt(value.settlementGrossMinor),
    'Independent sandbox FX amount mismatch');
}
function sanitizedEvidenceFailure(stderr) {
  const reason = typeof stderr === 'string' ? stderr.trim() : '';
  const safe = ['STRIPE_EVIDENCE_BALANCE_MISMATCH','STRIPE_EVIDENCE_UNSUPPORTED_SETTLEMENT_CURRENCY',
    'STRIPE_EVIDENCE_FX_AMOUNT_MISMATCH','STRIPE_EVIDENCE_GET_FAILED','STRIPE_EVIDENCE_ACCEPTANCE_FAILED'];
  return 'Independent read-only Stripe evidence collector did not pass' + (safe.includes(reason) ? ' (' + reason + ')' : '');
}
async function evidence(env) {
  assertVerifiedReadKey(env[READ_KEY], readFileSync(fingerprintPath(env), 'utf8'));
  requireCondition(validAccount(env[ACCOUNT]), 'Pinned sandbox account required');
  const db = newDatabase(READ_URL);
  let orderId;
  try {
    await assertDatabase(db, true);
    // Journal verification now uses a separate unprivileged read-only role.
    orderId = await db.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      return assertFixture(tx, true);
    });
  } finally { await db.$disconnect(); }
  // Existing operator collector is authoritative for charge/balance/refund/dispute
  // evidence. The process never gets the checkout credential or writer URL.
  const result = spawnSync(process.execPath, [resolve(__dirname, '../dist/finance-stripe-sandbox-check.js')], {
    env: {PATH: env.PATH, HOME: env.HOME, NODE_ENV: 'test',
      VANTA_FINANCE_SANDBOX_DATABASE_URL: READ_URL,
      [READ_KEY]: env[READ_KEY], [ACCOUNT]: env[ACCOUNT],
      VANTA_STRIPE_RECONCILIATION_TEST_ORDER_ID: orderId},
    encoding: 'utf8', timeout: 120000, maxBuffer: 65536,
  });
  requireCondition(result.status === 0, sanitizedEvidenceFailure(result.stderr));
  let value;
  try { value = JSON.parse(result.stdout); } catch { throw new QaError('Invalid sanitized evidence summary'); }
  assertEvidenceSummary(value);
  report(JSON.stringify({
    result: 'VANTA_STRIPE_SANDBOX_CHECKOUT_VERIFIED',
    mode: 'test', checkoutVerified: true, walletLedgerVerified: true,
    providerBalanceVerified: true, providerBalanceState: value.status,
    purchaseCurrency: value.purchaseCurrency, grossCents: value.grossCents,
    settlementCurrency: value.settlementCurrency, settlementGrossMinor: value.settlementGrossMinor,
    settlementFeeMinor: value.settlementFeeMinor, settlementNetMinor: value.settlementNetMinor,
    settlementExchangeRate: value.settlementExchangeRate, refundCents: 0,
    lostDisputeCents: 0, spendableTestCoins: 100, cashEligibleCents: 0,
    webhookDeliveryVerified: false, bankSettlementVerified: false,
  }, null, 2));
  unlinkSync(fingerprintPath(env));
}
async function main() {
  const phase = process.argv[2];
  assertRunner(process.env, phase);
  // dotenv loading is inherited from the actual VANTA service. Refuse any
  // real/local .env content in this checkout, not just production NODE_ENV.
  for (const path of [resolve(__dirname, '../.env'), resolve(__dirname, '../../.env'), resolve(process.cwd(), '.env')]) {
    requireCondition(!existsSync(path), 'Unexpected dotenv file in disposable runner');
  }
  if (phase === 'prepare') await prepare();
  else if (phase === 'read-preflight') await readPreflight(process.env);
  else if (phase === 'checkout') await checkout(process.env);
  else await evidence(process.env);
}
if (require.main === module) {
  // Imported application services may emit diagnostic logs. Public CI is not a
  // safe destination for raw provider/ORM errors, so only report() above emits
  // operation status and the fixed aggregate summary.
  for (const method of ['log','info','warn','error','debug','trace','dir','table']) console[method] = () => {};
  const fatal = () => { process.stderr.write('Stripe sandbox checkout QA terminated; no raw details emitted\n'); process.exit(1); };
  process.on('uncaughtException', fatal);
  process.on('unhandledRejection', fatal);
  main().catch(error => {
    process.stderr.write((error instanceof QaError ? error.message : 'Stripe sandbox checkout QA failed; no raw details emitted') + '\n');
    process.exitCode = 1;
  });
}
module.exports = {sanitizedCheckoutFailure, sanitizedEvidenceFailure, assertEvidenceSummary, assertRunner, assertSeparateKey, assertVerifiedReadKey, assertWallet, assertOrder, assertPurchaseLedger, assertFixture,
  WRITE_URL, READ_URL, PAYER, PACKAGE, BRANCH, MODE, CHECKOUT_KEY, READ_KEY, ACCOUNT};
