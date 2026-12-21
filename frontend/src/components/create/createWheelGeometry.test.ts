import { describe, expect, it } from 'vitest';
import { CREATE_OPTION_SIZE, CREATE_TRIGGER_SIZE, CREATE_WHEEL_ORIGIN, CREATE_WHEEL_RADIUS, CREATE_WHEEL_SIZE, CREATE_WHEEL_SLOTS } from './createWheelGeometry';

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('Create floating wheel geometry', () => {
  it('keeps the four equal-radius options evenly spaced and inside the wheel', () => {
    expect(CREATE_WHEEL_SLOTS).toHaveLength(4);
    const spacing = distance(CREATE_WHEEL_SLOTS[0], CREATE_WHEEL_SLOTS[1]);
    expect(spacing).toBeGreaterThan(CREATE_OPTION_SIZE + 8);
    for (const [index, slot] of CREATE_WHEEL_SLOTS.entries()) {
      expect(distance(slot, CREATE_WHEEL_ORIGIN)).toBeCloseTo(CREATE_WHEEL_RADIUS);
      expect(slot.x - CREATE_OPTION_SIZE / 2).toBeGreaterThanOrEqual(0);
      expect(slot.y - CREATE_OPTION_SIZE / 2).toBeGreaterThanOrEqual(0);
      expect(slot.x + CREATE_OPTION_SIZE / 2).toBeLessThanOrEqual(CREATE_WHEEL_SIZE);
      expect(slot.y + CREATE_OPTION_SIZE / 2).toBeLessThanOrEqual(CREATE_WHEEL_SIZE);
      if (index) expect(distance(slot, CREATE_WHEEL_SLOTS[index - 1])).toBeCloseTo(spacing);
    }
  });
  it('anchors the close button to the bottom-right of the existing floating trigger', () => {
    expect(CREATE_WHEEL_ORIGIN).toEqual({ x: CREATE_WHEEL_SIZE - CREATE_TRIGGER_SIZE / 2, y: CREATE_WHEEL_SIZE - CREATE_TRIGGER_SIZE / 2 });
    expect(CREATE_WHEEL_RADIUS).toBeGreaterThan((CREATE_TRIGGER_SIZE + CREATE_OPTION_SIZE) / 2);
  });
});
