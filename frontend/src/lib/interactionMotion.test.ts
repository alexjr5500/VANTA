import { describe, expect, it } from 'vitest';
import { menuTransformOrigin } from './interactionMotion';

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });
const panel = rect(100, 100, 200, 100);

describe('origin-aware interaction motion', () => {
  it('anchors dropdowns to the nearest edge of the actual trigger', () => {
    expect(menuTransformOrigin(rect(270, 60, 20, 20), panel)).toBe('90% 0%');
    expect(menuTransformOrigin(rect(100, 220, 20, 20), panel)).toBe('5% 100%');
    expect(menuTransformOrigin(rect(60, 140, 20, 20), panel)).toBe('0% 50%');
    expect(menuTransformOrigin(rect(330, 140, 20, 20), panel)).toBe('100% 50%');
  });
  it('uses the true trigger center inside a panel', () => {
    expect(menuTransformOrigin(rect(190, 140, 20, 20), panel)).toBe('50% 50%');
  });
  it('handles a zero-size or invalid measurement safely', () => {
    expect(menuTransformOrigin(rect(190, 140, 20, 20), rect(100, 100, 0, 0))).toBe('50% 50%');
    expect(menuTransformOrigin(rect(NaN, 140, 20, 20), panel)).toBe('50% 50%');
  });
});
