import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MentionTextarea } from './MentionTextarea';

describe('native chat text editing', () => {
  it('renders the actual editable text once, with no transparent glyphs or overlay', () => {
    const html = renderToStaticMarkup(<MentionTextarea nativeText value="Hello @vanta 😊" onChange={() => {}} aria-label="Message"/>);
    expect(html).toContain('<textarea');
    expect(html).toContain('Hello @vanta 😊');
    expect(html.match(/Hello @vanta 😊/g)).toHaveLength(1);
    expect(html).not.toContain('vanta-highlighted-input');
    expect(html).not.toContain('transparent');
    expect(html).not.toContain('aria-hidden');
  });
});
