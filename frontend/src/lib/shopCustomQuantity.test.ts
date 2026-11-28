import { describe, expect, it } from 'vitest';
import { isShopCustomCoinInput } from './shopCustomQuantity';
import { VANTA_COIN_PACKAGES } from './wallet';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Shop custom range and layout', () => {
  it.each(['30000', '30001', '999999', '1000000'])('accepts %s', input => expect(isShopCustomCoinInput(input)).toBe(true));
  it.each(['', '100', '29999', '1000001', '30000.5', '3e4', '-30000'])('rejects %s', input => expect(isShopCustomCoinInput(input)).toBe(false));
  it('retains the small fixed packs in the frontend catalog', () => {
    expect(VANTA_COIN_PACKAGES).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'pkg_250_coins', coins: 250, price: 2.5 }),
      expect.objectContaining({ id: 'pkg_2500_coins', coins: 2500, price: 25 }),
    ]));
  });
  it('uses a portal, bounded visual viewport and native-aware footer', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/wallet/VantaShop.tsx'), 'utf8');
    expect(source).toContain('createPortal(<section');
    expect(source).toContain('h-[var(--vanta-vh,100dvh)]');
    expect(source).toContain('vanta-shop-footer shrink-0');
    expect(source).toContain('[html.vanta-native-android_&]:pb-2');
    expect(source).toContain('Enter between 30K and 1M coins.');
    expect(source).toContain('maxLength={7}');
    expect(source).toContain('useShopSystemBars(open)');
    expect(source).not.toContain("id: 'custom:' + n");
  });
});
