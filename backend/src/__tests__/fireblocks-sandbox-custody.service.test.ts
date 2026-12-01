import { createHash, generateKeyPairSync, verify } from 'crypto';
import { createSandboxCustodyAdapter, SandboxIntent } from '../services/fireblocks-sandbox-custody.service';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const config = { environment: 'sandbox' as const, apiKey: 'fixture-api-key', pem: keys.privateKey, mapping: {
  assetId: 'fixture-asset', blockchainId: 'fixture-chain', sourceVaultId: '1', treasuryVaultId: '2',
} };
const intent: SandboxIntent = { environment: 'sandbox', chainId: 11155111, invoiceId: 'fixture-invoice', amountAtomic: '1000000000000000', maxFeeAtomic: '100000000000000' };
function fixture(overrides: { chain?: number; fee?: string; destination?: string; status?: number } = {}) {
  const request = jest.fn(async (url: string, init: RequestInit) => {
    expect(url.startsWith('https://sandbox-api.fireblocks.io/')).toBe(true);
    expect(init.redirect).toBe('error');
    const path = new URL(url).pathname;
    const headers = init.headers as Record<string, string>;
    const [h, p, s] = headers.Authorization.slice(7).split('.');
    expect(verify('RSA-SHA256', Buffer.from(h + '.' + p), keys.publicKey, Buffer.from(s, 'base64url'))).toBe(true);
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
    expect(claims).toMatchObject({ uri: path, sub: config.apiKey, bodyHash: createHash('sha256').update(String(init.body || '')).digest('hex') });
    expect(claims.exp - claims.iat).toBe(25);
    let value: object;
    if (path.startsWith('/v1/assets/')) value = { id: 'fixture-asset', blockchainId: 'fixture-chain', assetClass: 'NATIVE', metadata: { deprecated: false }, onchain: { decimals: 18 } };
    else if (path.startsWith('/v1/blockchains/')) value = { id: 'fixture-chain', chainId: overrides.chain ?? 11155111 };
    else if (path.startsWith('/v1/vault/accounts/')) value = { id: 'fixture-asset' };
    else if (path === '/v1/transactions/estimate_fee') {
      expect(init.method).toBe('POST');
      expect(JSON.parse(String(init.body))).toMatchObject({ operation: 'TRANSFER', amount: '0.001', source: { type: 'VAULT_ACCOUNT', id: '1' }, destination: { type: 'VAULT_ACCOUNT', id: '2' }, treatAsGrossAmount: false });
      value = { medium: { networkFee: overrides.fee ?? '0.00001' } };
    } else if (path.startsWith('/v1/transactions/external_tx_id/')) {
      expect(init.method).toBe('GET');
      if (overrides.status) return new Response('{}', { status: overrides.status });
      value = { externalTxId: path.split('/').pop(), assetId: 'fixture-asset', operation: 'TRANSFER',
        source: { type: 'VAULT_ACCOUNT', id: '1' }, destination: { type: 'VAULT_ACCOUNT', id: overrides.destination ?? '2' },
        amountInfo: { amount: '0.001' }, feeInfo: { networkFee: overrides.fee ?? '0.00001' },
        status: 'COMPLETED', txHash: '0x' + 'a'.repeat(64) };
    } else throw new Error('Unexpected network operation');
    return new Response(JSON.stringify(value));
  });
  return { request, adapter: createSandboxCustodyAdapter(config, request as unknown as typeof fetch) };
}
describe('isolated Fireblocks sandbox custody adapter', () => {
  test('rejects production and mainnet before any request', () => {
    const old = process.env.NODE_ENV;
    const request = jest.fn();
    try {
      process.env.NODE_ENV = 'production';
      expect(() => createSandboxCustodyAdapter(config, request as any)).toThrow('production');
    } finally { if (old === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = old; }
    expect(() => createSandboxCustodyAdapter({ ...config, environment: 'mainnet' } as any, request as any)).toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  test('plans only bounded testnet transfers with fixed vaults and stable invoice ID', () => {
    const { adapter, request } = fixture();
    const first = adapter.plan(intent);
    expect(first.externalTxId).toBe(adapter.plan({ ...intent, amountAtomic: '1' }).externalTxId);
    expect(first.externalTxId).not.toBe(adapter.plan({ ...intent, invoiceId: 'different' }).externalTxId);
    expect(() => adapter.plan({ ...intent, chainId: 1 } as any)).toThrow('Sepolia');
    for (const amountAtomic of ['0', '-1', '1.2', '10000000000000001']) expect(() => adapter.plan({ ...intent, amountAtomic })).toThrow();
    expect(() => adapter.plan({ ...intent, maxFeeAtomic: '1000000000000001' })).toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  test('signs metadata lookups and estimate only; never creates a transfer', async () => {
    const { adapter, request } = fixture();
    await expect(adapter.estimate(intent)).resolves.toMatchObject({ estimatedFeeAtomic: '10000000000000', submissionEnabled: false });
    expect(request).toHaveBeenCalledTimes(5);
    expect(request.mock.calls.filter(([url, init]) => init.method === 'POST').map(([url]) => new URL(url).pathname)).toEqual(['/v1/transactions/estimate_fee']);
  });
  test('rejects a mainnet mapping before fee estimate', async () => {
    const { adapter, request } = fixture({ chain: 1 });
    await expect(adapter.estimate(intent)).rejects.toThrow('chain identity');
    expect(request).toHaveBeenCalledTimes(2);
  });
  test('rejects excess fee estimates and mismatched destination records', async () => {
    await expect(fixture({ fee: '0.001' }).adapter.estimate(intent)).rejects.toThrow('outside cap');
    await expect(fixture({ destination: '3' }).adapter.reconcile(intent)).rejects.toThrow('binding');
  });
  test('provider completion is not independent settlement proof', async () => {
    await expect(fixture().adapter.reconcile(intent)).resolves.toMatchObject({ providerStatus: 'COMPLETED', feeWithinCap: true, settlementVerified: false, requiresIndependentChainVerification: true, submissionEnabled: false });
    await expect(fixture({ fee: '0.001' }).adapter.reconcile(intent)).resolves.toMatchObject({ feeWithinCap: false, settlementVerified: false });
  });
  test('missing transaction never triggers resubmission', async () => {
    const { adapter, request } = fixture({ status: 404 });
    await expect(adapter.reconcile(intent)).rejects.toThrow('HTTP 404');
    expect(request.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
  });
});
