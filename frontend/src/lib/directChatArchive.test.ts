import { describe, expect, it } from 'vitest';
import { buildDirectArchive, safeSharedHref } from './directChatArchive';

const msg = (id: string, extra: Record<string, unknown> = {}) => ({
  id, conversationId: 'chat-a', timestamp: '2026-12-01T12:00:00Z', text: '', ...extra,
});
const image = { id: 'image-1', url: 'https://api.example.test/api/media/private/img?token=abc', fileType: 'IMAGE' };
const file = { id: 'file-1', url: 'https://api.example.test/api/media/private/file?token=abc', fileType: 'FILE', fileName: 'notes.pdf', fileSize: 1024 };
describe('Direct conversation shared content', () => {
  it('scopes all content to the exact conversation and rejects missing membership', () => {
    const archive = buildDirectArchive([
      msg('a', { attachments: [image], text: 'https://example.test/a' }),
      msg('b', { conversationId: 'chat-b', attachments: [file], text: 'https://example.test/b' }),
      msg('c', { conversationId: undefined, attachments: [file], text: 'https://example.test/c' }),
    ], 'chat-a');
    expect(archive.media.map(item => item.messageId)).toEqual(['a']);
    expect(archive.files).toEqual([]);
    expect(archive.links.map(item => item.href)).toEqual(['https://example.test/a']);
  });
  it('excludes deleted, pending and failed messages', () => {
    const archive = buildDirectArchive([
      msg('deleted', { deletedAt: 'now', attachments: [image] }),
      msg('pending', { pending: true, attachments: [image] }),
      msg('failed', { failed: true, text: 'https://example.test' }),
    ], 'chat-a');
    expect(archive).toEqual({ media: [], files: [], links: [] });
  });
  it('classifies media and files and orders the latest message first', () => {
    const archive = buildDirectArchive([
      msg('old', { attachments: [image, file] }),
      msg('new', { attachments: [{ ...image, id: 'video-1', fileType: 'VIDEO' }] }),
    ], 'chat-a');
    expect(archive.media.map(item => item.messageId)).toEqual(['new', 'old']);
    expect(archive.files[0].fileName).toBe('notes.pdf');
    expect(archive.files[0].fileSize).toBe(1024);
  });
  it('deduplicates normalized links and skips private signed attachment URLs', () => {
    const archive = buildDirectArchive([
      msg('old', { text: 'https://example.test/path.' }),
      msg('new', { text: 'https://example.test/path, ' + image.url, attachments: [image] }),
    ], 'chat-a');
    expect(archive.links).toEqual([{ href: 'https://example.test/path', host: 'example.test', messageId: 'new', timestamp: '2026-12-01T12:00:00Z' }]);
  });
  it('rejects executable, local preview and credential-bearing URLs', () => {
    for (const value of ['javascript:alert(1)', 'data:text/html,x', 'blob:local', 'https://user:pass@example.test', '/private', 'not a URL']) {
      expect(safeSharedHref(value)).toBeNull();
    }
    expect(safeSharedHref('https://example.test')).toBe('https://example.test/');
  });
  it('does not expose structured contact or poll payloads as shared links', () => {
    expect(buildDirectArchive([msg('contact', { type: 'CONTACT', text: '{"avatar":"https://example.test/avatar"}' })], 'chat-a').links).toEqual([]);
  });
  it('deduplicates repeated attachment IDs within one message', () => {
    expect(buildDirectArchive([msg('a', { attachments: [image,image] })], 'chat-a').media).toHaveLength(1);
  });
});
