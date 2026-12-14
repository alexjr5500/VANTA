import { calculateCreatorEarningsCents, calculateGiftRecipientCoins } from '../config/wallet.config';

/**
 * PROPOSED Phase 2 reference model, not an admission or payout service.
 * Only trusted, reconciled evidence can construct a settled purchase lot.
 * Cash backing is net independently verified USD cents, not catalog price.
 * Explicit allocations are inputs from a future server-owned transaction,
 * never from the client. The model has no database or external side effects.
 */
export type FundingKind = 'SETTLED_PURCHASE' | 'PROMOTIONAL' | 'RECYCLED_GIFT' | 'LEGACY_UNKNOWN';
export type FundingLot = Readonly<{
  id: string;
  kind: FundingKind;
  coins: number;
  backingCents: number;
  disputed: boolean;
}>;
export type FundingSpend = Readonly<{ lotId: string; coins: number }>;

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}
function nonnegativeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
function add(a: number, b: number): number {
  const total = a + b;
  if (!nonnegativeInteger(total)) throw new Error('Funding total overflow');
  return total;
}

/**
 * Consume explicit source lots once in a single proposed gift operation.
 * Allocation of backing uses exact integer floor; any residual stays in the
 * source lot until final consumption. The consumed reserve is retired, not
 * copied onto gift-return coins. Unused reserve is not another creator credit.
 * A disputed lot is fenced entirely (including noncash spending) in this
 * conservative model; policy and recovery behavior require operator approval.
 */
export function planFundedGift(lots: readonly FundingLot[], spends: readonly FundingSpend[], expectedGiftCoins: number) {
  if (!positiveInteger(expectedGiftCoins) || spends.length === 0) throw new Error('Invalid gift quantity');
  const byId = new Map<string, FundingLot>();
  for (const lot of lots) {
    if (!lot.id || byId.has(lot.id) || !positiveInteger(lot.coins) || !nonnegativeInteger(lot.backingCents) ||
      !['SETTLED_PURCHASE','PROMOTIONAL','RECYCLED_GIFT','LEGACY_UNKNOWN'].includes(lot.kind) ||
      typeof lot.disputed !== 'boolean' || (lot.kind !== 'SETTLED_PURCHASE' && lot.backingCents !== 0)) {
      throw new Error('Invalid or duplicate funding lot');
    }
    byId.set(lot.id, lot);
  }
  let totalCoins = 0, eligibleCoins = 0, consumedBackingCents = 0;
  const used = new Set<string>();
  const residual = new Map(byId);
  const allocations: { lotId: string; coins: number; consumedBackingCents: number }[] = [];
  for (const spend of spends) {
    const lot = byId.get(spend.lotId);
    if (!lot || used.has(spend.lotId) || !positiveInteger(spend.coins) || spend.coins > lot.coins || lot.disputed) {
      throw new Error('Unavailable, disputed or duplicate funding allocation');
    }
    used.add(spend.lotId);
    totalCoins = add(totalCoins, spend.coins);
    // BigInt constructor rather than literals keeps the existing ES2016
    // transpilation target compatible with the Node runtime.
    const allocated = Number(BigInt(lot.backingCents) * BigInt(spend.coins) / BigInt(lot.coins));
    if (lot.kind === 'SETTLED_PURCHASE') {
      eligibleCoins = add(eligibleCoins, spend.coins);
      consumedBackingCents = add(consumedBackingCents, allocated);
    }
    allocations.push({lotId: lot.id, coins: spend.coins, consumedBackingCents: allocated});
    if (lot.coins === spend.coins) residual.delete(lot.id);
    else residual.set(lot.id, {...lot, coins: lot.coins - spend.coins, backingCents: lot.backingCents - allocated});
  }
  if (totalCoins !== expectedGiftCoins) throw new Error('Funding allocations do not match gift cost');
  const creatorEarningsCents = calculateCreatorEarningsCents(eligibleCoins);
  if (creatorEarningsCents > consumedBackingCents) throw new Error('Insufficient verified cash backing');
  return {
    allocations,
    remainingLots: [...residual.values()],
    totalCoins,
    eligibleCoins,
    consumedBackingCents,
    creatorEarningsCents,
    unallocatedConsumedBackingCents: consumedBackingCents - creatorEarningsCents,
    recycledGiftCoins: calculateGiftRecipientCoins(totalCoins),
    recycledGiftBackingCents: 0 as const,
  };
}
