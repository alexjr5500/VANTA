export type ReactionBounds = { top: number; bottom: number; left: number; right: number };
export type ReactionPosition = { top: number; left: number; side: 'above' | 'below' };

/** Place within the message viewport, never over the header or action footer. */
export function placeReactionPicker(viewport: ReactionBounds, anchor: ReactionBounds, width: number, height: number, own: boolean): ReactionPosition | null {
  const gap = 8;
  const availableWidth = viewport.right - viewport.left - gap * 2;
  const availableHeight = viewport.bottom - viewport.top - gap * 2;
  if (width <= 0 || height <= 0 || width > availableWidth || height > availableHeight ||
      anchor.bottom <= viewport.top || anchor.top >= viewport.bottom ||
      anchor.right <= viewport.left || anchor.left >= viewport.right) return null;
  const above = anchor.top - viewport.top - gap;
  const below = viewport.bottom - anchor.bottom - gap;
  const side = above >= height + gap || (below < height + gap && above >= below) ? 'above' : 'below';
  const idealTop = side === 'above' ? anchor.top - height - gap : anchor.bottom + gap;
  const idealLeft = own ? anchor.right - width : anchor.left;
  return {
    top: Math.max(viewport.top + gap, Math.min(idealTop, viewport.bottom - height - gap)) - viewport.top,
    left: Math.max(viewport.left + gap, Math.min(idealLeft, viewport.right - width - gap)) - viewport.left,
    side,
  };
}
