import { isShopCustomCoinQuantity } from '../config/shop-custom-quantity.config';
import { coinsToUsd, VANTA_COIN_PACKAGES } from '../config/wallet.config';

describe('Shop custom coin range', () => {
  it.each([30_000, 30_001, 999_999, 1_000_000])('accepts whole coin quantity %s', value => {
    expect(isShopCustomCoinQuantity(value)).toBe(true);
  });
  it.each([0, 100, 29_999, 1_000_001, 30_000.5, NaN, Infinity, '30000', null])('rejects invalid custom quantity %s', value => {
    expect(isShopCustomCoinQuantity(value)).toBe(false);
  });
  it('keeps exact server pricing and the two previously synthetic fixed packs', () => {
    expect(coinsToUsd(30_000)).toBe(300);
    expect(coinsToUsd(1_000_000)).toBe(10_000);
    expect(VANTA_COIN_PACKAGES).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'pkg_250_coins', coins: 250, price: 2.5 }),
      expect.objectContaining({ id: 'pkg_2500_coins', coins: 2500, price: 25 }),
    ]));
  });
});
