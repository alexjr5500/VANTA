export type ViewportGeometryInput = {
  layoutHeight: number;
  visualHeight?: number;
  offsetTop?: number;
  scale?: number;
  editable: boolean;
  wasOpen?: boolean;
};

/** Geometry in CSS pixels. Keyboard means only the portion that still
 * overlaps the layout viewport; adjustResize already removes the rest. */
export function calculateViewportGeometry(input: ViewportGeometryInput) {
  const layout = Math.max(0, Math.round(input.layoutHeight));
  const height = Math.max(0, Math.round(input.visualHeight ?? layout));
  const offsetTop = Math.max(0, Math.round(input.offsetTop ?? 0));
  const reduction = Math.max(0, layout - height);
  const bottomOverlap = Math.max(0, layout - height - offsetTop);
  const unzoomed = Math.abs((input.scale ?? 1) - 1) < 0.02;
  // A closing keyboard may still occupy space after focusout. Keep the
  // overlap until its resize settles, but never infer it from pinch zoom.
  const keyboard = unzoomed && (input.editable || input.wasOpen) &&
    reduction >= (input.wasOpen ? 40 : 120) ? bottomOverlap : 0;
  return { height, offsetTop, keyboard, open: keyboard > 0 };
}
