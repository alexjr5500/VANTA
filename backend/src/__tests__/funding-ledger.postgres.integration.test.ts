/** Synthetic PostgreSQL acceptance for the isolated funding ledger prototype. */
import { randomUUID } from 'node:crypto';
import { FundingLedgerPrototype } from './helpers/funding-ledger.prototype';
import type { FundingKind } from '../services/funding-allocation.model';

const url = process.env.VANTA_CI_FINANCE_DATABASE_URL;
const suite = url ? describe : describe.skip;
suite('persistent funding ledger prototype (disposable PostgreSQL)', () => {
  let ledger: FundingLedgerPrototype;
  beforeAll(async () => {
    ledger = new FundingLedgerPrototype(url!);
    await ledger.open();
  }, 30000);
  afterAll(async () => { if (ledger) await ledger.close(); }, 30000);

  async function seed(kind: FundingKind = 'SETTLED_PURCHASE', coins = 105, backing = 105, settlement?: string) {
    const id = randomUUID();
    const rootId = 'r:' + id, lotId = 'l:' + id, owner = 'u:' + id;
    await ledger.seed({ id: rootId, kind, disputed: false }, {
      id: lotId, rootId, ownerId: owner, coins, backingCents: backing,
    }, kind === 'SETTLED_PURCHASE' ? (settlement ?? 'provider:' + id) : null);
    return { rootId, lotId, owner };
  }
  const recipient = () => 'recipient:' + randomUUID();
  const event = () => 'event:' + randomUUID();
  const allocation = (lotId: string, child: string) => ({ lotId, receiverCoins: 100, feeCoins: 5, recipientLotId: child });
  const resultsOk = (results: PromiseSettledResult<unknown>[]) => results.filter(r => r.status === 'fulfilled').length;

  test('same event retried concurrently consumes one lot and records one movement', async () => {
    const source = await seed(), receiver = recipient(), id = event(), child = 'child:' + id;
    const a = [allocation(source.lotId, child)];
    const before = await ledger.counts();
    const results = await Promise.all([ledger.transfer(id, source.owner, receiver, 100, a), ledger.transfer(id, source.owner, receiver, 100, a)]);
    expect(results[0]).toEqual(results[1]);
    expect(results[0]).toEqual({ receivedCoins: 100, earningsCents: 0, retiredBackingCents: 5 });
    expect(await ledger.inspect(source.owner)).toMatchObject({ coins: 0, backing: 0 });
    expect(await ledger.inspect(receiver)).toMatchObject({ coins: 100, backing: 100 });
    expect(await ledger.counts()).toEqual({ ...before, events: before.events + 1, movements: before.movements + 1 });
    await expect(ledger.transfer(id, source.owner, recipient(), 100, a)).rejects.toThrow('conflicts');
  }, 30000);

  test('independent simultaneous spends cannot duplicate source cash', async () => {
    const source = await seed(), a = recipient(), b = recipient();
    const before = await ledger.counts();
    const results = await Promise.allSettled([
      ledger.transfer(event(), source.owner, a, 100, [allocation(source.lotId, event())]),
      ledger.transfer(event(), source.owner, b, 100, [allocation(source.lotId, event())]),
    ]);
    expect(resultsOk(results)).toBe(1);
    const [first, second] = await Promise.all([ledger.inspect(a), ledger.inspect(b)]);
    expect(first.coins + second.coins).toBe(100);
    expect(first.backing + second.backing).toBe(100);
    expect(await ledger.inspect(source.owner)).toMatchObject({ coins: 0, backing: 0 });
    expect(await ledger.counts()).toEqual({ ...before, events: before.events + 1, movements: before.movements + 1 });
  }, 30000);

  test('a historical child ID collision rolls back source debit and event creation', async () => {
    const source = await seed(), collision = await seed(), receiver = recipient(), id = event();
    const before = await ledger.counts();
    // The conflicting ID belongs to a different owner, so the DB unique
    // constraint, not the in-memory sender lot list, rejects the insert.
    await expect(ledger.transfer(id, source.owner, receiver, 100, [allocation(source.lotId, collision.lotId)])).rejects.toThrow();
    expect(await ledger.counts()).toEqual(before);
    expect(await ledger.inspect(source.owner)).toMatchObject({ coins: 105, backing: 105 });
    expect(await ledger.inspect(receiver)).toMatchObject({ coins: 0, backing: 0 });
    await expect(ledger.transfer(id, source.owner, receiver, 100, [allocation(source.lotId, event())])).resolves.toMatchObject({ receivedCoins: 100 });
  }, 30000);

  test('duplicate provider settlement reference cannot create a second root', async () => {
    const ref = 'settlement:' + randomUUID();
    await seed('SETTLED_PURCHASE', 105, 105, ref);
    await expect(seed('SETTLED_PURCHASE', 105, 105, ref)).rejects.toThrow();
  }, 30000);

  test('gift liabilities are credited once, recycled coins cannot create new cash, and disputes hold descendants', async () => {
    const source = await seed('SETTLED_PURCHASE', 100, 100), creator = recipient(), supporter = recipient(), gift = event();
    const before = await ledger.counts();
    const first = await Promise.all([
      ledger.gift(gift, source.owner, creator, 100, [{ lotId: source.lotId, coins: 100 }]),
      ledger.gift(gift, source.owner, creator, 100, [{ lotId: source.lotId, coins: 100 }]),
    ]);
    expect(first).toEqual([
      { receivedCoins: 70, earningsCents: 66, retiredBackingCents: 100 },
      { receivedCoins: 70, earningsCents: 66, retiredBackingCents: 100 },
    ]);
    expect(await ledger.counts()).toEqual({ events: before.events + 1, movements: before.movements + 1, earnings: before.earnings + 1 });
    expect(await ledger.inspect(creator)).toEqual({ coins: 70, backing: 0, recorded: 66, held: 0 });
    const recycled = event();
    expect(await ledger.gift(recycled, creator, supporter, 70, [{ lotId: 'gift-lot:' + gift, coins: 70 }])).toMatchObject({ earningsCents: 0, receivedCoins: 49 });
    expect(await ledger.inspect(supporter)).toEqual({ coins: 49, backing: 0, recorded: 0, held: 0 });
    await ledger.dispute(event(), source.rootId);
    expect(await ledger.inspect(creator)).toMatchObject({ recorded: 66, held: 66 });
    // Even a twice-recycled descendant is fenced by the original dispute.
    await expect(ledger.gift(event(), supporter, creator, 10, [{ lotId: 'gift-lot:' + recycled, coins: 10 }])).rejects.toThrow('disputed');
    expect(await ledger.inspect(supporter)).toMatchObject({ coins: 49 });
  }, 30000);

  test('promotional and unknown historical liabilities remain coin-only without reclassification', async () => {
    for (const kind of ['PROMOTIONAL','LEGACY_UNKNOWN'] as const) {
      const source = await seed(kind, 100, 0), creator = recipient();
      expect(await ledger.gift(event(), source.owner, creator, 100, [{ lotId: source.lotId, coins: 100 }])).toEqual({
        receivedCoins: 70, earningsCents: 0, retiredBackingCents: 0,
      });
      expect(await ledger.inspect(creator)).toMatchObject({ coins: 70, recorded: 0, held: 0 });
    }
  }, 30000);

  test('a dispute racing a gift either prevents the spend or holds the committed earning', async () => {
    const source = await seed('SETTLED_PURCHASE', 100, 100), creator = recipient();
    const [gift, dispute] = await Promise.allSettled([
      ledger.gift(event(), source.owner, creator, 100, [{ lotId: source.lotId, coins: 100 }]),
      ledger.dispute(event(), source.rootId),
    ]);
    expect(dispute.status).toBe('fulfilled');
    const result = await ledger.inspect(creator);
    expect(result.recorded - result.held).toBe(0);
    expect(result.recorded).toBe(gift.status === 'fulfilled' ? 66 : 0);
    expect(await ledger.inspect(source.owner)).toMatchObject({ coins: gift.status === 'fulfilled' ? 0 : 100 });
  }, 30000);

  test('mixed-source gifting only credits purchase-backed allocation after a transfer', async () => {
    const purchase = await seed(), promo = await seed('PROMOTIONAL', 105, 0);
    const spender = recipient(), creator = recipient(), paidChild = event(), promoChild = event();
    await ledger.transfer(event(), purchase.owner, spender, 100, [allocation(purchase.lotId, paidChild)]);
    await ledger.transfer(event(), promo.owner, spender, 100, [allocation(promo.lotId, promoChild)]);
    const result = await ledger.gift(event(), spender, creator, 100, [
      { lotId: paidChild, coins: 32 }, { lotId: promoChild, coins: 68 },
    ]);
    expect(result).toEqual({ receivedCoins: 70, earningsCents: 20, retiredBackingCents: 32 });
    expect(await ledger.inspect(spender)).toMatchObject({ coins: 100, backing: 68 });
    expect(await ledger.inspect(creator)).toMatchObject({ coins: 70, backing: 0, recorded: 20, held: 0 });
    await ledger.dispute(event(), purchase.rootId);
    expect(await ledger.inspect(creator)).toMatchObject({ recorded: 20, held: 20 });
  }, 30000);
});
