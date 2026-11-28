/** Custom Shop purchases are distinct from fixed catalog packs. */
export const SHOP_CUSTOM_COINS_MIN = 30_000;
export const SHOP_CUSTOM_COINS_MAX = 1_000_000;
export function isShopCustomCoinQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= SHOP_CUSTOM_COINS_MIN && value <= SHOP_CUSTOM_COINS_MAX;
}
