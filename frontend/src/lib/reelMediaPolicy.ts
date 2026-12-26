/** Keep at most the active decoder and two neighbors; data saver mounts only active. */
export function shouldMountReelVideo(index: number, active: number, visible: boolean, lowerData: boolean, fast = false): boolean {
  if (!visible || !Number.isSafeInteger(index) || !Number.isSafeInteger(active) || index < 0 || active < 0) return false;
  if (fast && !lowerData) return index >= active && index <= active + 2;
  return Math.abs(index - active) <= (lowerData ? 0 : 1);
}
