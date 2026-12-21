/** Actual WalletService, synthetic funding evidence and disposable PostgreSQL.
 * No live provider or real settlement. */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { FundingLedgerPrototype } from './helpers/funding-ledger.prototype';
import type { WalletFundingTransactionPort } from '../services/funding-wallet-transaction.port';
import type { TransferFundingAllocation } from '../services/funding-provenance.model';
import type { FundingKind } from '../services/funding-allocation.model';
let mockDb: PrismaClient;
jest.mock('../prisma', () => ({ get prisma() { return mockDb; } }));
jest.mock('../services/notification.service', () => ({
  notificationService: { createNotification: jest.fn().mockResolvedValue({}) },
}));
jest.mock('../services/blockchain-verifier.service', () => ({ blockchainTxVerifier: { verifyTransaction: jest.fn() } }));
jest.mock('../services/email.service', () => ({ emailService: {} }));
import { WalletService } from '../services/wallet.service';
import { blockchainTxVerifier } from '../services/blockchain-verifier.service';

const url = process.env.VANTA_CI_FINANCE_DATABASE_URL;
const suite = url ? describe : describe.skip;
suite('WalletService funding transaction boundary (disposable PostgreSQL)', () => {
  let ledger: FundingLedgerPrototype;
  const users: string[] = [];
  const oldPause = process.env.VANTA_MONETIZATION_PAUSED, oldSender = process.env.VANTA_USDT_WITHDRAWAL_SENDER_ADDRESS;
  beforeAll(async () => {
    ledger = new FundingLedgerPrototype(url!);
    mockDb = new PrismaClient({ datasources: { db: { url: url! } } });
    await ledger.open();
    process.env.VANTA_MONETIZATION_PAUSED = 'false';
    process.env.VANTA_USDT_WITHDRAWAL_SENDER_ADDRESS = '0x' + 'c'.repeat(40);
  }, 30000);
  afterAll(async () => {
    try {
      if (mockDb) {
        await mockDb.walletReconciliationLog.deleteMany({ where: { userId: { in: users } } });
        await mockDb.user.deleteMany({ where: { id: { in: users } } });
      }
    } finally {
      try { if (ledger) await ledger.close(); }
      finally {
        if (mockDb) await mockDb.$disconnect();
        if (oldPause === undefined) delete process.env.VANTA_MONETIZATION_PAUSED;
        else process.env.VANTA_MONETIZATION_PAUSED = oldPause;
        if (oldSender === undefined) delete process.env.VANTA_USDT_WITHDRAWAL_SENDER_ADDRESS;
        else process.env.VANTA_USDT_WITHDRAWAL_SENDER_ADDRESS = oldSender;
      }
    }
  }, 30000);
  async function user(coins = 0, earnings = 0) {
    const id = 'funded-wallet-ci-' + randomUUID();
    users.push(id);
    await mockDb.user.create({ data: { id, username: id, dateOfBirth: new Date('1990-01-01') } });
    const w = await mockDb.wallet.create({ data: { userId: id, coinBalance: coins, earningsBalance: earnings, lifetimeEarnings: earnings } });
    await mockDb.walletPIN.create({ data: { walletId: w.id, pinHash: await bcrypt.hash('1234', 4) } });
    return id;
  }
  async function source(ownerId: string, kind: FundingKind, coins: number, backingCents: number) {
    const rootId = 'root:' + randomUUID(), lotId = 'lot:' + randomUUID();
    await ledger.seed({ id: rootId, kind, disputed: false }, { id: lotId, rootId, ownerId, coins, backingCents },
      kind === 'SETTLED_PURCHASE' ? 'settled-test:' + randomUUID() : null);
    return { rootId, lotId };
  }
  function port(allocations: readonly TransferFundingAllocation[] = []): WalletFundingTransactionPort {
    return {
      applyTransfer: (tx, input) => ledger.applyTransferWithinWalletTransaction(tx,input,allocations),
      reserveWithdrawal: (tx,input) => ledger.reserveWithdrawalWithinWalletTransaction(tx,input),
      fencePayout: (tx,input) => ledger.fencePayoutWithinWalletTransaction(tx,input),
      releaseWithdrawal: (tx,input) => ledger.releaseWithdrawalWithinWalletTransaction(tx,input),
    };
  }
  const wallet = (userId: string) => mockDb.wallet.findUniqueOrThrow({ where: { userId } });
  const send = (s: WalletService, from: string, to: string, req = randomUUID()) =>
    s.transferCoins(from,to,100,undefined,undefined,undefined,undefined,req,undefined,undefined,'1234');
  const request = (s: WalletService, owner: string) => s.requestWithdrawal(owner,100,'0x'+'a'.repeat(40),'1234');
  const allocation = (lotId: string, receiverCoins = 100, feeCoins = 5) =>
    ({ lotId,receiverCoins,feeCoins,recipientLotId: 'child:' + randomUUID() });

  test('paid and promotional transfer preserves exact fee, backing and both wallet entries', async () => {
    const from = await user(105), to = await user();
    const paid = await source(from,'SETTLED_PURCHASE',55,55), promo = await source(from,'PROMOTIONAL',50,0);
    const paidChild = allocation(paid.lotId,50,5), promoChild = allocation(promo.lotId,50,0);
    const service = new WalletService(port([paidChild,promoChild]));
    await send(service,from,to);
    expect(await wallet(from)).toMatchObject({ coinBalance: 0 });
    expect(await wallet(to)).toMatchObject({ coinBalance: 100, earningsBalance: 0 });
    expect(await ledger.inspect(from)).toMatchObject({ coins: 0, backing: 0 });
    expect(await ledger.inspect(to)).toMatchObject({ coins: 100, backing: 50, recorded: 0 });
    const [transfer] = await mockDb.coinTransfer.findMany({ where: { senderId: from } });
    expect(transfer).toMatchObject({ amount: 100, fee: 5, netAmount: 100 });
    expect(await mockDb.walletTransaction.findMany({ where: { reference: transfer.id } })).toHaveLength(2);
    await ledger.dispute(randomUUID(),paid.rootId);
    // A descendant retains its root; an attempted spend of the disputed lot fails.
    await expect(ledger.gift(randomUUID(),to,from,50,[{lotId:paidChild.recipientLotId,coins:50}])).rejects.toThrow('disputed');
  },30000);

  test('competing requests cannot spend one funded balance twice', async () => {
    const from = await user(105), a = await user(), b = await user();
    const paid = await source(from,'SETTLED_PURCHASE',105,105);
    const before = await ledger.counts();
    const results = await Promise.allSettled([
      send(new WalletService(port([allocation(paid.lotId)])),from,a),
      send(new WalletService(port([allocation(paid.lotId)])),from,b),
    ]);
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(await wallet(from)).toMatchObject({coinBalance:0});
    expect((await wallet(a)).coinBalance+(await wallet(b)).coinBalance).toBe(100);
    expect(await ledger.counts()).toMatchObject({events:before.events+1,movements:before.movements+1});
    expect(await mockDb.coinTransfer.count({where:{senderId:from}})).toBe(1);
  },30000);

  test('duplicate request returns existing transfer when balance remains available', async () => {
    const from = await user(210), to = await user();
    const paid = await source(from,'SETTLED_PURCHASE',210,210);
    const service = new WalletService(port([allocation(paid.lotId)])), req = randomUUID();
    const before = await ledger.counts();
    await send(service,from,to,req);
    expect(await send(service,from,to,req)).toMatchObject({replayed:true});
    expect(await wallet(from)).toMatchObject({coinBalance:105});
    expect(await wallet(to)).toMatchObject({coinBalance:100});
    expect(await ledger.counts()).toMatchObject({events:before.events+1,movements:before.movements+1});
  },30000);

  test('inventory mismatch and failure after funding writes roll back both actual wallets', async () => {
    const from=await user(105), to=await user();
    const paid=await source(from,'SETTLED_PURCHASE',105,105);
    const base=port([allocation(paid.lotId)]), before=await ledger.counts();
    const fault=new WalletService({...base,applyTransfer:async(tx,input)=>{
      await base.applyTransfer(tx,input); throw new Error('Synthetic fault after funding movement');
    }});
    await expect(send(fault,from,to)).rejects.toThrow('Synthetic fault');
    expect(await ledger.counts()).toEqual(before);
    expect(await ledger.inspect(from)).toMatchObject({coins:105,backing:105});
    expect(await mockDb.coinTransfer.count({where:{senderId:from}})).toBe(0);
    expect(await mockDb.walletTransaction.count({where:{userId:{in:[from,to]}}})).toBe(0);
    expect(await wallet(from)).toMatchObject({coinBalance:105});
    expect(await wallet(to)).toMatchObject({coinBalance:0});
    const unknown=await user(105);
    await expect(send(new WalletService(port()),unknown,to)).rejects.toThrow('inventory does not match');
    expect(await wallet(unknown)).toMatchObject({coinBalance:105});
  },30000);

  // Synthetic earning fixtures are created through the actual prototype gift
  // path; the real WalletService consumes the matching legacy balance. Its
  // real GiftService transaction boundary is separately tested.
  async function creator() {
    const id = await user(), payer = 'synthetic-payer:' + randomUUID();
    const paid = await source(payer,'SETTLED_PURCHASE',20000,20000);
    const result = await ledger.gift(randomUUID(),payer,id,20000,[{lotId:paid.lotId,coins:20000}]);
    const total = result.earningsCents/100;
    expect(total).toBeGreaterThanOrEqual(100);
    await mockDb.wallet.update({where:{userId:id},data:{coinBalance:result.receivedCoins,earningsBalance:total,lifetimeEarnings:total}});
    return {id,rootId:paid.rootId,total};
  }
  test('gross withdrawal reservation and concurrent cancellation release exactly once', async () => {
    const {id,total} = await creator(), service = new WalletService(port());
    const requests = await Promise.allSettled([request(service,id),request(service,id)]);
    expect(requests.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    const [wd] = await mockDb.withdrawal.findMany({where:{userId:id}});
    expect(await ledger.withdrawalReservation(wd.id)).toEqual({status:'RESERVED',gross:10000,allocated:10000});
    expect(await wallet(id)).toMatchObject({earningsBalance:total-100,totalWithdrawn:90});
    const cancelled = await Promise.allSettled([service.cancelWithdrawal(wd.id,id),service.cancelWithdrawal(wd.id,id)]);
    expect(cancelled.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(await ledger.withdrawalReservation(wd.id)).toMatchObject({status:'RELEASED'});
    expect(await wallet(id)).toMatchObject({earningsBalance:total,totalWithdrawn:0});
    const next=await request(service,id);
    expect(await ledger.withdrawalReservation(next.id)).toMatchObject({status:'RESERVED',gross:10000});
    await service.rejectWithdrawal(next.id,'synthetic-admin','Synthetic review');
    expect(await ledger.withdrawalReservation(next.id)).toMatchObject({status:'RELEASED'});
    expect(await wallet(id)).toMatchObject({earningsBalance:total});
  },30000);

  test('unknown historical earnings remain intact and disputed backing cannot reserve', async () => {
    const unknown=await user(0,200), service=new WalletService(port());
    await expect(request(service,unknown)).rejects.toThrow('earnings do not match');
    expect(await wallet(unknown)).toMatchObject({earningsBalance:200,totalWithdrawn:0});
    expect(await mockDb.withdrawal.count({where:{userId:unknown}})).toBe(0);
    const {id,rootId,total}=await creator();
    await ledger.dispute(randomUUID(),rootId);
    await expect(request(service,id)).rejects.toThrow('Insufficient undisputed funded earnings');
    expect(await wallet(id)).toMatchObject({earningsBalance:total,totalWithdrawn:0});
    expect(await mockDb.withdrawal.count({where:{userId:id}})).toBe(0);
  },30000);

  test('late dispute fences payout reservation; cancellation does not erase hold', async () => {
    const {id,rootId,total}=await creator(),service=new WalletService(port());
    const wd=await request(service,id);
    await ledger.dispute(randomUUID(),rootId);
    await expect(service.reserveWithdrawalPayout(wd.id,'synthetic-admin',true)).rejects.toThrow('funding is disputed');
    expect(await ledger.withdrawalReservation(wd.id)).toMatchObject({status:'RESERVED'});
    expect(await mockDb.withdrawal.findUniqueOrThrow({where:{id:wd.id}})).toMatchObject({status:'PENDING'});
    await service.cancelWithdrawal(wd.id,id);
    expect(await wallet(id)).toMatchObject({earningsBalance:total});
    expect(await ledger.inspect(id)).toMatchObject({held:Math.round(total*100)});
    await expect(request(service,id)).rejects.toThrow('Insufficient undisputed funded earnings');
    expect(blockchainTxVerifier.verifyTransaction).not.toHaveBeenCalled();
  },30000);

  test('payout reservation is local only, a competing refund cannot release it and settlement is disabled', async () => {
    const {id,total}=await creator(),service=new WalletService(port());
    const wd=await request(service,id);
    await service.reserveWithdrawalPayout(wd.id,'synthetic-admin',true);
    expect(await ledger.withdrawalReservation(wd.id)).toMatchObject({status:'PAYOUT_RESERVED'});
    await expect(service.cancelWithdrawal(wd.id,id)).rejects.toThrow();
    await expect(service.processWithdrawal(wd.id,'synthetic-admin','0x'+'d'.repeat(64))).rejects.toThrow('cannot settle a payout');
    expect(await wallet(id)).toMatchObject({earningsBalance:total-100,totalWithdrawn:90});
    expect(blockchainTxVerifier.verifyTransaction).not.toHaveBeenCalled();
  },30000);

  test('withdrawal adapter failure after allocation rolls back the real withdrawal and releases no cash', async () => {
    const {id,total}=await creator(),base=port();
    let reservationId = '';
    const service=new WalletService({...base,reserveWithdrawal:async(tx,input)=>{
      reservationId=input.withdrawalId; await base.reserveWithdrawal(tx,input); throw new Error('Synthetic reservation fault');
    }});
    await expect(request(service,id)).rejects.toThrow('Synthetic reservation fault');
    expect(reservationId).not.toBe('');
    expect(await ledger.withdrawalReservation(reservationId)).toBeNull();
    expect(await mockDb.withdrawal.count({where:{userId:id}})).toBe(0);
    expect(await wallet(id)).toMatchObject({earningsBalance:total,totalWithdrawn:0});
    expect(await mockDb.walletTransaction.count({where:{userId:id,type:'WITHDRAWAL'}})).toBe(0);
  },30000);

  test('wallet funding adapter refuses construction outside disposable test database context', () => {
    const prior=process.env.GITHUB_ACTIONS;
    try {
      process.env.GITHUB_ACTIONS='false';
      expect(()=>new WalletService(port())).toThrow('disposable finance CI');
      expect(()=>new WalletService()).not.toThrow();
    } finally {
      if(prior===undefined) delete process.env.GITHUB_ACTIONS; else process.env.GITHUB_ACTIONS=prior;
    }
  });
});
