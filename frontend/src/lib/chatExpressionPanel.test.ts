import { describe, expect, it } from 'vitest';
import { CHAT_EMOJIS, CHAT_EMOJI_CATEGORIES, searchChatEmojis, matchesChatPanelQuery, insertChatEmoji } from './chatEmojiSearch';
import { CHAT_PANEL_MEDIA, CHAT_STICKER_PACKS, chatMediaFile, chatMediaDataUrl, isCompactChatExpression } from './chatPanelMedia';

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
  it('covers expanded searchable categories and skin-tone sequences', () => {
    expect(CHAT_EMOJIS.length).toBeGreaterThan(600);
    expect(CHAT_EMOJI_CATEGORIES).toEqual(expect.arrayContaining(['People','Travel','Symbols','Flags']));
    expect(searchChatEmojis('Nigeria flag', 'Faces').map(item => item.symbol)).toContain('🇳🇬');
    expect(searchChatEmojis('thumbs up dark skin tone', 'Faces').map(item => item.symbol)).toContain('👍🏿');
    expect(searchChatEmojis('victory dark skin tone', 'Faces').map(item => item.symbol)).toContain('✌🏿');
  });
  it('assigns every sticker to exactly one locally managed pack', () => {
    const ids = CHAT_STICKER_PACKS.flatMap(pack => [...pack.ids]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual(CHAT_PANEL_MEDIA.filter(item => item.mime === 'image/png').map(item => item.id).sort());
    for (const pack of CHAT_STICKER_PACKS) expect(ids).toContain(pack.icon);
    expect(new Set(CHAT_PANEL_MEDIA.map(item => item.id)).size).toBe(CHAT_PANEL_MEDIA.length);
  });
  it('ships actual local GIF and PNG files rather than remote media URLs', async () => {
    expect(CHAT_PANEL_MEDIA.filter(item => item.mime === 'image/gif')).toHaveLength(24);
    expect(CHAT_PANEL_MEDIA.filter(item => item.mime === 'image/png')).toHaveLength(24);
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
        // Parse the GIF structure, skipping compressed sub-blocks. A valid
        // animation has multiple image descriptors, not merely a GIF header.
        let offset = 13 + ((bytes[10] & 0x80) ? 3 * (2 ** ((bytes[10] & 7) + 1)) : 0);
        let frames = 0;
        const skipBlocks = () => { while (offset < bytes.length && bytes[offset]) offset += 1 + bytes[offset]; offset++; };
        while (offset < bytes.length) {
          const tag = bytes[offset++];
          if (tag === 0x3b) break;
          if (tag === 0x21) { offset++; skipBlocks(); }
          else if (tag === 0x2c) {
            frames++;
            const packed = bytes[offset + 8];
            offset += 9;
            if (packed & 0x80) offset += 3 * (2 ** ((packed & 7) + 1));
            offset++; skipBlocks();
          } else throw new Error('Invalid GIF block');
        }
        expect(frames).toBeGreaterThan(1);
      } else {
        expect(Array.from(bytes.slice(0, 8))).toEqual([137,80,78,71,13,10,26,10]);
        // Original RGBA stickers or indexed PNGs with an explicit alpha table.
        expect(bytes[25] === 6 || String.fromCharCode(...bytes).includes('tRNS')).toBe(true);
      }
    }
  });
});
