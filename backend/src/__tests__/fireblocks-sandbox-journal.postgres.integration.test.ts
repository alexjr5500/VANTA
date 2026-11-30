import { createHmac, generateKeyPairSync, randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { Pool } from 'pg';
import { createSandboxCustodyAdapter } from '../services/fireblocks-sandbox-custody.service';
import { createAuthenticatedSandboxRecovery, createPostgresSandboxJournal } from '../services/fireblocks-sandbox-journal.service';

const enabled = process.env.VANTA_CI_CUSTODY_JOURNAL === '1' && process.env.NODE_ENV === 'test';
const suite = enabled ? describe : describe.skip;
suite('disposable sandbox PostgreSQL journal', () => {
  let pool: Pool;
  const secret = randomBytes(32).toString('hex');
  const invoiceId = 'ci-' + randomBytes(8).toString('hex');
  const path = '/sandbox/v1/requests/' + invoiceId;
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const network = jest.fn(async () => { throw new Error('fixture unavailable'); });
  const adapter = createSandboxCustodyAdapter({ environment: 'sandbox', apiKey: 'fixture', pem: keys.privateKey,
    mapping: { assetId: 'asset', blockchainId: 'chain', sourceVaultId: '1', treasuryVaultId: '2' } }, network as any);
  function request(method: 'PUT' | 'GET', amount = '1000') {
    const nonce = randomBytes(16).toString('hex');
    const timestamp = new Date().toISOString();
    const rawBody = method === 'PUT' ? JSON.stringify({ environment: 'sandbox', chainId: 11155111, invoiceId, amountAtomic: amount, maxFeeAtomic: '1000' }) : '';
    return { method, path, timestamp, nonce, rawBody, signature: createHmac('sha256', secret).update(['vanta-fireblocks-sandbox-request-v1', method, path, timestamp, nonce, rawBody].join('\n')).digest('hex') };
  }
  beforeAll(async () => {
    // Fixed ephemeral CI service; never consume a configured application URL.
    const admin = new Pool({ connectionString: 'postgresql://test:test@127.0.0.1:5432/vanta_queue_test' });
    try { await admin.query('CREATE DATABASE vanta_custody_sandbox'); } finally { await admin.end(); }
    pool = new Pool({ connectionString: 'postgresql://test:test@127.0.0.1:5432/vanta_custody_sandbox' });
    await pool.query(readFileSync(resolve(__dirname, '../../scripts/fireblocks-sandbox-journal.sql'), 'utf8'));
  });
  afterAll(async () => { if (pool) await pool.end(); });
  test('one concurrent payload wins; nonce and recovery history persist across pools', async () => {
    const a = createAuthenticatedSandboxRecovery(adapter, createPostgresSandboxJournal(pool), secret);
    const results = await Promise.allSettled([a(request('PUT', '1000')), a(request('PUT', '2000'))]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);
    const record = await createPostgresSandboxJournal(pool).load(invoiceId);
    expect(record).not.toBeNull();
    const r = request('PUT', record!.intent.amountAtomic);
    await a(r);
    await pool.end();
    pool = new Pool({ connectionString: 'postgresql://test:test@127.0.0.1:5432/vanta_custody_sandbox' });
    const b = createAuthenticatedSandboxRecovery(adapter, createPostgresSandboxJournal(pool), secret);
    await expect(b(r)).rejects.toThrow('Replay');
    const response = await b(request('GET'));
    expect(JSON.parse(response.rawBody)).toMatchObject({ status: 'unknown', settlementVerified: false, submissionEnabled: false });
    const rows = await pool.query('SELECT evidence FROM custody_sandbox.observations WHERE invoice_id=$1', [invoiceId]);
    expect(rows.rows.map(x => JSON.parse(x.evidence))).toEqual([{ kind: 'unknown' }]);
    expect(network).toHaveBeenCalledTimes(1);
  });
});
