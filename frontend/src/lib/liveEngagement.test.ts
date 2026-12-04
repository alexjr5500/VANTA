import { describe, it, expect } from 'vitest';
import { clearAcknowledgedDraft, applyLiveViewerChange, liveGiftTransactionId } from './liveEngagement';
describe('live engagement', () => {
  it('clears only the exact acknowledged draft', () => {
    expect(clearAcknowledgedDraft('hello', 'hello')).toBe('');
    expect(clearAcknowledgedDraft('new text', 'hello')).toBe('new text');
  });
  it('adds a unique viewer and removes them when they leave', () => {
    const viewer = { userId: 'v', username: 'viewer' };
    const joined = applyLiveViewerChange([], viewer, true);
    expect(applyLiveViewerChange(joined, viewer, true)).toBe(joined);
    expect(applyLiveViewerChange(joined, { userId: 'absent' }, false)).toBe(joined);
    expect(applyLiveViewerChange(joined, viewer, false)).toEqual([]);
  });
  it('accepts only scoped gifts with a persisted transaction identifier', () => {
    expect(liveGiftTransactionId({ id: 'gift-tx', streamId: 'a', giftId: 'rose' }, 'a')).toBe('gift-tx');
    expect(liveGiftTransactionId({ streamId: 'a', transaction: { id: 'gift-tx', giftId: 'rose' } }, 'a')).toBe('gift-tx');
    expect(liveGiftTransactionId({ id: 'gift-tx', streamId: 'b', giftId: 'rose' }, 'a')).toBeNull();
    expect(liveGiftTransactionId({ receiverId: 'host', id: 'gift-tx', giftId: 'rose' }, 'a')).toBeNull();
    expect(liveGiftTransactionId({ streamId: 'a', giftId: 'rose' }, 'a')).toBeNull();
  });
});
