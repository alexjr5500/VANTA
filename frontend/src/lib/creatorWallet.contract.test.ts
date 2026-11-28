import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const earnings = readFileSync(new URL('../app/creator/earnings/page.tsx', import.meta.url), 'utf8');
const creator = readFileSync(new URL('../../../backend/src/services/creator.service.ts', import.meta.url), 'utf8');

describe('creator wallet integration contracts', () => {
  it('prefers the wallet balance even when the legacy user balance is zero', () => {
    expect(creator).toContain('coins: user.wallet?.coinBalance ?? user.coins ?? 0');
  });
  it('uses authenticated, uncached wallet requests and separates errors from empty history', () => {
    expect(earnings).toContain("'/api/wallets/balance', token, { skipCache: true }");
    expect(earnings).toContain('Array.isArray(txData?.transactions)');
    expect(earnings).toContain('Array.isArray(giftData?.receivedGifts)');
    expect(earnings).not.toContain("from '@/lib/walletApi'");
    expect(earnings).toContain('version !== requestVersion.current');
    expect(earnings).toContain('setError(');
  });
  it('keeps balance, earnings, ledger currencies and gift anonymity distinct', () => {
    expect(earnings).toContain('fmtCurrency(wallet.lifetimeEarnings)');
    expect(earnings).toContain('fmtCurrency(wallet.earningsBalance)');
    expect(earnings).toContain('wallet.coinBalance.toLocaleString()');
    expect(earnings).toContain('tx.displayAmount < 0');
    expect(earnings).toContain("tx.currency === 'USD'");
    expect(earnings).toContain('setGiftHistory(giftData.receivedGifts)');
    expect(earnings).toContain('g.isAnon ?');
  });
});
