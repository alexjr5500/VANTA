/** Canonical VANTA Wallet monetary rules. Never duplicate these values. */
export const VANTA_COINS_PER_USD = 100;
export const MIN_COIN_PURCHASE_USD = 1;
export const MAX_COIN_PURCHASE_USD = 100_000;
export const GIFT_RECIPIENT_SHARE = 0.7;

/**
 * Creator cash earnings are a separate rule from the coin purchase value and
 * from the spendable-coin conversion above: 3 eligible gift coins earn $0.02.
 * Store/compute in integer cents. Incomplete groups of 3 coins are discarded
 * per gift transaction (round down); never accumulate fractional cents.
 */
export const CREATOR_EARNINGS_COINS_PER_STEP = 3;
export const CREATOR_EARNINGS_CENTS_PER_STEP = 2;

export function calculateCreatorEarningsCents(eligibleGiftCoins: number): number {
  const coins = Number.isSafeInteger(eligibleGiftCoins) ? Math.max(0, eligibleGiftCoins) : 0;
  return Math.floor(coins / CREATOR_EARNINGS_COINS_PER_STEP) * CREATOR_EARNINGS_CENTS_PER_STEP;
}

export function creatorEarningsCentsToUsd(cents: number): number {
  return Math.max(0, Math.trunc(cents)) / 100;
}
export const TRANSFER_FEE_RATE = 0.05;
export const WITHDRAWAL_FEE_RATE = 0.10;
export const MIN_WITHDRAWAL_AMOUNT = 10;

/**
 * PLATFORM transfer-risk controls (Phase 6). These are the absolute ceiling a
 * user-configured TransferLimit may never exceed. Users may LOWER their limits
 * for extra safety, but can never raise them past these platform-defined
 * maximums, so a compromised account cannot self-exempt from step-up OTP or
 * velocity controls. The server always computes the EFFECTIVE limit as
 * `min(userLimit, platformCap)` and enforces it inside the transfer mutation.
 */
export const PLATFORM_TRANSFER_LIMITS = Object.freeze({
  /** Maximum coins a single transfer may move (sender total, incl. fee). */
  maxPerTransfer: 10_000_000,
  /** Maximum coins a user may move in one rolling day (sender total). */
  maxDaily: 10_000_000,
  /** Absolute cap for the user-configurable per-transfer limit. */
  maxSingleTxLimit: 10_000_000,
  /** Absolute ceiling for the step-up OTP threshold. A user may LOWER the
   *  amount at which OTP is required, but never raise it above this cap. */
  maxOtpThreshold: 10_000,
  /** Floor for the step-up OTP threshold — cannot be set below this. */
  minOtpThreshold: 1_000,
} as const);

/**
 * VANTA purchase packages.
 *
 * This is the approved customer-facing purchase catalog. Keep package IDs,
 * quantities, and prices aligned with the frontend fallback.
 *
 * NOTE: Coins are NEVER awarded above the package amount. A user who buys a
 * package always receives EXACTLY `package.coinAmount` coins — there are no
 * bonus/extra/promotional coins on VANTA Coin purchases.
 */
export const VANTA_COIN_PACKAGES = [
  { id: 'pkg_starter', name: 'Starter', coins: 100, price: 1, badge: null },
  { id: 'pkg_250_coins', name: '250 Coins', coins: 250, price: 2.5, badge: null },
  { id: 'pkg_popular', name: 'Popular', coins: 500, price: 5, badge: 'MOST_POPULAR' },
  { id: 'pkg_standard', name: 'Standard', coins: 1000, price: 10, badge: null },
  { id: 'pkg_2500_coins', name: '2,500 Coins', coins: 2500, price: 25, badge: null },
  { id: 'pkg_premium', name: 'Premium', coins: 5000, price: 50, badge: null },
  { id: 'pkg_elite', name: 'Elite', coins: 10000, price: 100, badge: null },
  { id: 'pkg_ultimate', name: 'Ultimate', coins: 25000, price: 250, badge: 'BEST_VALUE' },
  { id: 'pkg_legendary', name: 'Legendary', coins: 50000, price: 500, badge: 'LIMITED_OFFER' },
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
  return Math.round((Math.max(0, coins) / VANTA_COINS_PER_USD) * 100) / 100;
}

export function calculateGiftRecipientCoins(giftCoinValue: number): number {
  return Math.floor(Math.max(0, giftCoinValue) * GIFT_RECIPIENT_SHARE);
}

export function calculateTransferFee(coins: number): number {
  return Math.ceil(Math.max(0, coins) * TRANSFER_FEE_RATE);
}
