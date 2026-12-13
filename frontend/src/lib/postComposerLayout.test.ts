import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), 'src/components/create', file), 'utf8');

describe('post composer responsive layout source contract', () => {
  const post = read('CreatePostModal.tsx');
  const gallery = read('PostGallery.tsx');
  const audience = read('ReplyAudienceSheet.tsx');

  it('gives plain posts a flexible full-width native writing surface', () => {
    expect(post).toContain('const fillWritingArea = !isStory && !media.length && !quoteTarget && !suggestions.open');
    expect(post).toContain('flex min-h-full max-w-[720px] flex-col gap-2');
    expect(post).toContain("fillWritingArea ? 'min-h-[88px] flex-1'");
    expect(post).toContain("if (fillWritingArea) { input.style.removeProperty('height'); return; }");
    expect(post).not.toContain('ml-[52px]');
  });

  it('allows long text and attachments to scroll without moving the footer', () => {
    expect(post).toContain('data-vanta-post-body className="min-h-0 flex-1 overflow-y-auto overscroll-contain');
    expect(post).toContain('max-h-[max(88px,min(240px,45dvh))]');
    expect(post).toContain('flex-wrap items-center justify-between gap-x-2');
    expect(post).toContain('pb-[max(8px,var(--vanta-creation-safe-bottom))]');
    expect(post).toContain('ml-auto shrink-0 whitespace-nowrap');
  });

  it('bounds auxiliary panels and avoids stacking the emoji picker over the post keyboard', () => {
    expect(post).toContain('max-h-[45%] shrink');
    expect(post).toContain('if (!showEmojiPicker) textareaRef.current?.blur()');
    expect(post).toContain('!emojiToggleRef.current?.contains');
    expect(gallery).toContain('max-h-[75%] shrink');
    expect(gallery).toContain('min-h-[64px] shrink overflow-y-auto');
    expect(gallery).toContain('--vanta-creation-safe-bottom');
    expect(audience).toContain('--vanta-creation-safe-bottom');
  });
});
