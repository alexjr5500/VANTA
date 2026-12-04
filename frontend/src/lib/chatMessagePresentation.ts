/** Presentation only: the backend stores call type in a canonical text label. */
export function chatCallKind(content: string): 'video' | 'voice' | 'unknown' {
  if (/^\s*video call\b/i.test(content)) return 'video';
  if (/^\s*voice call\b/i.test(content)) return 'voice';
  return 'unknown';
}

export function formatChatMessageTime(date: Date): string {
  return Number.isFinite(date.getTime())
    ? date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
    : 'Time unavailable';
}

type GroupableMessage = { sender: { id: string }; timestamp: string | Date; type?: string; deletedAt?: unknown };

/** Calls/deletions are standalone events; do not merge them into text runs. */
export function sharesChatMessageRun(previous: GroupableMessage | null, next: GroupableMessage | null): boolean {
  if (!previous || !next || previous.sender.id !== next.sender.id || previous.deletedAt || next.deletedAt ||
      previous.type === 'CALL' || next.type === 'CALL') return false;
  const before = previous.timestamp instanceof Date ? previous.timestamp : new Date(previous.timestamp);
  const after = next.timestamp instanceof Date ? next.timestamp : new Date(next.timestamp);
  const delta = after.getTime() - before.getTime();
  return before.toDateString() === after.toDateString() && delta >= 0 && delta < 60_000;
}
