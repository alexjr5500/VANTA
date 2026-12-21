import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { dismissComposerKeyboard, preserveComposerFocus } from './composerFocus';
import { getVisualViewportState } from './visualViewport';

vi.mock('./visualViewport', () => ({ getVisualViewportState: vi.fn() }));
const state = (open: boolean) => ({ open, keyboard: open ? 250 : 0, height: 500, offsetTop: 0 });

class FakeElement {
  blur = vi.fn();
  isContentEditable = false;
  closest = vi.fn(() => ({}));
}
class FakeTextarea extends FakeElement {}

function setup(open: boolean) {
  const input = new FakeTextarea();
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('HTMLTextAreaElement', FakeTextarea);
  vi.stubGlobal('HTMLInputElement', class extends FakeElement {});
  vi.stubGlobal('document', { activeElement: input });
  vi.mocked(getVisualViewportState).mockReturnValue(state(open));
  return input;
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('composer focus', () => {
  it('dismisses an overlapping keyboard before the creation dialog', () => {
    const input = setup(true);
    expect(dismissComposerKeyboard()).toBe(true);
    expect(input.blur).toHaveBeenCalledOnce();
  });

  it('does not mistake a focused field for a visible keyboard', () => {
    const input = setup(false);
    expect(dismissComposerKeyboard()).toBe(false);
    expect(input.blur).not.toHaveBeenCalled();
  });

  it('does not intercept keyboard dismissal outside creation surfaces', () => {
    const input = setup(true);
    input.closest.mockImplementation(() => null as unknown as object);
    expect(dismissComposerKeyboard()).toBe(false);
    expect(input.blur).not.toHaveBeenCalled();
  });

  it('preserves current focus for formatting without stealing focus from another target', () => {
    const input = setup(true);
    const preventDefault = vi.fn();
    const event = { isPrimary: true, button: 0, preventDefault } as unknown as Parameters<typeof preserveComposerFocus>[0];
    preserveComposerFocus(event, input as unknown as HTMLTextAreaElement);
    expect(preventDefault).toHaveBeenCalledOnce();
    preserveComposerFocus(event, new FakeTextarea() as unknown as HTMLTextAreaElement);
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it('does not schedule post autofocus retries or re-focus after emoji selection', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/create/CreatePostModal.tsx'), 'utf8');
    const helper = readFileSync(resolve(process.cwd(), 'src/lib/composerFocus.ts'), 'utf8');
    expect(source).toContain('useInitialComposerFocus(textareaRef, open');
    expect(source).not.toMatch(/setTimeout\([^\n]*\.focus\(/);
    expect(source.slice(source.indexOf('const handleEmojiSelect'), source.indexOf('const handleSubmit'))).not.toContain('.focus(');
    expect(helper).toContain('if (attempted.current) return');
    expect(helper).not.toContain('setTimeout(');
    expect(helper).not.toContain('requestAnimationFrame(');
  });
});
