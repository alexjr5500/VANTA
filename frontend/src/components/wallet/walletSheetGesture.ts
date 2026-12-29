/** Fast short pull-downs or deliberate long drags dismiss a non-locked sheet.
 * Upward motion and incidental touches never dismiss it. */
export function shouldDismissWalletSheet(offsetY: number, velocityY: number, locked: boolean): boolean {
  return !locked && Number.isFinite(offsetY) && Number.isFinite(velocityY)
    && (offsetY >= 100 || (offsetY >= 40 && velocityY >= 600));
}
