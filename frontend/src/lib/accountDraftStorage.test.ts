import { describe, expect, it } from 'vitest';
import { postDraftStorageKey } from './accountDraftStorage';
describe('account draft isolation', () => {
  it('separates owners and never uses the old shared key', () => {
    expect(postDraftStorageKey('alice')).not.toBe(postDraftStorageKey('bob'));
    expect(postDraftStorageKey('alice')).not.toBe('vanta_drafts');
    expect(postDraftStorageKey('a:b')).not.toBe(postDraftStorageKey('a%3Ab'));
    expect(() => postDraftStorageKey('')).toThrow();
  });
});
