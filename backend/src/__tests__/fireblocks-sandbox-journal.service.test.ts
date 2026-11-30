import { createHmac, generateKeyPairSync, randomBytes } from 'crypto';
import { createSandboxCustodyAdapter } from '../services/fireblocks-sandbox-custody.service';
import { createAuthenticatedSandboxRecovery, createPostgresSandboxJournal, SandboxJournal } from '../services/fireblocks-sandbox-journal.service';

const secret = randomBytes(32).toString('hex');
const keys = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const config = { environment: 'sandbox' as const, apiKey: 'fixture', pem: keys.privateKey, mapping: { assetId: 'asset', blockchainId: 'chain', sourceVaultId: '1', treasuryVaultId: '2' } };
const intent = { environment: 'sandbox', chainId: 11155111, invoiceId: 'invoice-one', amountAtomic: '1000000000000000', maxFeeAtomic: '100000000000000' };
const path = '/sandbox/v1/requests/invoice-one';
function envelope(method: 'PUT' | 'GET', body = method === 'PUT' ? JSON.stringify(intent) : '', timestamp = new Date().toISOString(), requestPath = path) {
  const nonce = randomBytes(16).toString('hex');
  return { method, path: requestPath, timestamp, nonce, rawBody: body, signature: createHmac('sha256', secret).update(['vanta-fireblocks-sandbox-request-v1', method, requestPath, timestamp, nonce, body].join('\n')).digest('hex') };
}
function memoryJournal() {
  const nonces = new Set<string>();
  const rows = new Map<string, any>();
  const observations: any[] = [];
  const journal: SandboxJournal = {
    async consumeNonce(nonce) { if (nonces.has(nonce)) throw new Error('Replay'); nonces.add(nonce); },
    async reserve(id, record) {
      if (rows.has(id) && JSON.stringify(rows.get(id)) !== JSON.stringify(record)) throw new Error('Immutable request conflict');
      rows.set(id, JSON.parse(JSON.stringify(record)));
    },
    async load(id) { return rows.get(id) || null; },
    async observe(id, evidence) { observations.push({ id, evidence }); },
  };
  return { journal, rows, observations, nonces };
}
describe('authenticated sandbox recovery protocol', () => {
  test('persists one plan, rejects replay and payload mutation across handler recreation', async () => {
    const m = memoryJournal();
    const network = jest.fn();
    const adapter = createSandboxCustodyAdapter(config, network as any);
    const first = createAuthenticatedSandboxRecovery(adapter, m.journal, secret);
    const request = envelope('PUT');
    const response = await first(request);
    expect(JSON.parse(response.rawBody)).toMatchObject({ status: 'planned', submissionEnabled: false, settlementVerified: false });
    expect(response.signature).toBe(createHmac('sha256', secret).update(['vanta-fireblocks-sandbox-response-v1', request.nonce, response.rawBody].join('\n')).digest('hex'));
    const restarted = createAuthenticatedSandboxRecovery(adapter, m.journal, secret);
    await expect(restarted(request)).rejects.toThrow('Replay');
    await expect(restarted(envelope('PUT'))).resolves.toBeDefined();
    await expect(restarted(envelope('PUT', JSON.stringify({ ...intent, amountAtomic: '1' })))).rejects.toThrow('Immutable');
    expect(m.rows.size).toBe(1);
    expect(network).not.toHaveBeenCalled();
  });
  test('rejects forged, stale and misbound requests before provider calls', async () => {
    const m = memoryJournal();
    const network = jest.fn();
    const handler = createAuthenticatedSandboxRecovery(createSandboxCustodyAdapter(config, network as any), m.journal, secret);
    await expect(handler({ ...envelope('PUT'), signature: '0'.repeat(64) })).rejects.toThrow('Unauthenticated');
    await expect(handler(envelope('GET', '', new Date(Date.now() - 120000).toISOString()))).rejects.toThrow('Stale');
    await expect(handler(envelope('PUT', JSON.stringify({ ...intent, invoiceId: 'different' })))).rejects.toThrow('Invalid sandbox intent');
    await expect(handler(envelope('GET', '', new Date().toISOString(), '/v1/settlements/invoice-one'))).rejects.toThrow('path');
    expect(m.rows.size).toBe(0);
    expect(network).not.toHaveBeenCalled();
  });
  test('unknown provider result is recorded but never submitted or verified', async () => {
    const m = memoryJournal();
    const network = jest.fn(async () => { throw new Error('timeout'); });
    const adapter = createSandboxCustodyAdapter(config, network as any);
    const handler = createAuthenticatedSandboxRecovery(adapter, m.journal, secret);
    const missing = await handler(envelope('GET'));
    expect(JSON.parse(missing.rawBody)).toMatchObject({ status: 'not_found' });
    expect(network).not.toHaveBeenCalled();
    await handler(envelope('PUT'));
    const recovery = await handler(envelope('GET'));
    expect(JSON.parse(recovery.rawBody)).toMatchObject({ status: 'unknown', submissionEnabled: false, settlementVerified: false });
    expect(m.observations).toEqual([{ id: 'invoice-one', evidence: { kind: 'unknown' } }]);
    expect(network).toHaveBeenCalledTimes(1);
    expect(network.mock.calls).toHaveLength(1);
  });
  test('rejects changed vault mapping before querying provider', async () => {
    const m = memoryJournal();
    const network = jest.fn();
    await createAuthenticatedSandboxRecovery(createSandboxCustodyAdapter(config, network as any), m.journal, secret)(envelope('PUT'));
    const changed = createSandboxCustodyAdapter({ ...config, mapping: { ...config.mapping, treasuryVaultId: '3' } }, network as any);
    await expect(createAuthenticatedSandboxRecovery(changed, m.journal, secret)(envelope('GET'))).rejects.toThrow('mapping');
    expect(network).not.toHaveBeenCalled();
  });
  test('Postgres journal rejects a non-sandbox database before writing', async () => {
    const query = jest.fn(async () => ({ rows: [{ name: 'vanta_production' }] }));
    const release = jest.fn();
    const journal = createPostgresSandboxJournal({ connect: async () => ({ query, release }) } as any);
    await expect(journal.consumeNonce(randomBytes(16).toString('hex'))).rejects.toThrow('Wrong custody database');
    expect(query).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
