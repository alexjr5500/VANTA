import { describe, it, expect } from 'vitest';
import { chartPercent, creatorContentPath } from './creatorStudio';

describe('creator analytics chart and links', () => {
  it('starts at zero, never invents engagement and bounds the scale', () => {
    expect(chartPercent(0, 100)).toBe(0);
    expect(chartPercent(25, 100)).toBe(25);
    expect(chartPercent(100, 100)).toBe(100);
    expect(chartPercent(120, 100)).toBe(100);
    expect(chartPercent(5, 0)).toBe(0);
    expect(chartPercent(NaN, 100)).toBe(0);
    expect(chartPercent(-1, 100)).toBe(0);
  });
  it('opens the correct post or reel', () => {
    expect(creatorContentPath({ id: 'p1', type: 'post' })).toBe('/post/p1');
    expect(creatorContentPath({ id: 'r1', type: 'reel' })).toBe('/reels/r1');
  });
});
