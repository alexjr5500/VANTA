import { describe, expect, it } from 'vitest';
import { chatCallKind, formatChatMessageTime, sharesChatMessageRun } from './chatMessagePresentation';

describe('Chat message presentation', () => {
  it('recognizes canonical backend call labels across outcomes', () => {
    for (const suffix of ['Cancelled', 'Missed', 'Declined', 'Ended', '1:04']) {
      expect(chatCallKind('Video call · ' + suffix)).toBe('video');
      expect(chatCallKind('Voice call · ' + suffix)).toBe('voice');
    }
    expect(chatCallKind('Call')).toBe('unknown');
  });
  it('formats real timestamps and never invents missing times', () => {
    const date = new Date(2026, 11, 4, 13, 5);
    expect(formatChatMessageTime(date)).toBe('1:05 PM');
    expect(formatChatMessageTime(new Date('invalid'))).toBe('Time unavailable');
  });
  it('groups chronological same-sender messages but isolates call records', () => {
    const first = { sender: { id: 'a' }, timestamp: new Date(2026, 11, 4, 13, 5), type: 'TEXT' };
    const next = { ...first, timestamp: new Date(first.timestamp.getTime() + 30_000) };
    expect(sharesChatMessageRun(first, next)).toBe(true);
    expect(sharesChatMessageRun(next, first)).toBe(false);
    expect(sharesChatMessageRun(first, { ...next, type: 'CALL' })).toBe(false);
    expect(sharesChatMessageRun({ ...first, type: 'CALL' }, next)).toBe(false);
    expect(sharesChatMessageRun(first, { ...next, sender: { id: 'b' } })).toBe(false);
    expect(sharesChatMessageRun(first, { ...next, timestamp: new Date(first.timestamp.getTime() + 60_000) })).toBe(false);
    expect(sharesChatMessageRun(first, { ...next, deletedAt: true })).toBe(false);
  });
});
