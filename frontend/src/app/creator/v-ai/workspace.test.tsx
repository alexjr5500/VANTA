import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VAiFormattedText } from './format';
import VAiWorkspace from './workspace';

describe('V-Ai Phase 2 preview', () => {
  it('renders local workspace and marks provider actions unavailable', () => {
    const html = renderToStaticMarkup(<VAiWorkspace />);
    expect(html).toContain('Search chat drafts');
    expect(html).toContain('Add to local chat preview');
    expect(html).toContain('Send message (unavailable)');
    expect(html).toContain('Regenerate response (unavailable)');
    expect(html).toContain('Stop response (unavailable)');
    expect(html).toContain('AI responses, uploads, research and voice are not connected');
  });
  it('renders supported formatting and escapes arbitrary HTML', () => {
    const html = renderToStaticMarkup(<VAiFormattedText text={'# Title\n**bold**\n`x`\n> quote\n```js\n<script>alert(1)</script>\n```\n<img src=x onerror=alert(1)>'}/>);
    expect(html).toContain('<h3');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<pre');
    expect(html).toContain('<blockquote');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img ');
  });
  it('renders inline powers and display fractions', () => {
    const html = renderToStaticMarkup(<VAiFormattedText text={'$x^2$\n$$\\frac{1}{2}$$'}/>);
    expect(html).toContain('<msup>');
    expect(html).toContain('<mfrac>');
    expect(html).toContain('display="block"');
  });
});
