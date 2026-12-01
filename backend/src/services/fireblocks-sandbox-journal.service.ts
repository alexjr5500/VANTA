import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { Pool, PoolClient } from 'pg';
import { createSandboxCustodyAdapter, SandboxIntent } from './fireblocks-sandbox-custody.service';

type Adapter = ReturnType<typeof createSandboxCustodyAdapter>;
type Plan = ReturnType<Adapter['plan']>;
type Recovery = Awaited<ReturnType<Adapter['reconcile']>>;
type Stored = { intent: SandboxIntent; plan: Plan };
type Observation = { kind: 'observed'; result: Recovery } | { kind: 'unknown' };
export type SandboxJournal = {
  consumeNonce(nonce: string): Promise<void>;
  reserve(invoiceId: string, record: Stored): Promise<void>;
  load(invoiceId: string): Promise<Stored | null>;
  observe(invoiceId: string, observation: Observation): Promise<void>;
};
function guard() {
  if (process.env.NODE_ENV === 'production') throw new Error('Sandbox journal forbidden in production');
}
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const mac = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest('hex');
const invoicePattern = /^[A-Za-z0-9_-]{1,100}$/;

// Dedicated, manually provisioned database only. Never pass the application pool.
export function createPostgresSandboxJournal(pool: Pool): SandboxJournal {
  guard();
  async function db<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    guard();
    const client = await pool.connect();
    try {
      const identity = await client.query('SELECT current_database() AS name');
      if (identity.rows[0]?.name !== 'vanta_custody_sandbox') throw new Error('Wrong custody database');
      return await work(client);
    } finally { client.release(); }
  }
  return {
    async consumeNonce(nonce) {
      if (!/^[a-f0-9]{32}$/i.test(nonce)) throw new Error('Invalid nonce');
      await db(async c => {
        const r = await c.query('INSERT INTO custody_sandbox.nonces(nonce) VALUES ($1) ON CONFLICT DO NOTHING RETURNING nonce', [nonce.toLowerCase()]);
        if (r.rowCount !== 1) throw new Error('Replay rejected');
      });
    },
    async reserve(invoiceId, record) {
      if (!invoicePattern.test(invoiceId) || record.intent.invoiceId !== invoiceId) throw new Error('Invalid invoice binding');
      const payload = JSON.stringify(record);
      const fingerprint = digest(record);
      await db(async c => {
        // The unique invoice and external reference are immutable. Concurrent
        // inserts block on the unique constraint; a second payload cannot win.
        await c.query('INSERT INTO custody_sandbox.requests(invoice_id, external_tx_id, payload, fingerprint) VALUES ($1,$2,$3,$4) ON CONFLICT (invoice_id) DO NOTHING', [invoiceId, record.plan.externalTxId, payload, fingerprint]);
        const r = await c.query('SELECT fingerprint, payload FROM custody_sandbox.requests WHERE invoice_id=$1', [invoiceId]);
        if (r.rows[0]?.fingerprint !== fingerprint || r.rows[0]?.payload !== payload) throw new Error('Immutable request conflict');
      });
    },
    async load(invoiceId) {
      if (!invoicePattern.test(invoiceId)) throw new Error('Invalid invoice');
      return db(async c => {
        const r = await c.query('SELECT payload, fingerprint FROM custody_sandbox.requests WHERE invoice_id=$1', [invoiceId]);
        if (!r.rows.length) return null;
        const stored = JSON.parse(r.rows[0].payload) as Stored;
        if (digest(stored) !== r.rows[0].fingerprint || stored.intent.invoiceId !== invoiceId) throw new Error('Journal integrity mismatch');
        return stored;
      });
    },
    async observe(invoiceId, observation) {
      if (!invoicePattern.test(invoiceId)) throw new Error('Invalid invoice');
      await db(async c => {
        await c.query('INSERT INTO custody_sandbox.observations(invoice_id, evidence) VALUES ($1,$2)', [invoiceId, JSON.stringify(observation)]);
      });
    },
  };
}
type Envelope = { method: 'PUT' | 'GET'; path: string; timestamp: string; nonce: string; signature: string; rawBody: string };
const domain = 'vanta-fireblocks-sandbox-request-v1';
const responseDomain = 'vanta-fireblocks-sandbox-response-v1';
function parseIntent(raw: string, invoiceId: string): SandboxIntent {
  const o = JSON.parse(raw);
  if (!o || typeof o !== 'object' || Array.isArray(o) ||
    Object.keys(o).sort().join(',') !== 'amountAtomic,chainId,environment,invoiceId,maxFeeAtomic' ||
    o.invoiceId !== invoiceId || o.environment !== 'sandbox' || o.chainId !== 11155111 ||
    typeof o.amountAtomic !== 'string' || typeof o.maxFeeAtomic !== 'string') throw new Error('Invalid sandbox intent');
  // Fixed key order for stable persisted payload fingerprints.
  return { environment: 'sandbox', chainId: 11155111, invoiceId, amountAtomic: o.amountAtomic, maxFeeAtomic: o.maxFeeAtomic };
}

