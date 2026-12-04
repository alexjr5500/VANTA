import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const css = read('src/app/globals.css');
const chat = read('src/app/chat/page.tsx');
const calls = read('src/components/messages/ChatCallOverlay.tsx');
const banner = read('src/components/messages/IncomingCallBanner.tsx');
const gallery = read('src/components/messages/ChannelMediaGallery.tsx');
const picker = read('src/components/messages/ChatEmojiPanel.tsx');
describe('Direct messaging final polish contracts', () => {
  it('shares messaging tokens without changing global theme preferences', () => {
    expect(css).toContain('--chat-wall: var(--background)');
    expect(css).toContain('--chat-accent: var(--active)');
    expect(css).toContain('--info-accent: var(--chat-accent-ink)');
    expect(css).toContain('.vanta-direct-chat { background: var(--background); }');
    expect(css).toMatch(/\.vanta-direct-chat \.vanta-direct-wallpaper\s*\{[^}]*background-color:\s*var\(--background\) !important;[^}]*background-image:\s*none !important;/);
    expect(css).not.toContain('/media/chat-doodles.svg');
    expect(css).toMatch(/\.vanta-direct-chat \.vanta-direct-header,\s*\.vanta-direct-chat \.vanta-direct-selection-header\s*\{[^}]*background:\s*var\(--background\) !important;/);
    expect(css).toMatch(/\.vanta-direct-chat \.vanta-direct-composer,\s*\.vanta-direct-chat \.vanta-direct-selection-footer\s*\{[^}]*background:\s*var\(--background\) !important;/);
    expect(css).not.toContain('--chat-accent: #7236c9');
    expect(chat).toContain("'vanta-messaging-theme'");
    expect(calls).toContain('bg-[var(--chat-wall)]');
  });
  it('uses anchored, shadowless direct-chat dropdowns without a modal backdrop', () => {
    expect(chat).toContain('id="vanta-call-dropdown"');
    expect(chat).toContain('id="vanta-conversation-dropdown"');
    expect(chat).toContain('vanta-direct-call-menu vanta-direct-header-dropdown');
    expect(chat).toContain('vanta-direct-more-menu vanta-direct-header-dropdown');
    expect(chat).not.toContain('vanta-direct-action-sheet');
    expect(css).not.toContain('vanta-direct-action-sheet');
    expect(css).toMatch(/\.vanta-direct-chat \.vanta-direct-header-dropdown\s*\{[^}]*position:\s*absolute;[^}]*top:\s*calc\(100% \+ 6px\);[^}]*box-shadow:\s*none !important;[^}]*backdrop-filter:\s*none;/);
    expect(chat).toContain("document.addEventListener('pointerdown', outside, true)");
    expect(chat).toContain("document.removeEventListener('pointerdown', outside, true)");
    expect(chat).toContain('setDirectMenuOpen(false); setCallMenuOpen(value => !value);');
    expect(chat).toContain('setDirectMenuOpen(value => !value);');
    const menu = chat.slice(chat.indexOf('id="vanta-conversation-dropdown"'), chat.indexOf('id="vanta-conversation-dropdown"') + 3200);
    for (const action of ['Search chat', 'Mute notifications', 'View profile', 'Block account', 'Report account']) expect(menu).toContain(action);
  });
  it('aligns the call and more disclosures and removes persistent touch highlights', () => {
    expect(chat).toContain('relative flex items-center gap-1 vanta-direct-header-actions');
    expect(chat.match(/className="vanta-direct-dropdown-trigger"/g)).toHaveLength(2);
    expect(chat.match(/className="vanta-direct-dropdown-anchor"/g)).toHaveLength(2);
    expect(chat).toContain("document.addEventListener('focusin', focusOutside)");
    expect(chat).toContain("document.removeEventListener('focusin', focusOutside)");
    expect(chat).toContain('.current?.focus({ preventScroll: true })');
    expect(css).toContain('.vanta-direct-chat .vanta-direct-dropdown-anchor { position: static; }');
    expect(css).toMatch(/\.vanta-direct-dropdown-trigger\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/);
    expect(css).toContain('.vanta-direct-dropdown-trigger:is(:hover,:active,[aria-expanded="true"])');
    expect(css).toMatch(/\.vanta-direct-header-dropdown\s*\{[^}]*right:\s*0;[^}]*padding:\s*2px;/);
    expect(css).toContain('@media (hover: hover) and (pointer: fine)');
  });

  it('honors reduced motion for chat, incoming calls and call overlays', () => {
    for (const component of [chat, calls, banner]) {
      expect(component).toContain('useReducedMotion()');
      expect(component).toContain('initial={reduceMotion ? false');
    }
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });
  it('provides explicit focus targets and controls on small screens', () => {
    expect(chat).toContain('aria-label="Message"');
    expect(chat).toContain('aria-label="Search this chat"');
    expect(chat).toContain('aria-label={selectedMessageIds.size > 0');
    expect(css).toContain('--chat-target: 44px');
    expect(css).toContain('@media (max-width: 360px)');
    expect(css).toContain('grid-template-columns: repeat(auto-fit,minmax(44px,1fr))');
    expect(css).toContain('grid-template-columns: repeat(auto-fit, minmax(44px, 1fr));');
    expect(picker).toContain('vanta-expression-emoji-grid');
    expect(picker).toContain('vanta-expression-gif-grid');
    expect(picker).toContain('vanta-expression-sticker-grid');
  });
  it('keeps separate inset ownership for native legacy, global edge and gallery', () => {
    expect(css).toContain('html.vanta-native-android:not(.vanta-native-global-edge)');
    expect(css).toContain('--chat-safe-top: var(--vanta-edge-safe-top, 0px)');
    expect(css).toContain('html.vanta-native-chat-edge.vanta-keyboard-overlap .vanta-direct-chat { padding-bottom: 0; }');
    expect(gallery).toContain('vanta-direct-media-viewer');
    expect(css).toContain('.vanta-direct-media-viewer > footer { padding-bottom: max(12px,var(--chat-safe-bottom)); }');
  });
  it('limits transform promotion to the actively swiped message', () => {
    expect(chat).toContain("swipeOffset?.id === msg.id && 'will-change-transform'");
    expect(chat).not.toContain('select-none will-change-transform');
  });
  it('limits obsolete conversation work and defers offscreen shared posts', () => {
    const quote = read('src/components/social/QuoteEmbed.tsx');
    expect(chat).toContain('historyAbortRef.current?.abort()');
    expect(chat).toContain('signal: controller.signal');
    expect(chat).toContain('!controller.signal.aborted');
    expect(chat).toContain('const messagePresentation = useMemo(');
    expect(chat).toContain("defer={activeConv.type === 'direct'}");
    expect(quote).toContain('if (!shouldLoad) return;');
    expect(quote).toContain('observer.disconnect()');
    expect(chat).toContain('loading={index < 8 ? "eager" : "lazy"}');
  });
  it('shows poll progress from upload start and prevents cross-chat completion', () => {
    const poll = chat.slice(chat.indexOf('const submitPoll = async'), chat.indexOf('const voteOnPoll'));
    expect(poll.indexOf('setPollSubmitting(true)')).toBeLessThan(poll.indexOf('await apiUpload'));
    expect(poll).toContain('if (activeConversationRef.current !== conversationId) return;');
    expect(poll).toContain('setPollSubmitting(false)');
    expect(chat).toContain('disabled={pollSubmitting || specialSending}');
  });
  it('keeps media playback and profile rendering lightweight', () => {
    const player = read('src/components/messages/ChatMediaPlayer.tsx');
    const info = read('src/components/messages/DirectConversationInfo.tsx');
    expect(player).toContain('preload="none" className="hidden"');
    expect(player).toContain('request !== playRequestRef.current');
    expect(player).toContain('if (playingVoice === audio && !audio.paused) analyze()');
    expect(gallery).toContain('next===index');
    expect(gallery).not.toContain('border-violet-400');
    expect(info).toContain('p.media.slice(0, visibleCount)');
    expect(info).toContain('Show more {tab}');
    expect(chat).toContain('vanta-direct-attachment-actions');
    expect(chat).not.toContain('initial={reduceMotion ? false : { scale: 0 }}');
    expect(css).toContain('grid-template-columns: repeat(4, minmax(0,1fr));');
  });
});


describe('Messaging interface consistency contracts', () => {
  it('uses the visible viewport for the entire chat workspace', () => {
    expect(chat).toContain('chat-screen fixed inset-x-0 top-[var(--chat-viewport-offset,0px)] h-[var(--chat-viewport-height,100dvh)] bottom-auto');
    expect(css).toContain('.vanta-group-chat .vanta-chat-composer');
    expect(css).toContain('html.vanta-keyboard-overlap.vanta-native-global-edge:not(.vanta-native-chat-edge) .chat-screen { padding-bottom: 0; }');
  });
  it('uses existing theme tokens for call banners and shared messaging surfaces', () => {
    for (const color of ['#8b5cf6', '#a78bfa', '#c4a7ff']) expect(banner).not.toContain(color);
    expect(banner).toContain('bg-[var(--chat-chrome)]');
    expect(css).not.toContain('--chat-wall: #122332');
    expect(css).not.toContain('--chat-wall: #e6edf3');
    expect(css).toContain('.vanta-chat-list input { background: var(--surface-secondary)');
  });
});
