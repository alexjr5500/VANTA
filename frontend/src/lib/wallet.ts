export const VANTA_COINS_PER_USD = 100;
export const TRANSFER_FEE_RATE = 0.05;

/**
 * Share of a gift's coin value credited to the receiver.
 * Mirrors the backend rule (GIFT_RECIPIENT_SHARE) so the UI can accurately
 * communicate value: a 10-coin gift credits the receiver 7 coins.
 */
export const GIFT_RECIPIENT_SHARE = 0.7;

/** Coins the receiver actually gets for a gift priced at `price` coins. */
export function giftRecipientCoins(price: number): number {
  return Math.floor(Math.max(0, Number(price) || 0) * GIFT_RECIPIENT_SHARE);
}


export const VANTA_COIN_PACKAGES = [
  { id: 'pkg_starter', name: 'Starter', coins: 100, price: 1, badge: null },
  { id: 'pkg_250_coins', name: '250 Coins', coins: 250, price: 2.5, badge: null },
  { id: 'pkg_popular', name: 'Popular', coins: 500, price: 5, badge: 'MOST_POPULAR' },
  { id: 'pkg_standard', name: 'Standard', coins: 1000, price: 10, badge: null },
  { id: 'pkg_2500_coins', name: '2,500 Coins', coins: 2500, price: 25, badge: null },
  { id: 'pkg_premium', name: 'Premium', coins: 5000, price: 50, badge: null },
  { id: 'pkg_elite', name: 'Elite', coins: 10000, price: 100, badge: null },
  { id: 'pkg_ultimate', name: 'Ultimate', coins: 25000, price: 250, badge: 'BEST_VALUE' },
  { id: 'pkg_legendary', name: 'Legendary', coins: 50000, price: 500, badge: null },
  { id: 'pkg_1000', name: 'Signature', coins: 100000, price: 1000, badge: null },
  { id: 'pkg_2500', name: 'Reserve', coins: 250000, price: 2500, badge: null },
  { id: 'pkg_5000', name: 'Prestige', coins: 500000, price: 5000, badge: null },
  { id: 'pkg_10000', name: 'Obsidian', coins: 1000000, price: 10000, badge: null },
  { id: 'pkg_25000', name: 'Private', coins: 2500000, price: 25000, badge: null },
  { id: 'pkg_50000', name: 'Sovereign', coins: 5000000, price: 50000, badge: null },
  { id: 'pkg_75000', name: 'Imperial', coins: 7500000, price: 75000, badge: null },
  { id: 'pkg_100000', name: 'Founder', coins: 10000000, price: 100000, badge: 'BEST_VALUE' },
] as const;

export function coinsToUsd(coins: number): number {
  return Math.round((Math.max(0, Number(coins) || 0) / VANTA_COINS_PER_USD) * 100) / 100;
}

export function formatUsdFromCoins(coins: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(coinsToUsd(coins));
}

export function calculateTransferFee(coins: number): number {
  return Math.ceil(Math.max(0, Number(coins) || 0) * TRANSFER_FEE_RATE);
}

/**
 * Compact coin formatter for tight mobile surfaces.
 * Small values render in full (e.g. 12,450); large values compress
 * (e.g. 1.2M, 10M) so oversized balances never break the phone layout.
 */
export function formatCoinsCompact(coins: number): string {
  const n = Math.max(0, Number(coins) || 0);
  if (n < 1_000_000) return n.toLocaleString();
  return new Intl.NumberFormat('en-US', {
    notation: 'compact', maximumFractionDigits: 1,
  }).format(n);
}



/** Highest whole-coin transfer that still leaves enough to pay its fee. */
export function maxTransferableCoins(balance: number): number {
  if (!Number.isSafeInteger(balance) || balance <= 0) return 0;
  let low = 0;
  let high = balance;
  while (low < high) {
    const middle = low + Math.ceil((high - low) / 2);
    if (middle + calculateTransferFee(middle) <= balance) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Fail closed on malformed wallet data. Older backends expose lockedCoins
 * but not availableCoins; never substitute the raw total for spendable coins. */
export function resolveWalletSpendable(wallet: { coinBalance?: unknown; lockedCoins?: unknown; availableCoins?: unknown } | null | undefined): number | null {
  const total = wallet?.coinBalance;
  const locked = wallet?.lockedCoins;
  if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 ||
      typeof locked !== 'number' || !Number.isSafeInteger(locked) || locked < 0) return null;
  const calculated = Math.max(0, total - locked);
  if (wallet?.availableCoins !== undefined && wallet.availableCoins !== calculated) return null;
  return calculated;
}

export type WalletTransferLimits = { dailyLimit: number; singleTxLimit: number; dailyRemaining: number };
export function transferDeductionBudget(spendable: number, limits?: WalletTransferLimits | null): number {
  if (!Number.isSafeInteger(spendable) || spendable < 0) return 0;
  if (!limits) return 0;
  if (![limits.dailyLimit, limits.singleTxLimit, limits.dailyRemaining].every(n => Number.isSafeInteger(n) && n >= 0)) return 0;
  return Math.min(spendable, limits.dailyLimit, limits.singleTxLimit, limits.dailyRemaining);
}
