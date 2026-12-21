import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ReelDetailsEditor from './ReelDetailsEditor';

const props = {
  file: new File(['video'], 'reel.mp4', { type: 'video/mp4' }),
  duration: 26,
  caption: 'A new Reel',
  onCaptionChange: vi.fn(),
  onChooseAnother: vi.fn(),
  disabled: false,
  avatar: null,
  username: 'ANIME',
  displayName: 'ANIME',
};

describe('Reel details editor', () => {
  it('renders a full-width preview with accessible playback and change controls, duration and identity', () => {
    const html = renderToStaticMarkup(<ReelDetailsEditor {...props} />);
    expect(html).toContain('aspect-video w-full');
    expect(html).toContain('object-contain');
    expect(html).toContain('aria-label="Play Reel preview"');
    expect(html).toContain('aria-label="Video duration 00:26"');
    expect(html).toContain('Change video');
    expect(html).toContain('Posting as @anime');
    expect(html).toContain('var(--vanta-gold-bright)');
    expect(html).not.toContain('border-y');
  });

  it('renders a plain caption with no filled box, preserving the counter and 1000-character limit', () => {
    const html = renderToStaticMarkup(<ReelDetailsEditor {...props} />);
    const captionField = html.match(/<textarea[^>]*>/)?.[0] || '';
    expect(captionField).toContain('border-0 bg-transparent');
    expect(captionField).not.toContain('rounded-');
    expect(captionField).toContain('placeholder="Add a caption…"');
    expect(captionField).toContain('maxLength="1000"');
    expect(html).toContain('10/1000');
  });

  it('disables playback, changing video, and caption editing while publishing', () => {
    const html = renderToStaticMarkup(<ReelDetailsEditor {...props} disabled />);
    const buttons = html.match(/<button[^>]*>/g) || [];
    expect(buttons).toHaveLength(2);
    buttons.forEach(button => expect(button).toContain('disabled=""'));
    expect(html.match(/<textarea[^>]*>/)?.[0]).toContain('disabled=""');
  });
});
