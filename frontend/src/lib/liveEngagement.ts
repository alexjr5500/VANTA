/** Clear only the acknowledged draft, not text typed during the request. */
export function clearAcknowledgedDraft(current: string, sent: string) {
  return current === sent ? '' : current;
}
export type LiveViewer = { id: string; username: string; avatar?: string | null };
export function applyLiveViewerChange(viewers: LiveViewer[], change: { userId?: string; username?: string; avatar?: string | null }, joined: boolean) {
  if (!change.userId) return viewers;
  if (!joined) return viewers.some(v => v.id === change.userId) ? viewers.filter(v => v.id !== change.userId) : viewers;
  if (!change.username || viewers.some(v => v.id === change.userId)) return viewers;
  return [...viewers, { id: change.userId, username: change.username, avatar: change.avatar }].slice(-250);
}
/** Live gifts have a persisted transaction id and must belong to this stream.
 * A personal gift from another room is not a live gift for this broadcast. */
export function liveGiftTransactionId(payload: any, streamId: string): string | null {
  const tx = payload?.transaction || payload;
  const id = tx?.id;
  const scope = payload?.streamId ?? tx?.streamId;
  return typeof id === 'string' && id.length > 0 && scope === streamId && typeof (tx?.giftId ?? payload?.giftId) === 'string' ? id : null;
}
