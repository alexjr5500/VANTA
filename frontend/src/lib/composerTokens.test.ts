import { describe, expect, it } from 'vitest';
import { composerTokenAtCaret, insertComposerToken } from './composerTokens';

describe('composer suggestions', () => {
  it('opens trending hashtags and followed-account suggestions on a bare marker', () => {
    expect(composerTokenAtCaret('#', 1)).toMatchObject({ kind: 'hashtag', query: '' });
    expect(composerTokenAtCaret('@', 1)).toMatchObject({ kind: 'mention', query: '' });
  });
  it('replaces a full token even when the caret is in its middle', () => {
    const text = 'Hi #Vantaaa world';
    const active = composerTokenAtCaret(text, 7)!;
    expect(active.query).toBe('van');
    expect(insertComposerToken(text, active, 'vanta', 5000)).toEqual({ value: 'Hi #vanta world', caret: 10 });
  });
  it('preserves existing whitespace and unrelated text', () => {
    const text = 'hello @al and #web3';
    expect(insertComposerToken(text, composerTokenAtCaret(text, 9)!, 'alice', 5000)?.value).toBe('hello @alice and #web3');
  });
  it('does not match emails, URL fragments, selection ranges or oversized tags', () => {
    expect(composerTokenAtCaret('me@example', 10)).toBeNull();
    expect(composerTokenAtCaret('https://a.test/#hello', 21)).toBeNull();
    expect(composerTokenAtCaret('#abc', 2, 4)).toBeNull();
    expect(composerTokenAtCaret('#' + 'a'.repeat(31), 32)).toBeNull();
  });
  it('respects the post character limit and validates inserted tokens', () => {
    const active = composerTokenAtCaret('#a', 2)!;
    expect(insertComposerToken('#a', active, 'abcdef', 4)).toBeNull();
    expect(insertComposerToken('#a', active, '<script>', 5000)).toBeNull();
  });
});
