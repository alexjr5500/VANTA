import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { boundStatusEdit, replaceTextSelection, statusTextFits } from './composerTextEditing';

describe('selection-safe composer edits', () => {
  it('inserts at the caret and replaces selected text rather than appending', () => {
    expect(replaceTextSelection('hello world', 6, 11, 'VANTA')).toEqual({ value: 'hello VANTA', caret: 11 });
    expect(replaceTextSelection('ab', 1, 1, '🚀')).toEqual({ value: 'a🚀b', caret: 3 });
    expect(replaceTextSelection('abc', 1, 2, '')).toEqual({ value: 'ac', caret: 1 });
  });
  it('never splits an emoji at a UTF-16 insertion limit', () => {
    expect(replaceTextSelection('ab', 1, 1, '🚀', 3)).toEqual({ value: 'ab', caret: 1 });
  });
  it('preserves normal native edits, deletion and corrected words', () => {
    expect(boundStatusEdit('helo world', 'hello world', 5)).toEqual({ value: 'hello world', caret: 5 });
    expect(boundStatusEdit('hello', 'hllo', 1)).toEqual({ value: 'hllo', caret: 1 });
    expect(boundStatusEdit('hello world', 'hello VANTA', 11)).toEqual({ value: 'hello VANTA', caret: 11 });
  });
  it('trims only overflow from insertion, not existing text after the caret', () => {
    const previous = 'a'.repeat(698) + 'Z';
    const proposed = 'a🚀🔥' + previous.slice(1);
    const result = boundStatusEdit(previous, proposed, 5);
    expect(result).toEqual({ value: 'a🚀' + previous.slice(1), caret: 3 });
    expect(statusTextFits(result.value)).toBe(true);
  });
  it('keeps existing lines at the ten-line cap', () => {
    const previous = Array.from({ length: 10 }, () => 'x').join('\n');
    expect(boundStatusEdit(previous, 'x\n' + previous.slice(1), 2)).toEqual({ value: previous, caret: 1 });
  });
  it('allows 700 supplementary Unicode code points, not 700 UTF-16 units', () => {
    const value = '🚀'.repeat(700);
    expect(statusTextFits(value)).toBe(true);
    expect(boundStatusEdit(value, value + '🔥', value.length + 2)).toEqual({ value, caret: value.length });
  });
  it('opts only creation fields into native glyph rendering and removes append-only paste', () => {
    const read = (p: string) => readFileSync(resolve(process.cwd(), 'src/components', p), 'utf8');
    for (const path of ['story/TextStoryEditor.tsx', 'story/StatusComposer.tsx', 'story/StoryMediaEditor.tsx', 'create/CreatePostModal.tsx']) {
      const source = read(path);
      expect(source).toContain('nativeText');
      expect(source).toContain('onCompositionEnd');
      expect(source).not.toMatch(/onPaste=\{/);
    }
    const textarea = read('social/MentionTextarea.tsx');
    expect(textarea).toContain('nativeText = false');
    expect(textarea).toContain('!nativeText &&');
  });
});
