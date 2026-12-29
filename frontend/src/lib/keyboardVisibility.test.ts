import { describe, expect, it } from 'vitest';
import { calculateKeyboardVisibility } from './keyboardVisibility';

const initial = { restingHeight: 0, width: 0, visible: false };
const input = { height: 800, width: 390, editable: false, overlap: false };
const resting = calculateKeyboardVisibility(initial, input);

describe('keyboard visibility (independent of bottom overlap)', () => {
  it('detects Android adjustResize and restores navigation after the keyboard closes', () => {
    const focused = calculateKeyboardVisibility(resting, { ...input, editable: true });
    expect(focused.visible).toBe(false);
    const open = calculateKeyboardVisibility(focused, { ...input, editable: true, height: 475 });
    expect(open.visible).toBe(true);
    expect(calculateKeyboardVisibility(open, { ...input, editable: false, height: 475 }).visible).toBe(true);
    expect(calculateKeyboardVisibility(open, { ...input, editable: true }).visible).toBe(false);
  });
  it('detects overlay keyboards without a layout resize', () => {
    expect(calculateKeyboardVisibility(resting, { ...input, editable: true, overlap: true }).visible).toBe(true);
  });
  it('does not hide navigation from browser chrome, desktop window resizes, zoom or rotation', () => {
    expect(calculateKeyboardVisibility(resting, { ...input, editable: true, height: 740 }).visible).toBe(false);
    expect(calculateKeyboardVisibility(resting, { ...input, height: 500 }).visible).toBe(false);
    expect(calculateKeyboardVisibility(resting, { ...input, editable: true, height: 500, scale: 1.2 }).visible).toBe(false);
    expect(calculateKeyboardVisibility(resting, { ...input, editable: true, height: 390, width: 800 }).visible).toBe(false);
  });
});
