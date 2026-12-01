import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChannelIdentity, ChannelAction, ChannelMediaPreview } from './ChannelPresentation';

describe('channel presentation', () => {
  it('renders real subscriber counts including zero, never a fabricated count', () => {
    expect(renderToStaticMarkup(<ChannelIdentity name="News" count={0}/>)).toContain('0 subscribers');
    const missing = renderToStaticMarkup(<ChannelIdentity name="News"/>);
    expect(missing).toContain('Broadcast channel');
    expect(missing).not.toContain('1 subscribers');
  });
  it('uses the supplied channel identity and optional handle', () => {
    const html = renderToStaticMarkup(<ChannelIdentity name="News" description="Daily updates" handle="news" count={42}/>);
    expect(html).toContain('Daily updates');
    expect(html).toContain('@news');
    expect(html).toContain('42 subscribers');
  });
  it('renders an accessible non-submit action with pressed state', () => {
    const html = renderToStaticMarkup(<ChannelAction pressed={true} onClick={() => {}}>Unmute</ChannelAction>);
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Unmute');
  });
  it('shows a fallback for missing media rather than a blank player', () => {
    const html = renderToStaticMarkup(<ChannelMediaPreview type="VIDEO"/>);
    expect(html).toContain('Preview unavailable');
    expect(html).not.toContain('<video');
    expect(html).not.toContain('Open media to try again');
  });
  it('preserves image alternative text and inline muted video previews', () => {
    expect(renderToStaticMarkup(<ChannelMediaPreview url="/photo.png" type="IMAGE" name="Announcement"/>)).toContain('alt="Announcement"');
    const video = renderToStaticMarkup(<ChannelMediaPreview url="/video.mp4" type="VIDEO"/>);
    expect(video).toContain('preload="metadata"');
    expect(video).toContain('muted=""');
  });
});
