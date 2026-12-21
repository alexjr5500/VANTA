/** Real GiftService + real Prisma wallet and analytics rows, with a disposable
 * funding schema. No provider calls, live credentials or application singleton.
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { FundingLedgerPrototype } from './helpers/funding-ledger.prototype';
import type { FundingKind, FundingSpend } from '../services/funding-allocation.model';
import type { GiftFundingTransactionPort } from '../services/funding-gift-transaction.port';

let mockDb: PrismaClient;
jest.mock('../prisma', () => ({ get prisma() { return mockDb; } }));
jest.mock('../services/wallet.service', () => ({
  walletService: { ensureWallet: (userId: string) => mockDb.wallet.findUniqueOrThrow({ where: { userId } }) },
}));
jest.mock('../services/notification.service', () => ({
  notificationService: { createNotification: jest.fn().mockResolvedValue({}) },
}));
jest.mock('../services/social-events.service', () => ({
  emitSocialEvent: jest.fn(), emitSocialEventToRoom: jest.fn(), emitSocialEventToUser: jest.fn(),
}));
import { GiftService } from '../services/gift.service';

const url = process.env.VANTA_CI_FINANCE_DATABASE_URL;
const suite = url ? describe : describe.skip;
suite('GiftService funded transaction boundary (disposable PostgreSQL)', () => {
  let ledger: FundingLedgerPrototype;
  const ids: string[] = [], gifts: string[] = [];
  const oldPause = process.env.VANTA_MONETIZATION_PAUSED;
  beforeAll(async () => {
    // The prototype constructor independently verifies all disposable CI guards.
    ledger = new FundingLedgerPrototype(url!);
    mockDb = new PrismaClient({ datasources: { db: { url: url! } } });
    await ledger.open();
    process.env.VANTA_MONETIZATION_PAUSED = 'false';
  }, 30000);
  afterAll(async () => {
    try {
      if (mockDb) {
        await mockDb.analyticsEvent.deleteMany({ where: { userId: { in: ids } } });
        await mockDb.creatorDailyAnalytics.deleteMany({ where: { creatorId: { in: ids } } });
        await mockDb.user.deleteMany({ where: { id: { in: ids } } });
        await mockDb.gift.deleteMany({ where: { id: { in: gifts } } });
      }
    } finally {
      try { if (ledger) await ledger.close(); }
      finally {
        if (mockDb) await mockDb.$disconnect();
        if (oldPause === undefined) delete process.env.VANTA_MONETIZATION_PAUSED;
        else process.env.VANTA_MONETIZATION_PAUSED = oldPause;
      }
    }
  }, 30000);

  async function user(coins: number) {
    const id = 'funded-ci-' + randomUUID();
    ids.push(id);
    await mockDb.user.create({ data: { id, username: id, dateOfBirth: new Date('1990-01-01') } });
    await mockDb.wallet.create({ data: { userId: id, coinBalance: coins } });
    return id;
  }
  async function gift() {
    const id = 'funded-gift-ci-' + randomUUID();
    gifts.push(id);
    await mockDb.gift.create({ data: { id, slug: id, name: 'Synthetic funding gift', price: 100 } });
    return id;
  }
  async function source(owner: string, kind: FundingKind, coins: number, backingCents: number) {
    const id = randomUUID(), rootId = 'root:' + id, lotId = 'lot:' + id;
    await ledger.seed({ id: rootId, kind, disputed: false }, { id: lotId, rootId, ownerId: owner, coins, backingCents },
      kind === 'SETTLED_PURCHASE' ? 'verified-test-settlement:' + id : null);
    return { rootId, lotId };
  }
  function port(allocations: readonly FundingSpend[]): GiftFundingTransactionPort {
    return { apply: (tx, input) => ledger.applyGiftWithinWalletTransaction(tx, input, allocations) };
  }
  const wallet = (userId: string) => mockDb.wallet.findUniqueOrThrow({ where: { userId } });
  const send = (service: GiftService, sender: string, receiver: string, giftId: string, requestId = randomUUID()) =>
    service.sendGift(sender, receiver, giftId, undefined, { requestId, expectedPrice: 100, requireExpectedPrice: true });
  async function assertNoGift(sender: string, receiver: string) {
    expect(await mockDb.giftTransaction.count({ where: { senderId: sender, receiverId: receiver } })).toBe(0);
    expect(await mockDb.walletTransaction.count({ where: { userId: { in: [sender, receiver] } } })).toBe(0);
    expect(await mockDb.creatorDailyAnalytics.count({ where: { creatorId: receiver } })).toBe(0);
  }

  test('verified purchase-backed gift commits one wallet credit, matching funding evidence and analytics', async () => {
    const sender = await user(100), receiver = await user(0), giftId = await gift();
    const paid = await source(sender, 'SETTLED_PURCHASE', 100, 100);
    const service = new GiftService(port([{ lotId: paid.lotId, coins: 100 }]));
    const before = await ledger.counts();
    const requestId = randomUUID();
    const concurrent = await Promise.allSettled([
      send(service, sender, receiver, giftId, requestId), send(service, sender, receiver, giftId, requestId),
    ]);
    const successful = concurrent.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof send>>> => r.status === 'fulfilled');
    expect(successful.length).toBeGreaterThanOrEqual(1);
    const first = successful[0].value;
    const replay = await send(service, sender, receiver, giftId, requestId);
    expect(first.transaction.id).toBe(replay.transaction.id);
    expect(successful.every(r => r.value.transaction.id === first.transaction.id)).toBe(true);
    expect(await wallet(sender)).toMatchObject({ coinBalance: 0 });
    expect(await wallet(receiver)).toMatchObject({ coinBalance: 70, earningsBalance: 0.66, lifetimeEarnings: 0.66 });
    expect(await ledger.inspect(sender)).toMatchObject({ coins: 0, backing: 0 });
    expect(await ledger.inspect(receiver)).toEqual({ coins: 70, backing: 0, recorded: 66, held: 0 });
    expect(await ledger.counts()).toEqual({ events: before.events + 1, movements: before.movements + 1, earnings: before.earnings + 1 });
    const rows = await mockDb.walletTransaction.findMany({ where: { reference: first.transaction.id } });
    expect(rows).toHaveLength(3);
    expect(rows.find(r => r.type === 'CREATOR_EARNING')).toMatchObject({ currency: 'USD', amount: 0.66, userId: receiver });
    expect(await mockDb.creatorDailyAnalytics.findFirst({ where: { creatorId: receiver } })).toMatchObject({ giftRevenue: 0.66, totalEarnings: 0.66 });
    expect(await mockDb.giftTransaction.count({ where: { requestId } })).toBe(1);
  }, 30000);

  test('promotional gift preserves the 70 coin return but credits no USD', async () => {
    const sender = await user(100), receiver = await user(0), giftId = await gift();
    const promo = await source(sender, 'PROMOTIONAL', 100, 0);
    const result = await send(new GiftService(port([{ lotId: promo.lotId, coins: 100 }])), sender, receiver, giftId);
    expect(await wallet(receiver)).toMatchObject({ coinBalance: 70, earningsBalance: 0, lifetimeEarnings: 0 });
    expect(await ledger.inspect(receiver)).toEqual({ coins: 70, backing: 0, recorded: 0, held: 0 });
    const credit = await mockDb.walletTransaction.findFirst({ where: { reference: result.transaction.id, type: 'CREATOR_EARNING' } });
    expect(credit).toMatchObject({ currency: 'USD', amount: 0 });
  }, 30000);

  test('mixed gift applies the approved cash formula to only the purchase-backed portion', async () => {
    const sender = await user(100), receiver = await user(0), giftId = await gift();
    const paid = await source(sender, 'SETTLED_PURCHASE', 32, 32);
    const promo = await source(sender, 'PROMOTIONAL', 68, 0);
    await send(new GiftService(port([{ lotId: paid.lotId, coins: 32 }, { lotId: promo.lotId, coins: 68 }])), sender, receiver, giftId);
    expect(await wallet(receiver)).toMatchObject({ coinBalance: 70, earningsBalance: 0.20 });
    expect(await ledger.inspect(receiver)).toMatchObject({ coins: 70, recorded: 20 });
    expect(await mockDb.creatorDailyAnalytics.findFirst({ where: { creatorId: receiver } })).toMatchObject({ giftRevenue: 0.20 });
  }, 30000);

  test('untracked recorded coins fail closed without reclassifying the wallet', async () => {
    const sender = await user(100), receiver = await user(0), giftId = await gift();
    const paid = await source(sender, 'SETTLED_PURCHASE', 90, 90);
    const before = await ledger.counts();
    await expect(send(new GiftService(port([{ lotId: paid.lotId, coins: 100 }])), sender, receiver, giftId))
      .rejects.toThrow('Wallet funding inventory does not match');
    expect(await wallet(sender)).toMatchObject({ coinBalance: 100 });
    expect(await wallet(receiver)).toMatchObject({ coinBalance: 0, earningsBalance: 0 });
    expect(await ledger.counts()).toEqual(before);
    await assertNoGift(sender, receiver);
  }, 30000);

  test('failure of the real wallet compare-and-swap after funding writes rolls back both ledgers and gift', async () => {
    const sender = await user(100), receiver = await user(0), giftId = await gift();
    const paid = await source(sender, 'SETTLED_PURCHASE', 100, 100);
    const before = await ledger.counts();
    const service = new GiftService({
      apply: async (tx, input) => {
        const result = await ledger.applyGiftWithinWalletTransaction(tx, input, [{ lotId: paid.lotId, coins: 100 }]);
        // Synthetic fault injection inside the real transaction, after
        // funding records exist but before the wallet's conditional debit.
        await tx.wallet.update({ where: { userId: sender }, data: { coinBalance: { increment: 1 } } });
        return result;
      },
    });
    await expect(send(service, sender, receiver, giftId)).rejects.toThrow('Insufficient coins');
    expect(await wallet(sender)).toMatchObject({ coinBalance: 100 });
    expect(await wallet(receiver)).toMatchObject({ coinBalance: 0, earningsBalance: 0 });
    expect(await ledger.inspect(sender)).toMatchObject({ coins: 100, backing: 100 });
    expect(await ledger.inspect(receiver)).toEqual({ coins: 0, backing: 0, recorded: 0, held: 0 });
    expect(await ledger.counts()).toEqual(before);
    await assertNoGift(sender, receiver);
  }, 30000);

  test('preexisting dispute blocks new gift and leaves both balances intact', async () => {
    const sender = await user(100), receiver = await user(0), giftId = await gift();
    const paid = await source(sender, 'SETTLED_PURCHASE', 100, 100);
    await ledger.dispute('test-dispute:' + randomUUID(), paid.rootId);
    const before = await ledger.counts();
    await expect(send(new GiftService(port([{ lotId: paid.lotId, coins: 100 }])), sender, receiver, giftId)).rejects.toThrow('disputed');
    expect(await ledger.counts()).toEqual(before);
    expect(await wallet(sender)).toMatchObject({ coinBalance: 100 });
    expect(await wallet(receiver)).toMatchObject({ coinBalance: 0, earningsBalance: 0 });
    await assertNoGift(sender, receiver);
  }, 30000);

  test('two distinct concurrent gift requests cannot spend the same wallet and funding lot twice', async () => {
    const sender = await user(100), receiver = await user(0), giftId = await gift();
    const paid = await source(sender, 'SETTLED_PURCHASE', 100, 100);
    const service = new GiftService(port([{ lotId: paid.lotId, coins: 100 }]));
    const before = await ledger.counts();
    const outcomes = await Promise.allSettled([
      send(service, sender, receiver, giftId), send(service, sender, receiver, giftId),
    ]);
    expect(outcomes.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(await wallet(sender)).toMatchObject({ coinBalance: 0 });
    expect(await wallet(receiver)).toMatchObject({ coinBalance: 70, earningsBalance: 0.66 });
    expect(await ledger.inspect(receiver)).toMatchObject({ coins: 70, recorded: 66 });
    expect(await ledger.counts()).toEqual({ events: before.events + 1, movements: before.movements + 1, earnings: before.earnings + 1 });
    expect(await mockDb.giftTransaction.count({ where: { senderId: sender, receiverId: receiver } })).toBe(1);
  }, 30000);

  test('funding port cannot be enabled outside finance CI', () => {
    const old = process.env.GITHUB_ACTIONS;
    try {
      delete process.env.GITHUB_ACTIONS;
      expect(() => new GiftService(port([]))).toThrow('disposable finance CI');
      expect(() => new GiftService()).not.toThrow();
    } finally {
      if (old === undefined) delete process.env.GITHUB_ACTIONS; else process.env.GITHUB_ACTIONS = old;
    }
  });
});
