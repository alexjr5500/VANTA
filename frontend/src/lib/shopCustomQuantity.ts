export const SHOP_CUSTOM_COINS_MIN = 30_000;
export const SHOP_CUSTOM_COINS_MAX = 1_000_000;
export function isShopCustomCoinInput(input: string): boolean {
  const value = Number(input);
  return /^\d+$/.test(input) && Number.isSafeInteger(value) && value >= SHOP_CUSTOM_COINS_MIN && value <= SHOP_CUSTOM_COINS_MAX;
}
