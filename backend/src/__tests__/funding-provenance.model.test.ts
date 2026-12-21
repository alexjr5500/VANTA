import { describe, expect, test } from '@jest/globals';
import { FundingRoot, RootedFundingLot, planRootedTransfer } from '../services/funding-provenance.model';

const purchase: FundingRoot = { id: 'order-root', kind: 'SETTLED_PURCHASE', disputed: false };
const promo: FundingRoot = { id: 'promo-root', kind: 'PROMOTIONAL', disputed: false };
const paid = (coins = 105, backingCents = 105): RootedFundingLot => ({
  id: 'paid', rootId: purchase.id, ownerId: 'a', coins, backingCents,
});
const promotion: RootedFundingLot = { id: 'promo', rootId: promo.id, ownerId: 'a', coins: 105, backingCents: 0 };
const allocate = { lotId: 'paid', receiverCoins: 100, feeCoins: 5, recipientLotId: 'child' };

describe('proposed transfer funding lineage', () => {
  test('preserves the current transfer fee and source root without duplicating cash', () => {
    const plan = planRootedTransfer([purchase], [paid()], [allocate], 'a', 'b', 100);
    expect(plan).toMatchObject({
      receivedCoins: 100, feeCoins: 5, totalDebitedCoins: 105,
      movedBackingCents: 100, retiredFeeBackingCents: 5, remainingLots: [],
      recipientLots: [{ id: 'child', rootId: purchase.id, ownerId: 'b', coins: 100, backingCents: 100 }],
      movements: [{ rootId: purchase.id, sourceLotId: 'paid', recipientLotId: 'child', receiverCoins: 100, feeCoins: 5, movedBackingCents: 100, retiredFeeBackingCents: 5 }],
    });
  });
  test('mixed purchases and promotional coins retain their own source classes, including fee-only allocations', () => {
    const plan = planRootedTransfer([purchase, promo], [paid(), promotion], [
      { lotId: 'paid', receiverCoins: 60, feeCoins: 0, recipientLotId: 'paid-child' },
      { lotId: 'promo', receiverCoins: 40, feeCoins: 5, recipientLotId: 'promo-child' },
    ], 'a', 'b', 100);
    expect(plan.recipientLots).toEqual([
      { id: 'paid-child', rootId: purchase.id, ownerId: 'b', coins: 60, backingCents: 60 },
      { id: 'promo-child', rootId: promo.id, ownerId: 'b', coins: 40, backingCents: 0 },
    ]);
    const feeOnly = planRootedTransfer([purchase, promo], [paid(), promotion], [
      { lotId: 'paid', receiverCoins: 100, feeCoins: 0, recipientLotId: 'child' },
      { lotId: 'promo', receiverCoins: 0, feeCoins: 5 },
    ], 'a', 'b', 100);
    expect(feeOnly.recipientLots).toHaveLength(1);
    expect(feeOnly.retiredFeeBackingCents).toBe(0);
  });
  test('recycled and unknown historical roots cannot be upgraded to purchase funding by a transfer', () => {
    for (const kind of ['RECYCLED_GIFT', 'LEGACY_UNKNOWN'] as const) {
      const root = { id: 'root', kind, disputed: false };
      const lot = { ...paid(), rootId: root.id, backingCents: 0 };
      const plan = planRootedTransfer([root], [lot], [allocate], 'a', 'b', 100);
      expect(plan.recipientLots[0]).toMatchObject({ rootId: root.id, backingCents: 0 });
      expect(() => planRootedTransfer([root], [{ ...lot, backingCents: 1 }], [allocate], 'a', 'b', 100)).toThrow('Invalid');
    }
  });
  test('rounding conserves backing across partial and repeated transfers', () => {
    const lot = Object.freeze(paid(13, 17));
    const first = planRootedTransfer([purchase], [lot], [{ lotId: 'paid', receiverCoins: 5, feeCoins: 1, recipientLotId: 'b' }], 'a', 'b', 5);
    const second = planRootedTransfer([purchase], first.recipientLots, [{ lotId: 'b', receiverCoins: 4, feeCoins: 1, recipientLotId: 'c' }], 'b', 'c', 4);
    const residual = first.remainingLots[0].backingCents;
    expect(residual + first.retiredFeeBackingCents + second.retiredFeeBackingCents + second.recipientLots[0].backingCents).toBe(17);
    expect(second.recipientLots[0].rootId).toBe(purchase.id);
    expect(lot).toEqual(paid(13, 17));
  });
  test('a disputed root fences descendants after multiple account transfers', () => {
    const first = planRootedTransfer([purchase], [paid()], [allocate], 'a', 'b', 100);
    const second = planRootedTransfer([purchase], first.recipientLots, [{ lotId: 'child', receiverCoins: 90, feeCoins: 5, recipientLotId: 'grandchild' }], 'b', 'c', 90);
    expect(second.recipientLots[0].rootId).toBe(purchase.id);
    expect(() => planRootedTransfer([{ ...purchase, disputed: true }], second.recipientLots, [{ lotId: 'grandchild', receiverCoins: 80, feeCoins: 4, recipientLotId: 'next' }], 'c', 'd', 80)).toThrow('disputed');
  });
  test('rejects foreign ownership and self transfer', () => {
    expect(() => planRootedTransfer([purchase], [paid()], [allocate], 'c', 'b', 100)).toThrow('foreign');
    expect(() => planRootedTransfer([purchase], [paid()], [allocate], 'a', 'a', 100)).toThrow('intent');
  });
  test('rejects spent, duplicate or overdrawn source allocations', () => {
    const plan = planRootedTransfer([purchase], [paid()], [allocate], 'a', 'b', 100);
    expect(() => planRootedTransfer([purchase], plan.remainingLots, [allocate], 'a', 'b', 100)).toThrow('Unavailable');
    expect(() => planRootedTransfer([purchase], [paid()], [allocate, allocate], 'a', 'b', 200)).toThrow('duplicate');
    expect(() => planRootedTransfer([purchase], [paid(104)], [allocate], 'a', 'b', 100)).toThrow('quantity');
  });
  test('rejects missing or duplicated roots, duplicated lots and collisions on child IDs', () => {
    expect(() => planRootedTransfer([], [paid()], [allocate], 'a', 'b', 100)).toThrow('Invalid');
    expect(() => planRootedTransfer([purchase, purchase], [paid()], [allocate], 'a', 'b', 100)).toThrow('root');
    expect(() => planRootedTransfer([purchase], [paid(), paid()], [allocate], 'a', 'b', 100)).toThrow('lot');
    expect(() => planRootedTransfer([purchase], [paid()], [{ ...allocate, recipientLotId: 'paid' }], 'a', 'b', 100)).toThrow('recipient');
    expect(() => planRootedTransfer([purchase, promo], [paid(), promotion], [
      { ...allocate, receiverCoins: 50 }, { lotId: 'promo', receiverCoins: 50, feeCoins: 0, recipientLotId: 'child' },
    ], 'a', 'b', 100)).toThrow('recipient');
  });
  test('rejects missing receiver IDs and fee-only child creation', () => {
    expect(() => planRootedTransfer([purchase], [paid()], [{ ...allocate, recipientLotId: undefined }], 'a', 'b', 100)).toThrow('recipient');
    expect(() => planRootedTransfer([purchase], [paid()], [{ ...allocate, receiverCoins: 0 }], 'a', 'b', 100)).toThrow('Fee-only');
  });
  test('rejects wrong canonical fee, mismatched transfer quantity and malformed amounts', () => {
    expect(() => planRootedTransfer([purchase], [paid()], [{ ...allocate, feeCoins: 4 }], 'a', 'b', 100)).toThrow('canonical fee');
    expect(() => planRootedTransfer([purchase], [paid()], [allocate], 'a', 'b', 101)).toThrow('canonical fee');
    for (const invalid of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => planRootedTransfer([purchase], [paid()], [{ ...allocate, receiverCoins: invalid }], 'a', 'b', 100)).toThrow();
      expect(() => planRootedTransfer([purchase], [paid(105, invalid)], [allocate], 'a', 'b', 100)).toThrow();
    }
    expect(() => planRootedTransfer([purchase], [paid(Number.MAX_SAFE_INTEGER)], [{ ...allocate, receiverCoins: Number.MAX_SAFE_INTEGER, feeCoins: 1 }], 'a', 'b', Number.MAX_SAFE_INTEGER)).toThrow('overflow');
  });
});
