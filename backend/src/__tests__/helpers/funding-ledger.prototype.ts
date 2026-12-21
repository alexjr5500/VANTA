/**
 * Test-only persisted funding ledger prototype. Never imported by application
 * code. All DDL and writes require the disposable loopback GitHub Actions
 * finance DB and a generated, dedicated schema. No public-schema mutations.
 *
 * A deliberately conservative single transaction mutex allows us to prove
 * replay, atomicity and dispute/consumption ordering before designing
 * scalable root/lot locks. It is NOT a proposed production locking strategy.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { FundingKind, FundingSpend, planFundedGift } from '../../services/funding-allocation.model';
import { FundingRoot, RootedFundingLot, TransferFundingAllocation, planRootedTransfer } from '../../services/funding-provenance.model';
import type { GiftFundingInput } from '../../services/funding-gift-transaction.port';
import type { TransferFundingInput, WithdrawalFundingInput } from '../../services/funding-wallet-transaction.port';

type Tx = Prisma.TransactionClient;
type RootRow = { id: string; kind: FundingKind; disputed: boolean };
type LotRow = { id: string; rootId: string; ownerId: string; coins: bigint; backingCents: bigint };
type Outcome = { receivedCoins: number; earningsCents: number; retiredBackingCents: number };

function assertDisposable(url: string) {
  const parsed = new URL(url);
  if (parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/vanta_live_ci' ||
      process.env.DATABASE_URL !== url || process.env.NODE_ENV !== 'test' ||
      process.env.GITHUB_ACTIONS !== 'true' || process.env.VANTA_CI_FINANCE_DATABASE_URL !== url) {
    throw new Error('Disposable finance CI database required');
  }
}
function safe(n: bigint) {
  const value = Number(n);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid persisted whole amount');
  return value;
}
function validId(id: string) {
  if (typeof id !== 'string' || !id.trim() || id.length > 160) throw new Error('Invalid synthetic identifier');
}

export class FundingLedgerPrototype {
  readonly schema = 'funding_ci_' + randomUUID().replace(/-/g, '');
  private readonly db: PrismaClient;
  constructor(url: string) {
    assertDisposable(url);
    this.db = new PrismaClient({ datasources: { db: { url } } });
  }
  private table(name: 'mutex' | 'root' | 'lot' | 'event' | 'movement' | 'root_parent' | 'earning' | 'earning_root' | 'withdrawal_reservation' | 'withdrawal_allocation') {
    // Only the runtime-generated UUID schema and a fixed table-name union
    // become SQL identifiers. All other values use parameterized SQL.
    return Prisma.raw('"' + this.schema + '"."' + name + '"');
  }
  async open() {
    // Identifiers here are generated entirely by this class; never use an
    // environment-provided or client-provided schema name.
    const q = (name: string) => '"' + this.schema + '"."' + name + '"';
    await this.db.$transaction(async tx => {
      await tx.$executeRawUnsafe('CREATE SCHEMA "' + this.schema + '"');
      const statements = [
        'CREATE TABLE ' + q('mutex') + ' (id integer PRIMARY KEY CHECK (id = 1))',
        'INSERT INTO ' + q('mutex') + ' VALUES (1)',
        'CREATE TABLE ' + q('root') + " (id text PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('SETTLED_PURCHASE','PROMOTIONAL','RECYCLED_GIFT','LEGACY_UNKNOWN')), disputed boolean NOT NULL DEFAULT false, settlement_ref text UNIQUE, issued_coins bigint NOT NULL CHECK (issued_coins > 0), initial_backing bigint NOT NULL CHECK (initial_backing >= 0), CHECK ((kind = 'SETTLED_PURCHASE' AND settlement_ref IS NOT NULL AND initial_backing > 0) OR (kind <> 'SETTLED_PURCHASE' AND settlement_ref IS NULL AND initial_backing = 0)))",
        'CREATE TABLE ' + q('lot') + ' (id text PRIMARY KEY, root_id text NOT NULL REFERENCES ' + q('root') + '(id), owner_id text NOT NULL, coins bigint NOT NULL CHECK (coins >= 0), backing_cents bigint NOT NULL CHECK (backing_cents >= 0), CHECK (coins > 0 OR backing_cents = 0))',
        'CREATE TABLE ' + q('event') + ' (id text PRIMARY KEY, fingerprint text NOT NULL, result text)',
        'CREATE TABLE ' + q('movement') + ' (event_id text NOT NULL REFERENCES ' + q('event') + '(id), source_lot text NOT NULL REFERENCES ' + q('lot') + '(id), root_id text NOT NULL REFERENCES ' + q('root') + '(id), recipient_lot text REFERENCES ' + q('lot') + '(id), spent_coins bigint NOT NULL CHECK (spent_coins > 0), consumed_backing bigint NOT NULL CHECK (consumed_backing >= 0), retired_backing bigint NOT NULL CHECK (retired_backing >= 0 AND retired_backing <= consumed_backing), PRIMARY KEY(event_id,source_lot))',
        'CREATE TABLE ' + q('root_parent') + ' (child text NOT NULL REFERENCES ' + q('root') + '(id), parent text NOT NULL REFERENCES ' + q('root') + '(id), CHECK (child <> parent), PRIMARY KEY(child,parent))',
        'CREATE TABLE ' + q('earning') + ' (event_id text PRIMARY KEY REFERENCES ' + q('event') + '(id), owner_id text NOT NULL, cents bigint NOT NULL CHECK (cents > 0))',
        'CREATE TABLE ' + q('earning_root') + ' (event_id text NOT NULL REFERENCES ' + q('earning') + '(event_id), root_id text NOT NULL REFERENCES ' + q('root') + '(id), PRIMARY KEY(event_id,root_id))',
        'CREATE TABLE ' + q('withdrawal_reservation') + " (id text PRIMARY KEY, owner_id text NOT NULL, gross_cents bigint NOT NULL CHECK (gross_cents>0), status text NOT NULL CHECK(status IN ('RESERVED','PAYOUT_RESERVED','RELEASED')))",
        'CREATE TABLE ' + q('withdrawal_allocation') + ' (withdrawal_id text NOT NULL REFERENCES ' + q('withdrawal_reservation') + '(id), earning_id text NOT NULL REFERENCES ' + q('earning') + '(event_id), cents bigint NOT NULL CHECK(cents>0), PRIMARY KEY(withdrawal_id,earning_id))',
      ];
      for (const statement of statements) await tx.$executeRawUnsafe(statement);
    });
  }
  async close() {
    try {
      await this.db.$executeRawUnsafe('DROP SCHEMA IF EXISTS "' + this.schema + '" CASCADE');
    } finally { await this.db.$disconnect(); }
  }
  private async lock(tx: Tx) {
    const rows = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM ${this.table('mutex')} WHERE id = 1 FOR UPDATE`;
    if (rows.length !== 1) throw new Error('Missing funding mutex');
  }
  private async locked<T>(fn: (tx: Tx) => Promise<T>) {
    return this.db.$transaction(async tx => {
      await this.lock(tx);
      return fn(tx);
    }, { timeout: 20000, maxWait: 10000 });
  }
  private effectiveRoots() {
    // UNION (rather than UNION ALL) bounds ancestor enumeration even in
    // malformed graphs. Child roots are always freshly minted by this prototype.
    return Prisma.sql`WITH RECURSIVE ancestry(child, ancestor) AS (
      SELECT id, id FROM ${this.table('root')}
      UNION
      SELECT a.child, p.parent FROM ancestry a JOIN ${this.table('root_parent')} p ON p.child = a.ancestor
    ), effective AS (
      SELECT r.id, r.kind, EXISTS (
        SELECT 1 FROM ancestry a JOIN ${this.table('root')} parent ON parent.id = a.ancestor
        WHERE a.child = r.id AND parent.disputed
      ) AS disputed FROM ${this.table('root')} r
    )`;
  }
  private async roots(tx: Tx): Promise<FundingRoot[]> {
    return tx.$queryRaw<RootRow[]>`${this.effectiveRoots()} SELECT id, kind, disputed FROM effective ORDER BY id`;
  }
  private async lots(tx: Tx, owner: string): Promise<RootedFundingLot[]> {
    const rows = await tx.$queryRaw<LotRow[]>`SELECT id,root_id AS "rootId",owner_id AS "ownerId",coins,backing_cents AS "backingCents"
      FROM ${this.table('lot')} WHERE owner_id=${owner} AND coins>0 ORDER BY id`;
    return rows.map(lot => ({ ...lot, coins: safe(lot.coins), backingCents: safe(lot.backingCents) }));
  }
  private async insertLot(tx: Tx, lot: RootedFundingLot) {
    await tx.$executeRaw`INSERT INTO ${this.table('lot')}(id,root_id,owner_id,coins,backing_cents)
      VALUES (${lot.id},${lot.rootId},${lot.ownerId},${BigInt(lot.coins)},${BigInt(lot.backingCents)})`;
  }
  private async debit(tx: Tx, lot: RootedFundingLot, residual: { coins: number; backingCents: number } | undefined) {
    const updated = await tx.$executeRaw`UPDATE ${this.table('lot')} SET coins=${BigInt(residual?.coins ?? 0)},
      backing_cents=${BigInt(residual?.backingCents ?? 0)}
      WHERE id=${lot.id} AND coins=${BigInt(lot.coins)} AND backing_cents=${BigInt(lot.backingCents)}`;
    if (updated !== 1) throw new Error('Funding lot changed concurrently');
  }
  async seed(root: FundingRoot, lot: RootedFundingLot, settlementRef: string | null = null) {
    validId(root.id); validId(lot.id); validId(lot.ownerId);
    if (root.id !== lot.rootId || root.disputed) throw new Error('Invalid synthetic funding seed');
    return this.locked(async tx => {
      await tx.$executeRaw`INSERT INTO ${this.table('root')}(id,kind,settlement_ref,issued_coins,initial_backing)
        VALUES (${root.id},${root.kind},${settlementRef},${BigInt(lot.coins)},${BigInt(lot.backingCents)})`;
      await this.insertLot(tx, lot);
    });
  }
  private async eventInTransaction<T>(tx: Tx, id: string, intent: unknown, fn: (tx: Tx) => Promise<T>): Promise<T> {
    validId(id);
    const fingerprint = JSON.stringify(intent);
    const existing = await tx.$queryRaw<{ fingerprint: string; result: string | null }[]>
      `SELECT fingerprint,result FROM ${this.table('event')} WHERE id=${id}`;
    if (existing.length) {
      if (existing[0].fingerprint !== fingerprint || existing[0].result === null) throw new Error('Event key conflicts with prior intent');
      return JSON.parse(existing[0].result) as T;
    }
    await tx.$executeRaw`INSERT INTO ${this.table('event')}(id,fingerprint) VALUES (${id},${fingerprint})`;
    const result = await fn(tx);
    await tx.$executeRaw`UPDATE ${this.table('event')} SET result=${JSON.stringify(result)} WHERE id=${id}`;
    return result;
  }
  private async event<T>(id: string, intent: unknown, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.locked(tx => this.eventInTransaction(tx, id, intent, fn));
  }
  async transfer(eventId: string, sender: string, receiver: string, coins: number, allocations: readonly TransferFundingAllocation[]): Promise<Outcome> {
    // Explicit allocations are trusted synthetic inputs, not a production API.
    return this.event(eventId, ['transfer', sender, receiver, coins, allocations], async tx => {
      const { receivedCoins, earningsCents, retiredBackingCents } = await this.recordTransfer(tx,eventId,sender,receiver,coins,allocations);
      return { receivedCoins, earningsCents, retiredBackingCents };
    });
  }
  private async recordTransfer(tx: Tx, eventId: string, sender: string, receiver: string, coins: number, allocations: readonly TransferFundingAllocation[]) {
      const roots = await this.roots(tx);
      const lots = await this.lots(tx, sender);
      const plan = planRootedTransfer(roots, lots, allocations, sender, receiver, coins);
      for (const m of plan.movements) {
        await this.debit(tx, lots.find(l => l.id === m.sourceLotId)!, plan.remainingLots.find(l => l.id === m.sourceLotId));
      }
      for (const child of plan.recipientLots) await this.insertLot(tx, child);
      for (const m of plan.movements) {
        await tx.$executeRaw`INSERT INTO ${this.table('movement')}(event_id,source_lot,root_id,recipient_lot,spent_coins,consumed_backing,retired_backing)
          VALUES (${eventId},${m.sourceLotId},${m.rootId},${m.recipientLotId ?? null},${BigInt(m.receiverCoins + m.feeCoins)},
          ${BigInt(m.movedBackingCents + m.retiredFeeBackingCents)},${BigInt(m.retiredFeeBackingCents)})`;
      }
      return { receivedCoins: plan.receivedCoins, feeCoins: plan.feeCoins, earningsCents: 0, retiredBackingCents: plan.retiredFeeBackingCents };
  }
  private async recordGift(tx: Tx, eventId: string, sender: string, receiver: string, coins: number, allocations: readonly FundingSpend[]): Promise<Outcome> {
    validId(sender); validId(receiver);
    if (sender === receiver) throw new Error('Self gift');
    const roots = new Map((await this.roots(tx)).map(r => [r.id, r]));
    const lots = await this.lots(tx, sender);
    const plan = planFundedGift(lots.map(l => ({
      id: l.id, coins: l.coins, backingCents: l.backingCents,
      kind: roots.get(l.rootId)!.kind, disputed: roots.get(l.rootId)!.disputed,
    })), allocations, coins);
    const parents = new Set(plan.allocations.map(a => lots.find(l => l.id === a.lotId)!.rootId));
    const childId = plan.recycledGiftCoins > 0 ? 'gift-lot:' + eventId : null;
    if (childId) {
      const rootId = 'gift-root:' + eventId;
      await tx.$executeRaw`INSERT INTO ${this.table('root')}(id,kind,issued_coins,initial_backing)
        VALUES (${rootId},'RECYCLED_GIFT',${BigInt(plan.recycledGiftCoins)},0)`;
      for (const parent of parents) await tx.$executeRaw`INSERT INTO ${this.table('root_parent')}(child,parent) VALUES (${rootId},${parent})`;
      await this.insertLot(tx, { id: childId, rootId, ownerId: receiver, coins: plan.recycledGiftCoins, backingCents: 0 });
    }
    for (const a of plan.allocations) {
      const source = lots.find(l => l.id === a.lotId)!;
      await this.debit(tx, source, plan.remainingLots.find(l => l.id === a.lotId));
      // All gift-consumed backing leaves spendable lots; a separate earning
      // record represents only the approved cash conversion, not another lot.
      await tx.$executeRaw`INSERT INTO ${this.table('movement')}(event_id,source_lot,root_id,recipient_lot,spent_coins,consumed_backing,retired_backing)
        VALUES (${eventId},${source.id},${source.rootId},${childId},${BigInt(a.coins)},${BigInt(a.consumedBackingCents)},${BigInt(a.consumedBackingCents)})`;
    }
    if (plan.creatorEarningsCents > 0) {
      await tx.$executeRaw`INSERT INTO ${this.table('earning')}(event_id,owner_id,cents) VALUES (${eventId},${receiver},${BigInt(plan.creatorEarningsCents)})`;
      for (const root of parents) {
        // Conservatively hold the whole earning if any contributing root
        // becomes disputed. No partial release or automatic cash clawback.
        await tx.$executeRaw`INSERT INTO ${this.table('earning_root')}(event_id,root_id) VALUES (${eventId},${root})`;
      }
    }
    return { receivedCoins: plan.recycledGiftCoins, earningsCents: plan.creatorEarningsCents, retiredBackingCents: plan.consumedBackingCents };
  }
  async gift(eventId: string, sender: string, receiver: string, coins: number, allocations: readonly FundingSpend[]): Promise<Outcome> {
    return this.event(eventId, ['gift', sender, receiver, coins, allocations],
      tx => this.recordGift(tx, eventId, sender, receiver, coins, allocations));
  }

  /** Same transaction as the real GiftService, never opens a second one.
   * This accepts synthetic, server-owned explicit allocations ONLY.
   */
  async applyGiftWithinWalletTransaction(tx: Tx, input: GiftFundingInput, allocations: readonly FundingSpend[]): Promise<Outcome> {
    await this.lock(tx);
    const [senderLots, receiverLots] = await Promise.all([
      this.lots(tx, input.senderId), this.lots(tx, input.receiverId),
    ]);
    const coinTotal = (lots: RootedFundingLot[]) => lots.reduce((sum, lot) => sum + BigInt(lot.coins), BigInt(0));
    if (!Number.isSafeInteger(input.senderBalanceBefore) || !Number.isSafeInteger(input.receiverBalanceBefore) ||
        coinTotal(senderLots) !== BigInt(input.senderBalanceBefore) || coinTotal(receiverLots) !== BigInt(input.receiverBalanceBefore)) {
      throw new Error('Wallet funding inventory does not match recorded coins');
    }
    const eventId = 'wallet-gift:' + input.giftTransactionId;
    return this.eventInTransaction(tx, eventId, ['wallet-gift', input, allocations],
      current => this.recordGift(current, eventId, input.senderId, input.receiverId, input.costCoins, allocations));
  }
  async applyTransferWithinWalletTransaction(tx: Tx, input: TransferFundingInput, allocations: readonly TransferFundingAllocation[]) {
    await this.lock(tx);
    const sender = await this.lots(tx, input.senderId), receiver = await this.lots(tx, input.receiverId);
    const sum = (lots: RootedFundingLot[]) => lots.reduce((total, lot) => total + BigInt(lot.coins), BigInt(0));
    if (!Number.isSafeInteger(input.senderBalanceBefore) || !Number.isSafeInteger(input.receiverBalanceBefore) ||
        sum(sender) !== BigInt(input.senderBalanceBefore) || sum(receiver) !== BigInt(input.receiverBalanceBefore)) {
      throw new Error('Wallet funding inventory does not match recorded coins');
    }
    const eventId = 'wallet-transfer:' + input.transferId;
    const outcome = await this.eventInTransaction(tx, eventId, ['wallet-transfer',input,allocations],
      current => this.recordTransfer(current,eventId,input.senderId,input.receiverId,input.coins,allocations));
    if (outcome.feeCoins !== input.feeCoins) throw new Error('Funding transfer fee mismatch');
    return outcome;
  }

  /** Reserve gross cents (including fee) from proven, undisputed earning rows.
   * Order is deterministic but for CI only; no production allocation policy.
   */
  async reserveWithdrawalWithinWalletTransaction(tx: Tx, input: WithdrawalFundingInput & { balanceBeforeCents: number }) {
    validId(input.withdrawalId); validId(input.ownerId);
    if (!Number.isSafeInteger(input.grossCents) || input.grossCents <= 0 || !Number.isSafeInteger(input.balanceBeforeCents)) {
      throw new Error('Invalid withdrawal funding amount');
    }
    await this.lock(tx);
    const rows = await tx.$queryRaw<{ id: string; remaining: bigint; held: boolean }[]>`
      ${this.effectiveRoots()}
      SELECT e.event_id AS id,
        (e.cents - COALESCE((SELECT sum(a.cents) FROM ${this.table('withdrawal_allocation')} a
          JOIN ${this.table('withdrawal_reservation')} w ON w.id=a.withdrawal_id
          WHERE a.earning_id=e.event_id AND w.status <> 'RELEASED'),0))::bigint AS remaining,
        EXISTS (SELECT 1 FROM ${this.table('earning_root')} er JOIN effective r ON r.id=er.root_id
          WHERE er.event_id=e.event_id AND r.disputed) AS held
      FROM ${this.table('earning')} e WHERE e.owner_id=${input.ownerId} ORDER BY e.event_id`;
    if (rows.some(r => r.remaining < BigInt(0)) ||
        rows.reduce((sum, r) => sum + r.remaining, BigInt(0)) !== BigInt(input.balanceBeforeCents)) {
      throw new Error('Wallet earnings do not match verified funding inventory');
    }
    let remaining = BigInt(input.grossCents);
    const allocations: { id: string; cents: bigint }[] = [];
    for (const row of rows) {
      if (row.held || row.remaining === BigInt(0) || remaining === BigInt(0)) continue;
      const cents = row.remaining < remaining ? row.remaining : remaining;
      remaining -= cents;
      allocations.push({ id: row.id, cents });
    }
    if (remaining !== BigInt(0)) throw new Error('Insufficient undisputed funded earnings');
    await tx.$executeRaw`INSERT INTO ${this.table('withdrawal_reservation')}(id,owner_id,gross_cents,status)
      VALUES (${input.withdrawalId},${input.ownerId},${BigInt(input.grossCents)},'RESERVED')`;
    for (const a of allocations) await tx.$executeRaw`INSERT INTO ${this.table('withdrawal_allocation')}(withdrawal_id,earning_id,cents)
      VALUES (${input.withdrawalId},${a.id},${a.cents})`;
  }

  private async transitionWithdrawal(tx: Tx, input: WithdrawalFundingInput, to: 'PAYOUT_RESERVED' | 'RELEASED') {
    await this.lock(tx);
    const rows = await tx.$queryRaw<{ allocated: bigint; held: boolean; foreignOwner: boolean }[]>`
      ${this.effectiveRoots()}
      SELECT COALESCE(sum(a.cents),0)::bigint AS allocated,
        COALESCE(bool_or(EXISTS (SELECT 1 FROM ${this.table('earning_root')} er JOIN effective r ON r.id=er.root_id
          WHERE er.event_id=a.earning_id AND r.disputed)),false) AS held,
        COALESCE(bool_or(e.owner_id <> ${input.ownerId}),false) AS "foreignOwner"
      FROM ${this.table('withdrawal_allocation')} a JOIN ${this.table('earning')} e ON e.event_id=a.earning_id
      WHERE a.withdrawal_id=${input.withdrawalId}`;
    const row = rows[0];
    if (!row || row.allocated !== BigInt(input.grossCents) || row.foreignOwner) throw new Error('Withdrawal funding allocation mismatch');
    if (to === 'PAYOUT_RESERVED' && row.held) throw new Error('Withdrawal funding is disputed; review required');
    const updated = await tx.$executeRaw`UPDATE ${this.table('withdrawal_reservation')} SET status=${to}
      WHERE id=${input.withdrawalId} AND owner_id=${input.ownerId} AND gross_cents=${BigInt(input.grossCents)} AND status='RESERVED'`;
    if (updated !== 1) throw new Error('Withdrawal funding reservation missing or already transitioned');
  }
  fencePayoutWithinWalletTransaction(tx: Tx, input: WithdrawalFundingInput) {
    return this.transitionWithdrawal(tx,input,'PAYOUT_RESERVED');
  }
  releaseWithdrawalWithinWalletTransaction(tx: Tx, input: WithdrawalFundingInput) {
    return this.transitionWithdrawal(tx,input,'RELEASED');
  }
  async withdrawalReservation(id: string) {
    const rows = await this.db.$queryRaw<{ status: string; gross: bigint; allocated: bigint }[]>`
      SELECT w.status,w.gross_cents AS gross,COALESCE(sum(a.cents),0)::bigint AS allocated
      FROM ${this.table('withdrawal_reservation')} w LEFT JOIN ${this.table('withdrawal_allocation')} a ON a.withdrawal_id=w.id
      WHERE w.id=${id} GROUP BY w.id,w.status,w.gross_cents`;
    return rows.length ? { status: rows[0].status, gross: safe(rows[0].gross), allocated: safe(rows[0].allocated) } : null;
  }
  async dispute(eventId: string, rootId: string) {
    return this.event(eventId, ['dispute', rootId], async tx => {
      if (await tx.$executeRaw`UPDATE ${this.table('root')} SET disputed=true WHERE id=${rootId}` !== 1) throw new Error('Unknown funding root');
      return { disputed: true };
    });
  }
  async inspect(owner: string) {
    const rows = await this.db.$queryRaw<{ coins: bigint; backing: bigint; recorded: bigint; held: bigint }[]>
      `${this.effectiveRoots()}
      SELECT
        (SELECT COALESCE(sum(coins),0)::bigint FROM ${this.table('lot')} WHERE owner_id=${owner}) AS coins,
        (SELECT COALESCE(sum(backing_cents),0)::bigint FROM ${this.table('lot')} WHERE owner_id=${owner}) AS backing,
        (SELECT COALESCE(sum(cents),0)::bigint FROM ${this.table('earning')} WHERE owner_id=${owner}) AS recorded,
        (SELECT COALESCE(sum(e.cents),0)::bigint FROM ${this.table('earning')} e WHERE e.owner_id=${owner}
          AND EXISTS (SELECT 1 FROM ${this.table('earning_root')} er JOIN effective r ON r.id=er.root_id WHERE er.event_id=e.event_id AND r.disputed)) AS held`;
    const r = rows[0];
    return { coins: safe(r.coins), backing: safe(r.backing), recorded: safe(r.recorded), held: safe(r.held) };
  }
  async counts() {
    const [row] = await this.db.$queryRaw<{ events: bigint; movements: bigint; earnings: bigint }[]>
      `SELECT (SELECT count(*) FROM ${this.table('event')}) AS events, (SELECT count(*) FROM ${this.table('movement')}) AS movements,
        (SELECT count(*) FROM ${this.table('earning')}) AS earnings`;
    return { events: safe(row.events), movements: safe(row.movements), earnings: safe(row.earnings) };
  }
}
