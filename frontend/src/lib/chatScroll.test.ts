import { describe, expect, it } from 'vitest';
import { chatBottomDistance, chatMessageScrollTop, isChatNearBottom, scrollChatMessage, captureChatAnchor, shouldRecordChatScroll } from './chatScroll';

describe('Chat scroll geometry', () => {
  const viewport = { scrollTop: 400, scrollHeight: 1000, clientHeight: 400 };
  it('measures distance without treating overscroll as negative', () => {
    expect(chatBottomDistance(viewport)).toBe(200);
    expect(chatBottomDistance({ ...viewport, scrollTop: 700 })).toBe(0);
  });
  it('follows only the near-bottom region', () => {
    expect(isChatNearBottom(viewport)).toBe(false);
    expect(isChatNearBottom({ ...viewport, scrollTop: 461 })).toBe(true);
    expect(isChatNearBottom({ ...viewport, scrollTop: 460 })).toBe(false);
  });
  it('does not reinterpret keyboard or media reflow as deliberate scrolling', () => {
    const previous = { height: 400, content: 1000, top: 400 };
    expect(shouldRecordChatScroll(previous, { ...viewport, clientHeight: 700, scrollTop: 300 })).toBe(false);
    expect(shouldRecordChatScroll(previous, { ...viewport, scrollHeight: 1200 })).toBe(false);
    expect(shouldRecordChatScroll(previous, viewport)).toBe(false);
    expect(shouldRecordChatScroll(previous, { ...viewport, scrollTop: 500 })).toBe(true);
  });
  it('positions unread messages within the viewport and clamps to both bounds', () => {
    expect(chatMessageScrollTop(viewport, 80, 60, 'start')).toBe(468);
    expect(chatMessageScrollTop(viewport, -900, 60, 'start')).toBe(0);
    expect(chatMessageScrollTop(viewport, 900, 60, 'start')).toBe(600);
  });
  it('centers a search/reply target in the history rather than the document', () => {
    expect(chatMessageScrollTop(viewport, 100, 80, 'center')).toBe(340);
  });
  it('refuses missing or unrelated message elements', () => {
    expect(scrollChatMessage(null, null, 'center')).toBe(false);
    const unrelated = {} as HTMLElement;
    expect(scrollChatMessage({ contains: () => false } as unknown as HTMLElement, unrelated, 'start')).toBe(false);
  });
  it('captures the first visible row even with partially visible messages', () => {
    const rows = [
      { id: 'old', getBoundingClientRect: () => ({ top: 30, bottom: 80 }) },
      { id: 'visible', getBoundingClientRect: () => ({ top: 80, bottom: 150 }) },
      { id: 'next', getBoundingClientRect: () => ({ top: 150, bottom: 220 }) },
    ];
    const v = { getBoundingClientRect: () => ({ top: 100, bottom: 300 }), querySelectorAll: () => rows } as unknown as HTMLElement;
    expect(captureChatAnchor(v)).toEqual({ id: 'visible', top: -20 });
  });
  it('returns no anchor when no rows are visible', () => {
    const v = { getBoundingClientRect: () => ({ top: 100, bottom: 300 }), querySelectorAll: () => [] } as unknown as HTMLElement;
    expect(captureChatAnchor(v)).toBeNull();
  });
});
