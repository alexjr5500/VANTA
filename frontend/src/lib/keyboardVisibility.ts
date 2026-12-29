/** Track IME visibility separately from bottom overlap: Android adjustResize
 * can shrink the layout and visual viewport equally, leaving zero overlap. */
export interface KeyboardVisibility {
  restingHeight: number;
  width: number;
  visible: boolean;
}
export function calculateKeyboardVisibility(previous: KeyboardVisibility, input: {
  height: number; width: number; editable: boolean; overlap: boolean; scale?: number;
}): KeyboardVisibility {
  const widthChanged = Math.abs(input.width - previous.width) > 48;
  const unzoomed = Math.abs((input.scale ?? 1) - 1) < .02;
  const restingHeight = widthChanged || !previous.restingHeight ? input.height : previous.restingHeight;
  const shrink = restingHeight - input.height;
  const visible = unzoomed && (input.overlap ||
    (!widthChanged && (input.editable || previous.visible) && shrink >= (previous.visible ? 40 : 120)));
  // Do not treat the resized IME height as the normal baseline before closing.
  return { restingHeight: !visible && !input.editable && unzoomed ? input.height : restingHeight, width: input.width, visible };
}
