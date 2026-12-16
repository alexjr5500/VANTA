// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/components/social/LinkPreviewContent', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({ useRouter: vi.fn() }));
vi.mock('@/context/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('@/components/ui/Toast', () => ({ useToast: vi.fn() }));
vi.mock('@/lib/apiClient', () => ({ apiGet: vi.fn() }));
import { safeUrlHref, renderTextWithLinks, linkPreviewLabel, channelPreviewHref, ValidatedMention } from './linkify';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function stripReact(reactNodes: any[]): string {
  return reactNodes.map((node) => {
    if (typeof node === 'string') return node;
    if (node && typeof node === 'object') {
      const child = node.props?.children ?? '';
      const text = typeof child === 'object' && !Array.isArray(child) ? [child] : child;
      const tag = node.type === 'a' ? 'A' : node.type === ValidatedMention ? 'M' : '';
      const href = node.type === 'a' ? `[${node.props.href}]` : node.type === ValidatedMention ? `[${node.props.username}]` : '';
      if (typeof text === 'string') return `${tag}${href}${text}`;
      return `${tag}${href}${stripReact(text)}`;
    }
    return '';
  }).join('');
}

describe('safeUrlHref', () => {
  it('keeps http/https unchanged', () => {
    expect(safeUrlHref('https://t.me/alphidrop')).toBe('https://t.me/alphidrop');
    expect(safeUrlHref('http://example.com')).toBe('http://example.com');
  });

  it('prepends https to www links', () => {
    expect(safeUrlHref('www.example.com')).toBe('https://www.example.com');
  });
});

describe('renderTextWithLinks', () => {
  it('renders a bare URL as a link', () => {
    const nodes = renderTextWithLinks('https://t.me/alphidrop');
    expect(stripReact(nodes)).toContain('A');
    expect(stripReact(nodes)).toContain('A[https://t.me/alphidrop]↗ t.me');
    expect(nodes[0]).toMatchObject({ props: { className: 'vanta-link-preview', title: 'https://t.me/alphidrop', children: { props: { href: 'https://t.me/alphidrop' } } } });
  });

  it('renders http/https/www as links', () => {
    for (const url of ['https://t.me/alphidrop', 'https://example.com', 'http://example.com', 'www.example.com']) {
      expect(stripReact(renderTextWithLinks(url))).toContain('A');
    }
  });

  it('keeps surrounding text normal and linkifies embedded URLs', () => {
    const output = stripReact(renderTextWithLinks('Check this out https://t.me/alphidrop guys'));
    expect(output).toContain('Check this out ');
    expect(output).toContain('A[https://t.me/alphidrop]↗ t.me');
    expect(output).toContain(' guys');
  });

  it('never emits javascript:/data: hrefs', () => {
    const nodes = renderTextWithLinks('javascript:alert(1)');
    // No link element is produced for the dangerous scheme.
    expect(stripReact(nodes)).not.toContain('A[');
    expect(stripReact(nodes)).toContain('javascript:alert(1)');
  });

  it('renders without links when there is no URL', () => {
    expect(stripReact(renderTextWithLinks('just plain text'))).toBe('just plain text');
  });
});

describe('renderTextWithLinks — @username mentions', () => {
  it('keeps @username plain by default (no behavior change)', () => {
    expect(stripReact(renderTextWithLinks('Hey @alex!'))).toBe('Hey @alex!');
  });

  it('renders a guarded mention at the start of the text when enabled', () => {
    const output = stripReact(renderTextWithLinks('@alex great post', 'linkify', { mentions: true }));
    expect(output).toContain('M[alex]@alex');
    expect(output).toContain(' great post');
  });

  it('links an embedded mention and keeps surrounding text intact', () => {
    const output = stripReact(renderTextWithLinks('Let me tag @alex here', 'linkify', { mentions: true }));
    expect(output).toBe('Let me tag M[alex]@alex here');
  });

  it('preserves the visible @ and links the canonical lowercase profile', () => {
    // VANTA stores usernames lowercase and mention lookup lowercases, so
    // @Alex navigates to /profile/alex while the visible text keeps @Alex.
    const output = stripReact(renderTextWithLinks('@Alex', 'linkify', { mentions: true }));
    expect(output).toContain('M[alex]@Alex');
  });

  it('does not turn email-style @ or non-username @ text into mentions', () => {
    const output = stripReact(renderTextWithLinks('mail me at alex@example.com or @x', 'linkify', { mentions: true }));
    expect(output).toBe('mail me at alex@example.com or @x');
  });

  it('links URLs and mentions together without corrupting either', () => {
    const output = stripReact(renderTextWithLinks('@alex check https://t.me/alphidrop now', 'linkify', { mentions: true }));
    expect(output).toContain('M[alex]@alex');
    expect(output).toContain('A[https://t.me/alphidrop]↗ t.me');
    expect(output).toContain(' now');
  });

  it('links hashtags to Discover search without changing their visible text', () => {
    const output = stripReact(renderTextWithLinks('Hello #VANTA community'));
    expect(output).toBe('Hello A[/discover?q=%23VANTA]#VANTA community');
  });

  it('links mentions and hashtags together in chat text', () => {
    const output = stripReact(renderTextWithLinks('@alex check #VANTA', 'linkify', { mentions: true, hashtags: true }));
    expect(output).toBe('M[alex]@alex check A[/discover?q=%23VANTA]#VANTA');
  });
});

describe('VANTA shared link appearance', () => {
  it('keeps mentions and hashtags gold after publishing without the blue URL class', () => {
    const nodes = renderTextWithLinks('@alex #VANTA', 'linkify', { mentions: true, hashtags: true });
    const anchors = nodes.filter(node => typeof node === 'object' && node !== null && 'type' in node && node.type === 'a');
    expect(anchors).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ type: ValidatedMention, props: { username: 'alex', children: '@alex' } });
    for (const anchor of anchors) expect(anchor).toMatchObject({ props: { className: 'vanta-inline-tag', style: { color: 'var(--vanta-gold-bright, #dfbd55)' } } });
  });
  it('supports a hostname-only mode for sensitive text surfaces', () => {
    expect(renderTextWithLinks('https://example.com', undefined, { richPreviews: false })[0]).toMatchObject({ props: { children: '↗ example.com' } });
  });
  it('uses a hostname rather than exposing a raw URL or query', () => {
    expect(linkPreviewLabel('https://example.com/private?value=secret')).toBe('example.com');
    expect(linkPreviewLabel('not a URL')).toBe('Open link');
    expect(stripReact(renderTextWithLinks('https://example.com/private'))).toBe('A[https://example.com/private]↗ example.com');
  });
});


describe('channel caption links', () => {
  it('keeps the exact referral URL inline without inserting a card between paragraphs', () => {
    const url = 'https://example.com/join?ref=abc&campaign=channel';
    const nodes = renderTextWithLinks('Join here: ' + url + '\nMore information', undefined, { preserveUrlText: true });
    expect(stripReact(nodes)).toBe('Join here: A[' + url + ']' + url + '\nMore information');
    expect(nodes[1]).toMatchObject({ props: { href: url, children: url } });
  });
  it('selects the first valid preview URL without dropping query parameters', () => {
    expect(channelPreviewHref('Join https://example.com/?ref=123\nhttps://other.example')).toBe('https://example.com/?ref=123');
    expect(channelPreviewHref('www.example.com')).toBe('https://www.example.com');
    expect(channelPreviewHref('https://user:pass@example.com')).toBeUndefined();
    expect(channelPreviewHref('plain text')).toBeUndefined();
  });
});
