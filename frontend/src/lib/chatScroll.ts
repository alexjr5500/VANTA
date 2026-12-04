/** Scroll calculations are local to the message history, never the document. */
export type ChatScrollGeometry = { scrollTop: number; scrollHeight: number; clientHeight: number };
export const CHAT_FOLLOW_DISTANCE = 140;

export function chatBottomDistance(viewport: ChatScrollGeometry): number {
  return Math.max(0, viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop);
}

export function isChatNearBottom(viewport: ChatScrollGeometry): boolean {
  return chatBottomDistance(viewport) < CHAT_FOLLOW_DISTANCE;
}

/** Ignore resize-induced clamps and the scroll event from our own restoration. */
export function shouldRecordChatScroll(previous: { height: number; content: number; top: number }, viewport: ChatScrollGeometry): boolean {
  return previous.height === viewport.clientHeight && previous.content === viewport.scrollHeight &&
    Math.abs(previous.top - viewport.scrollTop) > 0.5;
}

export function chatMessageScrollTop(viewport: ChatScrollGeometry, relativeTop: number, messageHeight: number, align: 'start' | 'center'): number {
  const offset = align === 'center' ? (viewport.clientHeight - messageHeight) / 2 : 12;
  return Math.max(0, Math.min(Math.max(0, viewport.scrollHeight - viewport.clientHeight), viewport.scrollTop + relativeTop - offset));
}

export function scrollChatMessage(viewport: HTMLElement | null, message: HTMLElement | null, align: 'start' | 'center'): boolean {
  if (!viewport || !message || !viewport.contains(message)) return false;
  const bounds = message.getBoundingClientRect();
  const relativeTop = bounds.top - viewport.getBoundingClientRect().top - viewport.clientTop;
  // Instant positioning avoids a queued smooth scroll fighting keyboard resize.
  viewport.scrollTop = chatMessageScrollTop(viewport, relativeTop, bounds.height, align);
  return true;
}

export function captureChatAnchor(viewport: HTMLElement): { id: string; top: number } | null {
  const bounds = viewport.getBoundingClientRect();
  // Message rows are in chronological order. Find the first visible row
  // by binary search rather than measuring every loaded message.
  const rows = viewport.querySelectorAll<HTMLElement>('[data-chat-message-row]');
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].getBoundingClientRect().bottom <= bounds.top) lo = mid + 1;
    else hi = mid;
  }
  const row = rows[lo];
  if (!row || row.getBoundingClientRect().top >= bounds.bottom) return null;
  return { id: row.id, top: row.getBoundingClientRect().top - bounds.top };
}

export function restoreChatAnchor(viewport: HTMLElement, anchor: { id: string; top: number }): boolean {
  const row = document.getElementById(anchor.id);
  if (!row || !viewport.contains(row)) return false;
  const delta = row.getBoundingClientRect().top - viewport.getBoundingClientRect().top - anchor.top;
  if (Math.abs(delta) > 0.5) viewport.scrollTop += delta;
  return true;
}
