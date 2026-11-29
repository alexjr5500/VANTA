import { describe, expect, it } from 'vitest';
import { calculateViewportGeometry as geometry } from './viewportGeometry';

describe('shared viewport geometry', () => {
  it('does not double count Android adjustResize', () => {
    expect(geometry({ layoutHeight: 500, visualHeight: 500, editable: true })).toEqual({ height: 500, offsetTop: 0, keyboard: 0, open: false });
  });
  it('uses bottom overlap rather than total shrink on panned iOS visual viewport', () => {
    expect(geometry({ layoutHeight: 800, visualHeight: 500, offsetTop: 60, editable: true })).toEqual({ height: 500, offsetTop: 60, keyboard: 240, open: true });
  });
  it('ignores system bar changes and pinch zoom', () => {
    expect(geometry({ layoutHeight: 800, visualHeight: 750, editable: true }).keyboard).toBe(0);
    expect(geometry({ layoutHeight: 800, visualHeight: 450, scale: 2, editable: true }).keyboard).toBe(0);
    expect(geometry({ layoutHeight: 800, visualHeight: 500, editable: false }).keyboard).toBe(0);
  });
  it('retains overlap while keyboard closes after blur and clears when settled', () => {
    expect(geometry({ layoutHeight: 800, visualHeight: 710, editable: false, wasOpen: true }).keyboard).toBe(90);
    expect(geometry({ layoutHeight: 800, visualHeight: 800, editable: false, wasOpen: true }).open).toBe(false);
  });
  it('falls back to layout viewport without VisualViewport', () => {
    expect(geometry({ layoutHeight: 720, editable: true })).toEqual({ height: 720, offsetTop: 0, keyboard: 0, open: false });
  });
});
