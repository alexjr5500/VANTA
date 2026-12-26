/**
 * Test-only persisted funding ledger prototype. Never imported by application
 * code. All DDL and writes require the disposable loopback GitHub Actions
 * finance DB and a generated, dedicated schema. No public-schema mutations.
 *
 * Installs the additive candidate schema and uses the scoped lock protocol.
 * No production handler or automatic migration uses this implementation.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { FundingKind, FundingSpend, planFundedGift } from '../../services/funding-allocation.model';
import { FundingRoot, RootedFundingLot, TransferFundingAllocation, planRootedTransfer } from '../../services/funding-provenance.model';
import type { GiftFundingInput } from '../../services/funding-gift-transaction.port';
import type { TransferFundingInput, WithdrawalFundingInput, FundingPaidPayoutInput } from '../../services/funding-wallet-transaction.port';
import { fundingLedgerSchemaStatements } from '../../services/funding-ledger-schema.candidate';
import { FundingLedgerLocking, FundingTable } from '../../services/funding-ledger-locking';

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
  private readonly locking = new FundingLedgerLocking(this.schema);
  constructor(url: string) {
    assertDisposable(url);
    this.db = new PrismaClient({ datasources: { db: { url } } });
  }
  private table(name: FundingTable) { return this.locking.table(name); }
  async open() {
    // Identifiers here are generated entirely by this class; never use an
    // environment-provided or client-provided schema name.
    await this.db.$transaction(async tx => {
      await tx.$executeRawUnsafe('CREATE SCHEMA "' + this.schema + '"');
      const statements = fundingLedgerSchemaStatements(this.schema);
      for (const [index, statement] of statements.entries()) {
        try { await tx.$executeRawUnsafe(statement); }
        catch (error) { throw new Error('Funding schema candidate statement ' + (index+1) + ' failed: ' + String(error)); }
      }
    });
  }
  async close() {
    try {
      await this.db.$executeRawUnsafe('DROP SCHEMA IF EXISTS "' + this.schema + '" CASCADE');
    } finally { await this.db.$disconnect(); }
  }
  private async locked<T>(fn: (tx: Tx) => Promise<T>) {
    return this.db.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 20000, maxWait: 10000 });
  }
  private async lockOwners(tx: Tx, ...ids: string[]) {
    await this.locking.lockKeys(tx,'OWNER',ids);
  }
  private async spendRoots(tx: Tx, sender: string): Promise<FundingRoot[]> {
    const ids = await this.locking.ownerLotRoots(tx,sender);
    await this.locking.lockRoots(tx,ids);
    return tx.$queryRaw<RootRow[]>`${this.locking.effectiveRoots(ids)} SELECT id,kind,disputed FROM effective ORDER BY id`;
  }
  private async earningRoots(tx: Tx, owner: string) {
    const ids = await this.locking.ownerEarningRoots(tx,owner);
    await this.locking.lockRoots(tx,ids);
    return this.locking.effectiveRoots(ids);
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
      await this.lockOwners(tx,lot.ownerId);
      await tx.$executeRaw`INSERT INTO ${this.table('root')}(id,kind,settlement_ref,issued_coins,initial_backing)
        VALUES (${root.id},${root.kind},${settlementRef},${BigInt(lot.coins)},${BigInt(lot.backingCents)})`;
      await this.insertLot(tx, lot);
    });
  }
  private async eventInTransaction<T>(tx: Tx, id: string, intent: unknown, fn: (tx: Tx) => Promise<T>): Promise<T> {
    validId(id);
    await this.locking.lockKeys(tx,'EVENT',[id]);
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
    await this.locking.assertComplete(tx);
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
      await this.lockOwners(tx,sender,receiver);
      const roots = await this.spendRoots(tx,sender);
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
    await this.lockOwners(tx,sender,receiver);
    const roots = new Map((await this.spendRoots(tx,sender)).map(r => [r.id, r]));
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
    const eventId = 'wallet-gift:' + input.giftTransactionId;
    return this.eventInTransaction(tx,eventId,['wallet-gift',input,allocations], async current => {
      await this.lockOwners(current,input.senderId,input.receiverId);
      await this.assertCoinSnapshots(current,input);
      return this.recordGift(current,eventId,input.senderId,input.receiverId,input.costCoins,allocations);
    });
  }
  private async assertCoinSnapshots(tx: Tx, input: { senderId: string; receiverId: string; senderBalanceBefore: number; receiverBalanceBefore: number }) {
    const sender = await this.lots(tx,input.senderId), receiver = await this.lots(tx,input.receiverId);
    const sum = (lots: RootedFundingLot[]) => lots.reduce((n,l) => n + BigInt(l.coins),BigInt(0));
    if (!Number.isSafeInteger(input.senderBalanceBefore) || !Number.isSafeInteger(input.receiverBalanceBefore) ||
        sum(sender) !== BigInt(input.senderBalanceBefore) || sum(receiver) !== BigInt(input.receiverBalanceBefore)) {
      throw new Error('Wallet funding inventory does not match recorded coins');
    }
  }
  async applyTransferWithinWalletTransaction(tx: Tx, input: TransferFundingInput, allocations: readonly TransferFundingAllocation[]) {
    const eventId = 'wallet-transfer:' + input.transferId;
    const outcome = await this.eventInTransaction(tx,eventId,['wallet-transfer',input,allocations], async current => {
      await this.lockOwners(current,input.senderId,input.receiverId);
      await this.assertCoinSnapshots(current,input);
      return this.recordTransfer(current,eventId,input.senderId,input.receiverId,input.coins,allocations);
    });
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
    await this.lockOwners(tx,input.ownerId);
    const effective = await this.earningRoots(tx,input.ownerId);
    const rows = await tx.$queryRaw<{ id: string; remaining: bigint; held: boolean }[]>`
      ${effective}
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
    await this.locking.assertComplete(tx);
  }

  private async transitionWithdrawal(tx: Tx, input: WithdrawalFundingInput, to: 'PAYOUT_RESERVED' | 'RELEASED') {
    await this.lockOwners(tx,input.ownerId);
    const effective = await this.earningRoots(tx,input.ownerId);
    const rows = await tx.$queryRaw<{ allocated: bigint; held: boolean; foreignOwner: boolean }[]>`
      ${effective}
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
  /** Records independently verified *already sent* payout evidence. A
   * dispute after reservation cannot erase real paid liabilities. It remains
   * visible in the separate risk view; never send or claw back money here. */
  async recordPaidPayoutWithinWalletTransaction(tx:Tx,input:FundingPaidPayoutInput) {
    validId(input.withdrawalId);validId(input.ownerId);
    if(![input.grossCents,input.feeCents,input.netCents].every(n=>Number.isSafeInteger(n)&&n>=0) ||
        input.netCents<=0 || input.grossCents-input.feeCents!==input.netCents ||
        !/^0x[a-f0-9]{64}$/.test(input.transactionHash)||!/^0x[a-f0-9]{64}$/.test(input.blockHash)||
        !/^0x[a-f0-9]{40}$/.test(input.source)||!/^0x[a-f0-9]{40}$/.test(input.destination)||input.source===input.destination||
        !Number.isSafeInteger(input.confirmations)||input.confirmations<12||!Number.isSafeInteger(input.blockNumber)||input.blockNumber<=0||
        !Number.isFinite(Date.parse(input.verifiedAt))||Date.parse(input.verifiedAt)>Date.now()) throw new Error('Invalid paid funding evidence');
    await this.lockOwners(tx,input.ownerId);
    await this.earningRoots(tx,input.ownerId);
    const reservations=await tx.$queryRaw<{gross:bigint; allocated:bigint; foreignOwner:boolean}[]>`
      SELECT w.gross_cents AS gross,COALESCE(sum(a.cents),0)::bigint AS allocated,
        COALESCE(bool_or(e.owner_id<>w.owner_id),false) AS "foreignOwner"
      FROM ${this.table('withdrawal_reservation')} w JOIN ${this.table('withdrawal_allocation')} a ON a.withdrawal_id=w.id
      JOIN ${this.table('earning')} e ON e.event_id=a.earning_id
      WHERE w.id=${input.withdrawalId} AND w.owner_id=${input.ownerId} AND w.status='PAYOUT_RESERVED'
      GROUP BY w.id,w.gross_cents`;
    const reservation=reservations[0];
    if(!reservation||reservation.gross!==BigInt(input.grossCents)||reservation.allocated!==reservation.gross||reservation.foreignOwner) {
      throw new Error('Paid funding evidence does not match the reserved withdrawal allocation');
    }
    await tx.$executeRaw`INSERT INTO ${this.table('withdrawal_payout')}(withdrawal_id,gross_cents,fee_cents,net_cents,network,tx_hash,
      source,destination,confirmations,block_number,block_hash,verified_at)
      VALUES (${input.withdrawalId},${BigInt(input.grossCents)},${BigInt(input.feeCents)},${BigInt(input.netCents)},'usdt-bep20',
        ${input.transactionHash},${input.source},${input.destination},${input.confirmations},${BigInt(input.blockNumber)},${input.blockHash},${new Date(input.verifiedAt)})`;
    const changed=await tx.$executeRaw`UPDATE ${this.table('withdrawal_reservation')} SET status='PAID'
      WHERE id=${input.withdrawalId} AND owner_id=${input.ownerId} AND status='PAYOUT_RESERVED'`;
    if(changed!==1) throw new Error('Paid funding reservation already changed');
    await this.locking.assertComplete(tx);
  }
  /** Read-only review view. Counts each payout ONCE even with multiple
   * disputed roots; any disputed allocation conservatively flags its full
   * gross/net payout. This is exposure, not a claim of recoverable loss. */
  async inspectLiabilities(owner:string) {
    const [r]=await this.db.$queryRaw<{recorded:bigint;reserved:bigint;heldReserved:bigint;eligible:bigint;heldAvailable:bigint;
      paidGross:bigint;paidNet:bigint;riskGross:bigint;riskNet:bigint}[]>`
      ${this.locking.effectiveRoots()}, owner_earnings AS (
        SELECT e.event_id,e.cents,EXISTS(SELECT 1 FROM ${this.table('earning_root')} er JOIN effective r ON r.id=er.root_id
          WHERE er.event_id=e.event_id AND r.disputed) AS held FROM ${this.table('earning')} e WHERE e.owner_id=${owner}
      ), committed AS (
        SELECT a.earning_id,
          COALESCE(sum(a.cents) FILTER (WHERE w.status IN ('RESERVED','PAYOUT_RESERVED')),0) AS reserved,
          COALESCE(sum(a.cents) FILTER (WHERE w.status='PAID'),0) AS paid
        FROM ${this.table('withdrawal_allocation')} a JOIN ${this.table('withdrawal_reservation')} w ON w.id=a.withdrawal_id
        WHERE w.owner_id=${owner} GROUP BY a.earning_id
      ), payouts AS (
        SELECT p.gross_cents,p.net_cents,EXISTS(SELECT 1 FROM ${this.table('withdrawal_allocation')} a
          JOIN owner_earnings e ON e.event_id=a.earning_id WHERE a.withdrawal_id=p.withdrawal_id AND e.held) AS risk
        FROM ${this.table('withdrawal_payout')} p JOIN ${this.table('withdrawal_reservation')} w ON w.id=p.withdrawal_id
        WHERE w.owner_id=${owner} AND w.status='PAID'
      )
      SELECT COALESCE(sum(e.cents),0)::bigint AS recorded,
        COALESCE(sum(c.reserved),0)::bigint AS reserved,
        COALESCE(sum(c.reserved) FILTER (WHERE e.held),0)::bigint AS "heldReserved",
        COALESCE(sum(e.cents-COALESCE(c.reserved,0)-COALESCE(c.paid,0)) FILTER (WHERE NOT e.held),0)::bigint AS eligible,
        COALESCE(sum(e.cents-COALESCE(c.reserved,0)-COALESCE(c.paid,0)) FILTER (WHERE e.held),0)::bigint AS "heldAvailable",
        (SELECT COALESCE(sum(gross_cents),0)::bigint FROM payouts) AS "paidGross",
        (SELECT COALESCE(sum(net_cents),0)::bigint FROM payouts) AS "paidNet",
        (SELECT COALESCE(sum(gross_cents) FILTER (WHERE risk),0)::bigint FROM payouts) AS "riskGross",
        (SELECT COALESCE(sum(net_cents) FILTER (WHERE risk),0)::bigint FROM payouts) AS "riskNet"
      FROM owner_earnings e LEFT JOIN committed c ON c.earning_id=e.event_id`;
    const values={recorded:safe(r.recorded),reserved:safe(r.reserved),heldReserved:safe(r.heldReserved),eligible:safe(r.eligible),
      heldAvailable:safe(r.heldAvailable),paidGross:safe(r.paidGross),paidNet:safe(r.paidNet),riskGross:safe(r.riskGross),riskNet:safe(r.riskNet)};
    if(values.recorded!==values.reserved+values.eligible+values.heldAvailable+values.paidGross) throw new Error('Liability inventory mismatch');
    return values;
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
      await this.locking.lockRoots(tx,[rootId]);
      if (await tx.$executeRaw`UPDATE ${this.table('root')} SET disputed=true WHERE id=${rootId}` !== 1) throw new Error('Unknown funding root');
      return { disputed: true };
    });
  }
  async inspect(owner: string) {
    const rows = await this.db.$queryRaw<{ coins: bigint; backing: bigint; recorded: bigint; held: bigint }[]>
      `${this.locking.effectiveRoots()}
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
