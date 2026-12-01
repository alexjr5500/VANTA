import { describe, expect, it } from 'vitest';
import { placeReactionPicker } from './chatReactionPlacement';

const viewport = { top: 80, bottom: 680, left: 0, right: 360 };
describe('Floating chat reaction placement', () => {
  it('prefers the space above the selected bubble', () => {
    expect(placeReactionPicker(viewport, { top: 300, bottom: 350, left: 12, right: 150 }, 300, 54, false))
      .toEqual({ top: 158, left: 12, side: 'above' });
  });
  it('flips below a bubble close to the header', () => {
    expect(placeReactionPicker(viewport, { top: 90, bottom: 140, left: 12, right: 150 }, 300, 54, false))
      .toEqual({ top: 68, left: 12, side: 'below' });
  });
  it('aligns outgoing messages toward the right without leaving the viewport', () => {
    expect(placeReactionPicker(viewport, { top: 300, bottom: 350, left: 210, right: 358 }, 300, 54, true))
      .toEqual({ top: 158, left: 52, side: 'above' });
  });
  it('clamps expanded menus to the available vertical space', () => {
    const p = placeReactionPicker(viewport, { top: 260, bottom: 510, left: 0, right: 350 }, 300, 224, false);
    expect(p).not.toBeNull();
    expect(p!.top).toBeGreaterThanOrEqual(8);
    expect(p!.top + 224).toBeLessThanOrEqual(592);
  });
  it('hides when the selected message scrolls out of the viewport', () => {
    expect(placeReactionPicker(viewport, { top: 10, bottom: 80, left: 0, right: 150 }, 300, 54, false)).toBeNull();
    expect(placeReactionPicker(viewport, { top: 680, bottom: 720, left: 0, right: 150 }, 300, 54, false)).toBeNull();
  });
  it('does not render an oversized picker in a short keyboard viewport', () => {
    expect(placeReactionPicker({ top: 80, bottom: 140, left: 0, right: 360 }, { top: 90, bottom: 120, left: 10, right: 100 }, 300, 54, false)).toBeNull();
  });
  it('supports split-pane horizontal offsets and narrow screens', () => {
    expect(placeReactionPicker({ top: 80, bottom: 680, left: 360, right: 680 }, { top: 300, bottom: 350, left: 370, right: 670 }, 304, 54, true))
      .toEqual({ top: 158, left: 8, side: 'above' });
  });
});
