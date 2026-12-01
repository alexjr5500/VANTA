import { describe, expect, it } from 'vitest';
import { CHAT_EMOJIS, searchChatEmojis, matchesChatPanelQuery, insertChatEmoji } from './chatEmojiSearch';
import { CHAT_PANEL_MEDIA, chatMediaFile, chatMediaDataUrl, isCompactChatExpression } from './chatPanelMedia';

describe('Chat expression panel', () => {
  it('searches names and synonyms across categories', () => {
    expect(searchChatEmojis('laugh', 'Nature').some(item => item.symbol === '😂')).toBe(true);
    expect(searchChatEmojis('purple heart', 'Faces').map(item => item.symbol)).toContain('💜');
    expect(searchChatEmojis('😀', 'Food').map(item => item.symbol)).toEqual(['😀']);
    expect(searchChatEmojis('unmatchable text', 'Faces')).toEqual([]);
  });
  it('uses categories when search is blank and does not duplicate symbols', () => {
    expect(searchChatEmojis('  ', 'Food').every(item => item.category === 'Food')).toBe(true);
    expect(new Set(CHAT_EMOJIS.map(item => item.symbol)).size).toBe(CHAT_EMOJIS.length);
  });
  it('handles case and whitespace consistently', () => {
    expect(matchesChatPanelQuery('Bouncing heart love', '  HEART love  ')).toBe(true);
  });
  it('inserts at the cursor and replaces selected text, using UTF-16 offsets', () => {
    expect(insertChatEmoji('hello world', '❤️', 6, 11)).toEqual({ text: 'hello ❤️', caret: 8 });
    expect(insertChatEmoji('hi!', '😀', 2, 2)).toEqual({ text: 'hi😀!', caret: 4 });
    expect(insertChatEmoji('hi', '👍', 99, 99)).toEqual({ text: 'hi👍', caret: 4 });
  });
  it('only compacts known small expression attachments', () => {
    expect(isCompactChatExpression({fileType:'IMAGE', fileName:'vanta-heart-sticker.png', fileSize:300})).toBe(true);
    expect(isCompactChatExpression({fileType:'IMAGE', fileName:'vanta-heart-gif.gif', fileSize:3000})).toBe(true);
    expect(isCompactChatExpression({fileType:'IMAGE', fileName:'photo.png', fileSize:300})).toBe(false);
    expect(isCompactChatExpression({fileType:'IMAGE', fileName:'vanta-heart-sticker.png', fileSize:5000})).toBe(false);
    expect(isCompactChatExpression({fileType:'VIDEO', fileName:'vanta-heart-sticker.png', fileSize:300})).toBe(false);
    expect(isCompactChatExpression({fileType:'IMAGE', fileName:'vanta-heart-sticker.png'})).toBe(false);
  });
  it('ships actual local GIF and PNG files rather than remote media URLs', async () => {
    expect(CHAT_PANEL_MEDIA.filter(item => item.mime === 'image/gif')).toHaveLength(3);
    expect(CHAT_PANEL_MEDIA.filter(item => item.mime === 'image/png')).toHaveLength(3);
    for (const media of CHAT_PANEL_MEDIA) {
      const file = chatMediaFile(media);
      expect(file.type).toBe(media.mime);
      expect(file.size).toBeGreaterThan(100);
      expect(file.size).toBeLessThan(4096);
      expect(chatMediaDataUrl(media)).toMatch(/^data:image\/(gif|png);base64,/);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (media.mime === 'image/gif') {
        expect(String.fromCharCode(...bytes.slice(0, 6))).toBe('GIF89a');
        expect(bytes[bytes.length - 1]).toBe(0x3b);
      } else expect(Array.from(bytes.slice(0, 8))).toEqual([137,80,78,71,13,10,26,10]);
    }
  });
});
