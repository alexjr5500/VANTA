import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ChannelSelectionBar from './ChannelSelectionBar';

const noop = () => {};
const props = { count: 1, allSelected: false, canCopy: true, onClose: noop, onToggleAll: noop, onCopy: noop, onShareText: noop };

describe('channel selection controls', () => {
  it('renders explicit text actions and only permission-granted management actions', () => {
    const html = renderToStaticMarkup(<ChannelSelectionBar {...props}/>);
    expect(html).toContain('1 selected');
    expect(html).toContain('Copy selected post text');
    expect(html).toContain('Share selected post text');
    expect(html).not.toContain('>Delete<');
    expect(html).not.toContain('>Edit<');
    expect(html).not.toContain('>Reply<');
    expect(html).not.toContain('Forward');
  });
  it('opens the real sharing panel for media-only selections', () => {
    const html = renderToStaticMarkup(<ChannelSelectionBar {...props} canCopy={false} onShare={noop}/>);
    expect(html).toContain('aria-label="Open sharing panel"');
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*aria-label="Open sharing panel"/);
  });
  it('exposes publisher/moderator actions supplied by the chat permission gates', () => {
    const html = renderToStaticMarkup(<ChannelSelectionBar {...props} count={3} allSelected onReply={noop} onEdit={noop} onDelete={noop}/>);
    expect(html).toContain('3 selected');
    expect(html).toContain('Clear all');
    for (const action of ['Reply','Edit','Delete']) expect(html).toContain(action);
  });
  it('disables text actions when the selection has no text, e.g. media-only posts', () => {
    const html = renderToStaticMarkup(<ChannelSelectionBar {...props} canCopy={false}/>);
    expect(html).toMatch(/<button[^>]*disabled[^>]*aria-label="Copy selected post text"/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*aria-label="Share selected post text"/);
  });
  it('uses channel-specific presentation, permitted anchored reactions and stable engagement', () => {
    const chat = readFileSync(resolve(process.cwd(),'src/app/chat/page.tsx'),'utf8');
    const css = readFileSync(resolve(process.cwd(),'src/app/globals.css'),'utf8');
    expect(chat).toContain('<ChannelSelectionBar count={selectedMessageIds.size}');
    expect(chat).toContain("activeConv.type === 'direct' || activeConv.type === 'channel') && selectedReactionMessage");
    expect(chat).toContain('onReact={reaction => reactToMessage(selectedReactionMessage, reaction)} onSuccess={closeMessageSelection}');
    expect(chat).toContain('onDelete={canDeleteSelection ? requestDeleteSelectedMessages : undefined}');
    expect(chat).toContain('<fieldset disabled={selectedMessageIds.size > 0}');
    expect(chat).toContain('data-channel-media-button=');
    expect(chat).toContain("activeConv.type === 'channel' && total === 1 ? 'vanta-channel-single-media'");
    expect(css).toMatch(/\.vanta-channel-screen \.vanta-chat-reaction-picker\s*\{[^}]*background: var\(--channel-card\)/);
    expect(css).toContain('.vanta-channel-single-media img');
  });
});
