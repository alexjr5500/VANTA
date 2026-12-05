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

it('shows a minimal warning and only supported tools for the free pilot', () => {
  const html = renderToStaticMarkup(<VAiWorkspace token="test" inference models={['auto']} provider="groq" />);
  expect(html).toContain('V-Ai can make mistakes.');
  expect(html).not.toContain('Free text chat uses Groq');
  expect(html).not.toContain('Session only · Shared usage limits apply.');
  expect(html).not.toContain('messages to OpenAI');
  expect(html).not.toContain('Create image');
  expect(html).not.toContain('AI tool selector');
  expect(html).toContain('data-vanta-page="v-ai"');
  expect(html).toContain('data-vai-message-scroll');
  expect(html).toContain('data-vai-composer');
  expect(html).toContain('Back to Discover');
  expect(html).toContain('Open chat history');
});

it('renders Markdown tables with accessible headers and escaped content',()=>{
 const html=renderToStaticMarkup(<VAiFormattedText text={'| Feature | Status |\n|---|---|\n| **Chat** | Available |\n| Reels | <script>alert(1)</script> |'}/>);
 expect(html).toContain('<table');expect(html).toContain('scope="col"');expect(html).toContain('<strong>Chat</strong>');expect(html).toContain('&lt;script&gt;');expect(html).not.toContain('<script>');
});
it('does not render malformed table rows as a table',()=>{
 const html=renderToStaticMarkup(<VAiFormattedText text={'| A | B |\n|---|---|---|\n| x | y |'}/>);expect(html).not.toContain('<table');
});

it('shows attachment and voice controls only when enabled',()=>{const off=renderToStaticMarkup(<VAiWorkspace token="test" inference provider="groq"/>);expect(off).not.toContain('aria-label="Attach documents"');expect(off).not.toContain('aria-label="Voice input"');const on=renderToStaticMarkup(<VAiWorkspace token="test" inference provider="groq" voice documents/>);expect(on).toContain('aria-label="Attach documents"');expect(on).toContain('aria-label="Voice input"');expect(on).toContain('aria-label="Voice conversation"');expect(on).toContain('V-Ai can make mistakes.');});

it('renders local mode in existing chat layout without paid tools',()=>{const html=renderToStaticMarkup(<VAiWorkspace token="test" inference localMode/>);expect(html).toContain('On-device test');expect(html).toContain('V-Ai Lite');expect(html).toContain('What is two plus two?');expect(html).toContain('No cloud fallback');expect(html).not.toContain('aria-label="Attach documents"');expect(html).not.toContain('aria-label="Voice input"');});
