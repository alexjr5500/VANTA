/** Real Prisma/PostgreSQL withdrawal service tests. Synthetic balances only. */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
let mockDb: PrismaClient;
jest.mock('../prisma', () => ({ get prisma() { return mockDb; } }));
jest.mock('../services/notification.service', () => ({ notificationService: { createNotification: jest.fn().mockResolvedValue({}), notifyWithdrawalStatus: jest.fn() } }));
jest.mock('../services/blockchain-verifier.service', () => ({ blockchainTxVerifier: { verifyTransaction: jest.fn() } }));
jest.mock('../services/email.service', () => ({ emailService: {} }));
import { WalletService } from '../services/wallet.service';
import { blockchainTxVerifier } from '../services/blockchain-verifier.service';

const url = process.env.VANTA_CI_FINANCE_DATABASE_URL;
const suite = url ? describe : describe.skip;
suite('withdrawal service on disposable PostgreSQL', () => {
  const service = new WalletService();
  const address = '0x' + 'a'.repeat(40);
  const ids: string[] = [];
  const oldPause = process.env.VANTA_MONETIZATION_PAUSED;
  const oldSender = process.env.VANTA_USDT_WITHDRAWAL_SENDER_ADDRESS;
  beforeAll(() => {
    const parsed = new URL(url!);
    if (parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/vanta_live_ci' ||
        process.env.DATABASE_URL !== url || process.env.NODE_ENV !== 'test' ||
        process.env.GITHUB_ACTIONS !== 'true') throw new Error('Disposable finance CI database required');
    mockDb = new PrismaClient({ datasources: { db: { url: url! } } });
    process.env.VANTA_MONETIZATION_PAUSED = 'false';
    process.env.VANTA_USDT_WITHDRAWAL_SENDER_ADDRESS = '0x' + 'c'.repeat(40);
  });
  afterAll(async () => {
    try {
      if (mockDb) {
        await mockDb.walletReconciliationLog.deleteMany({ where: { userId: { in: ids } } });
        await mockDb.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      if (mockDb) await mockDb.$disconnect();
      if (oldPause === undefined) delete process.env.VANTA_MONETIZATION_PAUSED; else process.env.VANTA_MONETIZATION_PAUSED = oldPause;
      if (oldSender === undefined) delete process.env.VANTA_USDT_WITHDRAWAL_SENDER_ADDRESS; else process.env.VANTA_USDT_WITHDRAWAL_SENDER_ADDRESS = oldSender;
    }
  });
  async function seed() {
    const userId = 'finance-ci-' + randomUUID();
    ids.push(userId);
    await mockDb.user.create({ data: { id: userId, username: userId, dateOfBirth: new Date('1990-01-01') } });
    const wallet = await mockDb.wallet.create({ data: { userId, earningsBalance: 200, lifetimeEarnings: 200 } });
    await mockDb.walletPIN.create({ data: { walletId: wallet.id, pinHash: await bcrypt.hash('1234', 4) } });
    await mockDb.walletTransaction.create({ data: { userId, walletId: wallet.id, type: 'CREATOR_EARNING', currency: 'USD', amount: 200, balanceBefore: 0, balance: 200 } });
    return userId;
  }
  const request = (id: string) => service.requestWithdrawal(id, 100, address, '1234');
  const wallet = (id: string) => mockDb.wallet.findUniqueOrThrow({ where: { userId: id } });
  const ledger = (reference: string) => mockDb.walletTransaction.findMany({ where: { reference, type: 'WITHDRAWAL' } });
  const successful = (results: PromiseSettledResult<unknown>[]) => results.filter(r => r.status === 'fulfilled').length;
  test('concurrent requests reserve earnings once and concurrent cancellation refunds once', async () => {
    const id = await seed();
    expect(successful(await Promise.allSettled([request(id), request(id)]))).toBe(1);
    const rows = await mockDb.withdrawal.findMany({ where: { userId: id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('PENDING');
    expect(await wallet(id)).toMatchObject({ earningsBalance: 100, totalWithdrawn: 90 });
    expect(await ledger(rows[0].id)).toHaveLength(1);
    expect((await service.reconcileWallet(id)).earningsStatus).toBe('MATCH');
    expect(successful(await Promise.allSettled([service.cancelWithdrawal(rows[0].id, id), service.cancelWithdrawal(rows[0].id, id)]))).toBe(1);
    expect(await wallet(id)).toMatchObject({ earningsBalance: 200, totalWithdrawn: 0 });
    expect(await ledger(rows[0].id)).toEqual([expect.objectContaining({ status: 'CANCELLED' })]);
    expect((await service.reconcileWallet(id)).earningsStatus).toBe('MATCH');
  }, 30000);
  test('reservation and cancellation race has one winner and consistent ledger', async () => {
    const id = await seed();
    const wd = await request(id);
    expect(successful(await Promise.allSettled([service.reserveWithdrawalPayout(wd.id, 'synthetic-admin', true), service.cancelWithdrawal(wd.id, id)]))).toBe(1);
    const row = await mockDb.withdrawal.findUniqueOrThrow({ where: { id: wd.id } });
    const reserved = row.status === 'PAYOUT_RESERVED';
    expect(['PAYOUT_RESERVED', 'CANCELLED']).toContain(row.status);
    expect(await wallet(id)).toMatchObject({ earningsBalance: reserved ? 100 : 200, totalWithdrawn: reserved ? 90 : 0 });
    expect(await ledger(wd.id)).toEqual([expect.objectContaining({ status: reserved ? 'PENDING' : 'CANCELLED' })]);
    expect((await service.reconcileWallet(id)).earningsStatus).toBe('MATCH');
    expect(blockchainTxVerifier.verifyTransaction).not.toHaveBeenCalled();
  }, 30000);
  test('duplicate ledger evidence rolls back cancellation and reservation', async () => {
    const id = await seed();
    const wd = await request(id);
    const w = await wallet(id);
    await mockDb.walletTransaction.create({ data: { userId: id, walletId: w.id, type: 'WITHDRAWAL', currency: 'USD', reference: wd.id, amount: 100, fee: 10, status: 'PENDING', balanceBefore: 200, balance: 100 } });
    await expect(service.cancelWithdrawal(wd.id, id)).rejects.toThrow('Pending withdrawal ledger entry is missing or already processed');
    await expect(service.reserveWithdrawalPayout(wd.id, 'synthetic-admin', true)).rejects.toThrow('Exact pending withdrawal ledger entry is missing');
    expect(await mockDb.withdrawal.findUniqueOrThrow({ where: { id: wd.id } })).toMatchObject({ status: 'PENDING', processedBy: null });
    expect(await wallet(id)).toMatchObject({ earningsBalance: 100, totalWithdrawn: 90 });
    expect((await ledger(wd.id)).map(t => t.status)).toEqual(['PENDING', 'PENDING']);
    expect(await mockDb.walletAuditLog.count({ where: { userId: id, action: { in: ['WITHDRAWAL_CANCELLED', 'WITHDRAWAL_PAYOUT_RESERVED'] } } })).toBe(0);
  }, 30000);
});