// Transport-neutral operator harness. Not the live VANTA signer protocol;
// no route or listener is mounted. PUT stores a plan; GET only reconciles.
export function createAuthenticatedSandboxRecovery(adapter: Adapter, journal: SandboxJournal, secret: string) {
  guard();
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new Error('Dedicated sandbox HMAC secret required');
  return async (e: Envelope) => {
    guard();
    if (!e || (e.method !== 'PUT' && e.method !== 'GET') ||
      typeof e.path !== 'string' || typeof e.rawBody !== 'string' || Buffer.byteLength(e.rawBody) > 4096 ||
      typeof e.timestamp !== 'string' || !/^[a-f0-9]{32}$/.test(e.nonce) || !/^[a-f0-9]{64}$/.test(e.signature)) throw new Error('Invalid envelope');
    const match = /^\/sandbox\/v1\/requests\/([A-Za-z0-9_-]{1,100})$/.exec(e.path);
    if (!match || (e.method === 'GET' && e.rawBody !== '')) throw new Error('Invalid sandbox request path or body');
    const timestamp = Date.parse(e.timestamp);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== e.timestamp || Math.abs(Date.now() - timestamp) > 60000) throw new Error('Stale sandbox request');
    const expected = mac(secret, [domain, e.method, e.path, e.timestamp, e.nonce, e.rawBody].join('\n'));
    if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(e.signature, 'hex'))) throw new Error('Unauthenticated sandbox request');
    // Consume before any provider operation. Nonces persist across restarts.
    await journal.consumeNonce(e.nonce);
    const invoiceId = match[1];
    let result: object;
    if (e.method === 'PUT') {
      const intent = parseIntent(e.rawBody, invoiceId);
      const plan = adapter.plan(intent);
      await journal.reserve(invoiceId, { intent, plan });
      result = { status: 'planned', invoiceId, externalTxId: plan.externalTxId };
    } else {
      const stored = await journal.load(invoiceId);
      if (!stored) result = { status: 'not_found', invoiceId };
      else {
        if (digest(adapter.plan(stored.intent)) !== digest(stored.plan)) throw new Error('Sandbox mapping or payload changed');
        let observation: Observation;
        try {
          const recovered = await adapter.reconcile(stored.intent);
          if (recovered.externalTxId !== stored.plan.externalTxId || recovered.settlementVerified !== false || recovered.submissionEnabled !== false) throw new Error('Invalid recovery result');
          observation = { kind: 'observed', result: recovered };
        } catch {
          observation = { kind: 'unknown' };
        }
        await journal.observe(invoiceId, observation);
        result = { status: observation.kind, invoiceId, externalTxId: stored.plan.externalTxId, observation };
      }
    }
    const rawBody = JSON.stringify({ ...result, environment: 'sandbox', settlementVerified: false, submissionEnabled: false });
    return { rawBody, signature: mac(secret, [responseDomain, e.nonce, rawBody].join('\n')) };
  };
}
