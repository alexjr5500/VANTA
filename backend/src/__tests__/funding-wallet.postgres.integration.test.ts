/** Actual WalletService, synthetic funding evidence and disposable PostgreSQL.
 * No live provider or real settlement. */
import { PrismaClient } from '@prisma/client';
import { randomUUID, randomBytes } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { FundingLedgerPrototype } from './helpers/funding-ledger.prototype';
import { FundingLedgerLocking } from '../services/funding-ledger-locking';
import type { WalletFundingTransactionPort, FundingPayoutVerificationInput } from '../services/funding-wallet-transaction.port';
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
  const chainHash=()=> '0x'+randomBytes(32).toString('hex');
  function syntheticProof(input:FundingPayoutVerificationInput) {
    return {verified:true,txHash:input.txHash,network:input.network,chainId:56,chainName:'Synthetic BNB',
      asset:'USDT',tokenContract:'0x'+'e'.repeat(40),recipient:input.expectedRecipient,sender:input.expectedSender,
      amount:input.expectedAmountUsd,confirmations:20,blockNumber:12345,blockHash:chainHash(),verifiedAt:new Date().toISOString()};
  }
  function payoutPort():WalletFundingTransactionPort {
    return {...port(),verifyPayout:async input=>syntheticProof(input),
      recordPaidPayout:(tx,input)=>ledger.recordPaidPayoutWithinWalletTransaction(tx,input)};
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

  test('verified paid payout consumes allocation once, preserves gross/net and late dispute holds only outstanding earnings',async()=>{
    const {id,rootId,total}=await creator(),service=new WalletService(payoutPort());
    const wd=await request(service,id);
    await service.reserveWithdrawalPayout(wd.id,'synthetic-admin',true);
    const txHash=chainHash();
    const outcomes=await Promise.allSettled([
      service.processWithdrawal(wd.id,'synthetic-admin',txHash),service.processWithdrawal(wd.id,'synthetic-admin',txHash),
    ]);
    expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(await ledger.withdrawalReservation(wd.id)).toEqual({status:'PAID',gross:10000,allocated:10000});
    expect(await wallet(id)).toMatchObject({earningsBalance:total-100,totalWithdrawn:90});
    expect(await ledger.inspectLiabilities(id)).toEqual({recorded:Math.round(total*100),reserved:0,heldReserved:0,
      eligible:Math.round(total*100)-10000,heldAvailable:0,paidGross:10000,paidNet:9000,riskGross:0,riskNet:0});
    await ledger.dispute(randomUUID(),rootId);
    expect(await ledger.inspectLiabilities(id)).toMatchObject({eligible:0,heldAvailable:Math.round(total*100)-10000,
      paidGross:10000,paidNet:9000,riskGross:10000,riskNet:9000});
    expect(await wallet(id)).toMatchObject({earningsBalance:total-100,totalWithdrawn:90});
    await expect(service.cancelWithdrawal(wd.id,id)).rejects.toThrow();
    expect(blockchainTxVerifier.verifyTransaction).not.toHaveBeenCalled();
  },30000);

  test('dispute after local payout fence does not erase proof of money already sent',async()=>{
    const {id,rootId,total}=await creator(),service=new WalletService(payoutPort()),wd=await request(service,id);
    await service.reserveWithdrawalPayout(wd.id,'synthetic-admin',true);
    await ledger.dispute(randomUUID(),rootId);
    expect(await ledger.inspectLiabilities(id)).toMatchObject({reserved:10000,heldReserved:10000,paidGross:0,riskNet:0});
    // The adapter only confirms synthetic evidence of an already sent transfer.
    await service.processWithdrawal(wd.id,'synthetic-admin',chainHash());
    expect(await ledger.inspectLiabilities(id)).toMatchObject({reserved:0,heldReserved:0,heldAvailable:Math.round(total*100)-10000,
      paidGross:10000,paidNet:9000,riskGross:10000,riskNet:9000});
    expect(await wallet(id)).toMatchObject({earningsBalance:total-100,totalWithdrawn:90});
  },30000);

  test('incorrect synthetic proof and post-receipt failure leave both ledgers reserved',async()=>{
    const {id,total}=await creator(),base=payoutPort(),service=new WalletService(base),wd=await request(service,id);
    await service.reserveWithdrawalPayout(wd.id,'synthetic-admin',true);
    const bad=new WalletService({...base,verifyPayout:async input=>({...syntheticProof(input),amount:input.expectedAmountUsd+1})});
    const txHash=chainHash();
    await expect(bad.processWithdrawal(wd.id,'synthetic-admin',txHash)).rejects.toThrow('proof does not match');
    const fault=new WalletService({...base,recordPaidPayout:async(tx,input)=>{
      await base.recordPaidPayout!(tx,input);throw new Error('Synthetic payout receipt rollback');
    }});
    await expect(fault.processWithdrawal(wd.id,'synthetic-admin',txHash)).rejects.toThrow('Synthetic payout receipt rollback');
    expect(await ledger.withdrawalReservation(wd.id)).toMatchObject({status:'PAYOUT_RESERVED'});
    expect(await ledger.inspectLiabilities(id)).toMatchObject({reserved:10000,paidGross:0,paidNet:0});
    expect(await mockDb.withdrawal.findUniqueOrThrow({where:{id:wd.id}})).toMatchObject({status:'PAYOUT_RESERVED',transactionHash:null});
    expect(await wallet(id)).toMatchObject({earningsBalance:total-100,totalWithdrawn:90});
    await service.processWithdrawal(wd.id,'synthetic-admin',txHash);
    expect(await ledger.inspectLiabilities(id)).toMatchObject({reserved:0,paidGross:10000,paidNet:9000});
  },30000);

  test('duplicate confirmed transaction hash cannot settle another creator withdrawal',async()=>{
    const a=await creator(),b=await creator(),service=new WalletService(payoutPort()),hash=chainHash();
    const wa=await request(service,a.id),wb=await request(service,b.id);
    await service.reserveWithdrawalPayout(wa.id,'synthetic-admin',true);
    await service.reserveWithdrawalPayout(wb.id,'synthetic-admin',true);
    await service.processWithdrawal(wa.id,'synthetic-admin',hash);
    await expect(service.processWithdrawal(wb.id,'synthetic-admin',hash)).rejects.toThrow();
    expect(await ledger.inspectLiabilities(a.id)).toMatchObject({paidGross:10000,paidNet:9000});
    expect(await ledger.inspectLiabilities(b.id)).toMatchObject({reserved:10000,paidGross:0});
  },30000);

  test('two disputed funding sources flag the same paid payout only once; database forbids unauthenticated paid state',async()=>{
    const id=await user(),roots:string[]=[];
    let cents=0,coins=0;
    for(let i=0;i<2;i++) {
      const payer='synthetic-payer:'+randomUUID(),paid=await source(payer,'SETTLED_PURCHASE',10000,10000);
      roots.push(paid.rootId);
      const outcome=await ledger.gift(randomUUID(),payer,id,10000,[{lotId:paid.lotId,coins:10000}]);
      cents+=outcome.earningsCents;coins+=outcome.receivedCoins;
    }
    await mockDb.wallet.update({where:{userId:id},data:{coinBalance:coins,earningsBalance:cents/100,lifetimeEarnings:cents/100}});
    const service=new WalletService(payoutPort()),wd=await request(service,id);
    await service.reserveWithdrawalPayout(wd.id,'synthetic-admin',true);
    const tables=new FundingLedgerLocking(ledger.schema);
    await expect(mockDb.$executeRaw`UPDATE ${tables.table('withdrawal_reservation')} SET status='PAID' WHERE id=${wd.id}`).rejects.toThrow(/Invalid funding reservation transition/);
    await service.processWithdrawal(wd.id,'synthetic-admin',chainHash());
    for(const rootId of roots) await ledger.dispute(randomUUID(),rootId);
    const liabilities=await ledger.inspectLiabilities(id);
    expect(liabilities).toMatchObject({recorded:cents,heldAvailable:cents-10000,paidGross:10000,paidNet:9000,riskGross:10000,riskNet:9000});
    await expect(mockDb.$executeRaw`UPDATE ${tables.table('withdrawal_payout')} SET net_cents=0 WHERE withdrawal_id=${wd.id}`).rejects.toThrow(/immutable/);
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
