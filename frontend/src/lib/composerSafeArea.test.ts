import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('Status and post composer safe-area source contract', () => {
  const story = read('src/components/story/StoryComposer.tsx');
  const post = read('src/components/create/CreatePostModal.tsx');
  const text = read('src/components/story/TextStoryEditor.tsx');
  const css = read('src/app/globals.css');

  it('bounds both outer editors and keeps nested Status modes inside that frame', () => {
    expect(story).toContain('vanta-creation-viewport fixed inset-x-0');
    expect(post).toContain('vanta-creation-viewport fixed inset-x-0');
    expect(story.match(/className="absolute inset-0 min-h-0"/g)).toHaveLength(3);
    expect(css).toMatch(/\.vanta-creation-viewport\s*\{[^}]*bottom: var\(--vanta-kb, 0px\)/);
    expect(css).toContain('html.vanta-keyboard-overlap .vanta-creation-viewport');
  });

  it('reserves navigation space for edge-to-edge and browser views without double counting legacy native bars', () => {
    expect(css).toContain('--vanta-creation-safe-bottom: var(--vanta-visible-safe-bottom,');
    expect(css).toContain('html.vanta-native-android:not(.vanta-native-global-edge) .vanta-creation-viewport');
    expect(text).toContain('pb-[var(--vanta-creation-safe-bottom)]');
    expect(text).toContain('min-h-[calc(76px+var(--vanta-creation-safe-bottom))]');
    expect(text).toContain('overflow-y-auto overscroll-contain');
  });

  it('keeps keyboard displacement out of the inner creation controls', () => {
    for (const file of ['StoryComposer', 'StatusComposer', 'StoryMediaEditor', 'StatusGallerySheet', 'TextStoryEditor']) {
      const source = read('src/components/story/' + file + '.tsx');
      expect(source).toContain('--vanta-creation-safe-bottom');
      expect(source).not.toContain('--vanta-kb');
      expect(source).not.toContain('vanta-status-action-footer');
    }
    expect(post).toContain('pb-[max(8px,var(--vanta-creation-safe-bottom))]');
    expect(post).not.toContain('bottom-[var(--vanta-kb');
  });
});
