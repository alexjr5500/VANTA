import { Prisma } from '@prisma/client';
import { fundingSchemaName } from './funding-ledger-schema.candidate';

type Tx = Prisma.TransactionClient;
export type FundingTable = 'scope_lock' | 'root' | 'lot' | 'event' | 'movement' | 'root_parent' |
  'earning' | 'earning_root' | 'withdrawal_reservation' | 'withdrawal_allocation' | 'purchase_settlement' | 'purchase_settlement_claim' | 'settlement_adjustment' | 'withdrawal_payout' | 'stripe_sandbox_binding' | 'stripe_sandbox_observation' | 'play_coin_binding' | 'play_report_generation' | 'play_observation';

/** Candidate lock protocol, not connected to a production handler.
 * All mutations must share a transaction with their wallet ledger. Lock order:
 * existing wallet rows (when used), one event key, owner keys sorted, then
 * source/earning roots + immutable ancestry in DB byte order. A dispute locks
 * its event and target root only. Never acquire an owner after a root.
 * READ COMMITTED is mandatory: re-read dispute flags after taking row locks.
 */
export class FundingLedgerLocking {
  constructor(private readonly schema: string) { fundingSchemaName(schema); }
  table(name: FundingTable) {
    return Prisma.raw(fundingSchemaName(this.schema) + '."' + name + '"');
  }
  /** Force the candidate's deferred checks while the transaction callback
   * is still active. Prisma 5.22 returned success on a rejected COMMIT in
   * disposable CI. Retain the database constraint triggers as a last fence.
   * Each adapter completes one operation before returning to its caller.
   */
  async assertComplete(tx: Tx) {
    await tx.$executeRaw`SET CONSTRAINTS ${Prisma.raw(fundingSchemaName(this.schema) + '."funding_check_complete"')} IMMEDIATE`;
  }
  async lockKeys(tx: Tx, kind: 'EVENT' | 'OWNER', ids: readonly string[]) {
    const isolation = await tx.$queryRaw<{ transaction_isolation: string }[]>`SHOW transaction_isolation`;
    if (isolation[0]?.transaction_isolation !== 'read committed') throw new Error('Funding transactions require READ COMMITTED');
    // Same UTF-16 comparison on every server instance, independent of DB
    // collation. Sequential lock acquisition covers new and existing keys.
    const keys = [...new Set(ids)].sort();
    for (const id of keys) {
      if (typeof id !== 'string' || !id.trim() || id.length > 160) throw new Error('Invalid funding lock key');
      await tx.$executeRaw`INSERT INTO ${this.table('scope_lock')}(kind,id) VALUES (${kind},${id}) ON CONFLICT DO NOTHING`;
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM ${this.table('scope_lock')} WHERE kind=${kind} AND id=${id} FOR UPDATE`;
      if (rows.length !== 1) throw new Error('Funding lock missing');
    }
  }
  private ancestry(ids?: readonly string[]) {
    const anchor = ids === undefined ? Prisma.empty :
      ids.length ? Prisma.sql`WHERE id IN (${Prisma.join([...new Set(ids)])})` : Prisma.sql`WHERE false`;
    return Prisma.sql`WITH RECURSIVE ancestry(child,ancestor) AS (
      SELECT id,id FROM ${this.table('root')} ${anchor}
      UNION SELECT a.child,p.parent FROM ancestry a JOIN ${this.table('root_parent')} p ON p.child=a.ancestor
    )`;
  }
  effectiveRoots(ids?: readonly string[]) {
    return Prisma.sql`${this.ancestry(ids)}, effective AS (
      SELECT a.child AS id,r.kind,bool_or(parent.disputed) AS disputed
      FROM ancestry a JOIN ${this.table('root')} r ON r.id=a.child
      JOIN ${this.table('root')} parent ON parent.id=a.ancestor GROUP BY a.child,r.kind
    )`;
  }
  async lockRoots(tx: Tx, ids: readonly string[]) {
    if (!ids.length) return;
    const unique = [...new Set(ids)];
    // The same root order for every caller prevents opposite-direction
    // ancestry deadlocks. Ancestor links cannot change after lot creation.
    const rows = await tx.$queryRaw<{ id: string }[]>`${this.ancestry(unique)}
      SELECT r.id FROM ${this.table('root')} r WHERE r.id IN (SELECT ancestor FROM ancestry)
      ORDER BY r.id COLLATE "C" FOR UPDATE OF r`;
    const found = new Set(rows.map(r=>r.id));
    if (unique.some(id=>!found.has(id))) throw new Error('Unknown funding root');
  }
  async ownerLotRoots(tx: Tx, ownerId: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT DISTINCT root_id AS id FROM ${this.table('lot')} WHERE owner_id=${ownerId} AND coins>0`;
    return rows.map(r=>r.id);
  }
  async ownerEarningRoots(tx: Tx, ownerId: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT DISTINCT er.root_id AS id FROM ${this.table('earning_root')} er
      JOIN ${this.table('earning')} e ON e.event_id=er.event_id WHERE e.owner_id=${ownerId}`;
    return rows.map(r=>r.id);
  }
}

