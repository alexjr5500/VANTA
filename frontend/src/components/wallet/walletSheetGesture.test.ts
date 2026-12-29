// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { shouldDismissWalletSheet } from './walletSheetGesture';

describe('wallet sheet gesture', () => {
  it('dismisses on a deliberate downward pull or flick', () => {
    expect(shouldDismissWalletSheet(100, 0, false)).toBe(true);
    expect(shouldDismissWalletSheet(40, 600, false)).toBe(true);
  });
  it('ignores short taps, upward motion, and non-finite coordinates', () => {
    expect(shouldDismissWalletSheet(10, 2000, false)).toBe(false);
    expect(shouldDismissWalletSheet(-140, -800, false)).toBe(false);
    expect(shouldDismissWalletSheet(80, 100, false)).toBe(false);
    expect(shouldDismissWalletSheet(Infinity, 1000, false)).toBe(false);
  });
  it('cannot dismiss a locked financial operation', () => {
    expect(shouldDismissWalletSheet(500, 3000, true)).toBe(false);
  });
});
