import { createHash, createPrivateKey, randomUUID, sign } from 'crypto';

// Isolated operator/test adapter. Never import from a checkout, worker or production route.
// Until the workspace policy and all-in fee enforcement are independently verified,
// the only POST allowed is an estimate. There is deliberately no transaction creation.
const ORIGIN = 'https://sandbox-api.fireblocks.io';
const CHAIN_ID = 11155111; // Ethereum Sepolia; no production chain is accepted.
const MAX_TEST_AMOUNT = BigInt('10000000000000000'); // 0.01 test ETH
const MAX_TEST_FEE = BigInt('1000000000000000'); // 0.001 test ETH
const id = (value: unknown) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new Error('Invalid sandbox identifier');
  return value;
};
const vault = (value: unknown) => {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(value)) throw new Error('Invalid sandbox vault');
  return value;
};
function atomic(value: unknown, cap: bigint) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,30}$/.test(value) || BigInt(value) > cap) throw new Error('Sandbox amount or fee outside cap');
  return BigInt(value);
}
function decimal(wei: bigint) {
  const digits = wei.toString().padStart(19, '0');
  const fraction = digits.slice(-18).replace(/0+$/, '');
  return digits.slice(0, -18) + (fraction ? '.' + fraction : '');
}
function toWei(value: unknown): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,18})?$/.test(value)) throw new Error('Invalid provider decimal');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * BigInt('10') ** BigInt('18') + BigInt(fraction.padEnd(18, '0'));
}
function object(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid sandbox response');
  return value as Record<string, any>;
}
export type SandboxMapping = Readonly<{
  assetId: string; blockchainId: string; sourceVaultId: string; treasuryVaultId: string;
}>;
export type SandboxIntent = Readonly<{
  environment: 'sandbox'; chainId: 11155111; invoiceId: string;
  amountAtomic: string; maxFeeAtomic: string;
}>;
export function createSandboxCustodyAdapter(config: {
  environment: 'sandbox'; apiKey: string; pem: string; mapping: SandboxMapping;
}, request: typeof fetch = fetch) {
  function guard() {
    if (process.env.NODE_ENV === 'production' || config.environment !== 'sandbox') throw new Error('Sandbox custody forbidden in production');
  }
  guard();
  if (typeof config.apiKey !== 'string' || !config.apiKey.trim()) throw new Error('Sandbox API user required');
  const apiKey = config.apiKey;
  const key = createPrivateKey(config.pem);
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength || 0) < 2048) throw new Error('RSA API authentication key required');
  const mapping = Object.freeze({
    assetId: id(config.mapping.assetId), blockchainId: id(config.mapping.blockchainId),
    sourceVaultId: vault(config.mapping.sourceVaultId), treasuryVaultId: vault(config.mapping.treasuryVaultId),
  });
  if (mapping.sourceVaultId === mapping.treasuryVaultId) throw new Error('Distinct sandbox vaults required');

  async function call(method: 'GET' | 'POST', path: string, data?: object) {
    guard();
    if (method === 'POST' ? path !== '/v1/transactions/estimate_fee' :
      !/^\/v1\/(assets\/[A-Za-z0-9_-]+|blockchains\/[A-Za-z0-9_-]+|vault\/accounts\/[0-9]+\/[A-Za-z0-9_-]+|transactions\/external_tx_id\/[A-Za-z0-9_-]+)$/.test(path)) {
      throw new Error('Sandbox endpoint forbidden');
    }
    const body = data ? JSON.stringify(data) : '';
    const iat = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({ uri: path, nonce: randomUUID(), iat, exp: iat + 25, sub: apiKey,
      bodyHash: createHash('sha256').update(body).digest('hex') })).toString('base64url');
    const unsigned = header + '.' + claims;
    const jwt = unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), key).toString('base64url');
    const response = await request(ORIGIN + path, { method, redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'X-API-Key': apiKey, Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json', Accept: 'application/json' },
      ...(data ? { body } : {}) });
    // Unknown provider outcome never authorizes a new transfer.
    if (!response.ok) throw new Error('Sandbox provider unavailable (HTTP ' + response.status + ')');
    return object(await response.json());
  }
  function plan(intent: SandboxIntent) {
    guard();
    if (intent.environment !== 'sandbox' || intent.chainId !== CHAIN_ID) throw new Error('Only Sepolia sandbox intents accepted');
    const invoiceId = id(intent.invoiceId);
    const amount = atomic(intent.amountAtomic, MAX_TEST_AMOUNT);
    const fee = atomic(intent.maxFeeAtomic, MAX_TEST_FEE);
    // Bind the reference to the invoice, not the amount or attempt. Changes must
    // never create a second provider reference for the same invoice.
    const externalTxId = 'vanta-sbx-' + createHash('sha256').update(invoiceId).digest('hex').slice(0, 40);
    return { externalTxId, blockchainId: mapping.blockchainId, amountAtomic: amount.toString(), maxFeeAtomic: fee.toString(),
      transaction: { operation: 'TRANSFER', assetId: mapping.assetId,
        source: { type: 'VAULT_ACCOUNT', id: mapping.sourceVaultId },
        destination: { type: 'VAULT_ACCOUNT', id: mapping.treasuryVaultId },
        amount: decimal(amount), externalTxId, treatAsGrossAmount: false } };
  }
  async function verifyMapping() {
    const asset = await call('GET', '/v1/assets/' + mapping.assetId);
    if ((asset.id !== mapping.assetId && asset.legacyId !== mapping.assetId) ||
      asset.blockchainId !== mapping.blockchainId || asset.assetClass !== 'NATIVE' ||
      asset.metadata?.deprecated !== false || asset.onchain?.decimals !== 18) throw new Error('Sandbox asset metadata mismatch');
    const chain = await call('GET', '/v1/blockchains/' + mapping.blockchainId);
    if (chain.id !== mapping.blockchainId || String(chain.chainId ?? chain.onchain?.chainId) !== String(CHAIN_ID)) throw new Error('Sandbox chain identity mismatch');
    for (const account of [mapping.sourceVaultId, mapping.treasuryVaultId]) {
      const assetAccount = await call('GET', '/v1/vault/accounts/' + account + '/' + mapping.assetId);
      if (assetAccount.id !== mapping.assetId) throw new Error('Sandbox vault asset mismatch');
    }
  }
  return {
    plan,
    async estimate(intent: SandboxIntent) {
      const p = plan(intent);
      await verifyMapping();
      const estimate = await call('POST', '/v1/transactions/estimate_fee', p.transaction);
      // A fee estimate is not a signing-time maximum. Only accept an exact
      // decimal-string networkFee; otherwise require operator review.
      const fee = toWei(estimate.medium?.networkFee);
      if (fee <= BigInt('0') || fee > BigInt(p.maxFeeAtomic)) throw new Error('Sandbox fee estimate outside cap');
      return { ...p, estimatedFeeAtomic: fee.toString(), submissionEnabled: false as const };
    },
    async reconcile(intent: SandboxIntent) {
      const p = plan(intent);
      await verifyMapping();
      const tx = await call('GET', '/v1/transactions/external_tx_id/' + p.externalTxId);
      if (tx.externalTxId !== p.externalTxId || tx.assetId !== mapping.assetId ||
        tx.source?.type !== 'VAULT_ACCOUNT' || tx.source?.id !== mapping.sourceVaultId ||
        tx.destination?.type !== 'VAULT_ACCOUNT' || tx.destination?.id !== mapping.treasuryVaultId ||
        tx.operation !== 'TRANSFER' || toWei(tx.amountInfo?.amount) !== BigInt(p.amountAtomic)) throw new Error('Sandbox transaction binding mismatch');
      const hash = typeof tx.txHash === 'string' && /^0x[0-9a-f]{64}$/i.test(tx.txHash) ? tx.txHash : null;
      const fee = tx.feeInfo?.networkFee === undefined ? null : toWei(tx.feeInfo.networkFee);
      const feeWithinCap = fee !== null && fee > BigInt('0') && fee <= BigInt(p.maxFeeAtomic);
      return { externalTxId: p.externalTxId, providerStatus: id(tx.status), transactionHash: hash,
        feeWithinCap, requiresIndependentChainVerification: true as const, settlementVerified: false as const,
        submissionEnabled: false as const };
    },
  };
}
