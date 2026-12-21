import { calculateTransferFee } from '../config/wallet.config';
import type { FundingKind } from './funding-allocation.model';

/**
 * Proposed Phase 2 transfer lineage reference model. Not connected to a live
 * wallet, provider, database, or payout. Source roots and allocations must
 * eventually be selected and locked by the server, not supplied by a client.
 */
export type FundingRoot = Readonly<{ id: string; kind: FundingKind; disputed: boolean }>;
export type RootedFundingLot = Readonly<{
  id: string;
  rootId: string;
  ownerId: string;
  coins: number;
  backingCents: number;
}>;
export type TransferFundingAllocation = Readonly<{
  lotId: string;
  receiverCoins: number;
  feeCoins: number;
  recipientLotId?: string;
}>;

const kinds: readonly FundingKind[] = ['SETTLED_PURCHASE', 'PROMOTIONAL', 'RECYCLED_GIFT', 'LEGACY_UNKNOWN'];
const isId = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
function whole(n: number) { return Number.isSafeInteger(n) && n >= 0; }
function add(a: number, b: number) {
  const n = a + b;
  if (!whole(n)) throw new Error('Funding total overflow');
  return n;
}
function proportion(total: number, count: number, denominator: number) {
  return Number(BigInt(total) * BigInt(count) / BigInt(denominator));
}

/**
 * A transfer carries the unchanged source root to every new recipient lot.
 * Consumed fee backing is retired, never assigned to the receiver or treated
 * as distributable cash. Disputed roots fence all their surviving lots even
 * after repeated transfers. Explicit receiver/fee allocation order and
 * rounding are a proposed policy, not approved live behavior.
 */
export function planRootedTransfer(
  roots: readonly FundingRoot[],
  lots: readonly RootedFundingLot[],
  allocations: readonly TransferFundingAllocation[],
  senderId: string,
  receiverId: string,
  transferCoins: number,
) {
  if (!isId(senderId) || !isId(receiverId) || senderId === receiverId ||
      !whole(transferCoins) || transferCoins === 0 || allocations.length === 0) {
    throw new Error('Invalid transfer intent');
  }
  const expectedFee = calculateTransferFee(transferCoins);
  add(transferCoins, expectedFee);

  const rootMap = new Map<string, FundingRoot>();
  for (const root of roots) {
    if (!isId(root.id) || rootMap.has(root.id) || !kinds.includes(root.kind) || typeof root.disputed !== 'boolean') {
      throw new Error('Invalid or duplicate funding root');
    }
    rootMap.set(root.id, root);
  }
  const lotMap = new Map<string, RootedFundingLot>();
  for (const lot of lots) {
    const root = rootMap.get(lot.rootId);
    if (!isId(lot.id) || !isId(lot.ownerId) || !root || lotMap.has(lot.id) ||
        !whole(lot.coins) || lot.coins === 0 || !whole(lot.backingCents) ||
        (root.kind !== 'SETTLED_PURCHASE' && lot.backingCents !== 0)) {
      throw new Error('Invalid or duplicate rooted lot');
    }
    lotMap.set(lot.id, lot);
  }
  const remaining = new Map(lotMap);
  const used = new Set<string>();
  const outputIds = new Set<string>();
  const recipientLots: RootedFundingLot[] = [];
  const movements: Array<{
    rootId: string; sourceLotId: string; recipientLotId?: string;
    receiverCoins: number; feeCoins: number; movedBackingCents: number; retiredFeeBackingCents: number;
  }> = [];
  let received = 0, fee = 0, movedBackingCents = 0, retiredFeeBackingCents = 0;

  for (const allocation of allocations) {
    const lot = lotMap.get(allocation.lotId);
    if (!lot || lot.ownerId !== senderId || used.has(allocation.lotId) || rootMap.get(lot.rootId)!.disputed ||
        !whole(allocation.receiverCoins) || !whole(allocation.feeCoins)) {
      throw new Error('Unavailable, foreign, disputed or duplicate transfer allocation');
    }
    const consumed = add(allocation.receiverCoins, allocation.feeCoins);
    if (consumed === 0 || consumed > lot.coins) throw new Error('Unavailable transfer quantity');
    if (allocation.receiverCoins > 0) {
      if (!isId(allocation.recipientLotId) || lotMap.has(allocation.recipientLotId) || outputIds.has(allocation.recipientLotId)) {
        throw new Error('Invalid or duplicate recipient lot');
      }
      outputIds.add(allocation.recipientLotId);
    } else if (allocation.recipientLotId !== undefined) {
      throw new Error('Fee-only allocation must not create a recipient lot');
    }
    used.add(lot.id);
    received = add(received, allocation.receiverCoins);
    fee = add(fee, allocation.feeCoins);

    // Exact integer conservation: remaining + recipient + retired fee
    // backing equals original backing, including indivisible cents.
    const consumedBacking = proportion(lot.backingCents, consumed, lot.coins);
    const receiverBacking = proportion(consumedBacking, allocation.receiverCoins, consumed);
    const feeBacking = consumedBacking - receiverBacking;
    movedBackingCents = add(movedBackingCents, receiverBacking);
    retiredFeeBackingCents = add(retiredFeeBackingCents, feeBacking);
    if (consumed === lot.coins) remaining.delete(lot.id);
    else remaining.set(lot.id, { ...lot, coins: lot.coins - consumed, backingCents: lot.backingCents - consumedBacking });
    if (allocation.receiverCoins > 0) {
      recipientLots.push({
        id: allocation.recipientLotId!, rootId: lot.rootId, ownerId: receiverId,
        coins: allocation.receiverCoins, backingCents: receiverBacking,
      });
    }
    movements.push({
      rootId: lot.rootId, sourceLotId: lot.id,
      ...(allocation.recipientLotId !== undefined ? { recipientLotId: allocation.recipientLotId } : {}),
      receiverCoins: allocation.receiverCoins, feeCoins: allocation.feeCoins,
      movedBackingCents: receiverBacking, retiredFeeBackingCents: feeBacking,
    });
  }
  if (received !== transferCoins || fee !== expectedFee) throw new Error('Allocations do not match transfer and canonical fee');
  return {
    receivedCoins: received, feeCoins: fee, totalDebitedCoins: add(received, fee),
    movedBackingCents, retiredFeeBackingCents, remainingLots: [...remaining.values()],
    recipientLots, movements,
  };
}
