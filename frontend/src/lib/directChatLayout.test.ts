import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const chat = read('src/app/chat/page.tsx');
const css = read('src/app/globals.css');

describe('Direct messaging in-flow layout contract', () => {
  it('uses an explicit visible viewport height and an independent history scroller', () => {
    expect(chat).toContain('vanta-direct-screen h-[var(--chat-viewport-height,100dvh)] bottom-auto');
    expect(chat).toMatch(/ref=\{messagesViewportRef\}[^\n]+min-h-0 flex-1[^\n]+overflow-y-auto/);
    expect(chat).toContain("activeConv.type === 'direct' ? 'vanta-direct-composer relative' : 'sticky bottom-0'");
    expect(chat).toContain("selectedMessageIds.size > 0 ? (activeConv.type === 'direct' || activeConv.type === 'channel' ? null : (");
  });

  it('reserves search chrome and bounds results inside the visible conversation', () => {
    expect(chat).toContain('vanta-message-search shrink-0');
    expect(chat).toContain('vanta-message-search-results min-h-0 shrink-0 overflow-y-auto overscroll-contain');
    expect(chat).toContain('relative flex min-h-0 flex-1 basis-0 flex-col');
    expect(css).toContain('max-height: min(160px, calc(var(--chat-viewport-height, 100dvh) * .22))');
    expect(chat).toContain('useLayoutEffect(() => {\n    // Chat owns the viewport.');
    expect(chat).toContain("useLayoutEffect(() => {\n    const viewport = messagesViewportRef.current;\n    if (activeConv?.type !== 'direct'");
  });

  it('removes the overlapping floating chat architecture', () => {
    for (const old of ['vanta-floating-chat', '--chat-header-overlap', '--chat-composer-overlap']) {
      expect(chat).not.toContain(old);
      expect(css).not.toContain(old);
    }
    expect(css).toMatch(/\.vanta-direct-chat \.vanta-direct-wallpaper\s*\{[^}]*margin:\s*0;/);
    expect(css).toMatch(/\.vanta-direct-chat \.vanta-direct-selection-footer\s*\{[^}]*flex-shrink:\s*0;[^}]*margin:\s*0;/);
  });

  it('reserves native direct chat insets at the pane boundary and drops the keyboard-covered bottom inset', () => {
    expect(css).toMatch(/html\.vanta-native-chat-edge \.vanta-direct-chat\s*\{\s*padding-top:\s*var\(--vanta-chat-safe-top, 0px\);\s*padding-bottom:\s*var\(--vanta-chat-safe-bottom, 0px\);/);
    expect(css).toContain('html.vanta-native-chat-edge.vanta-keyboard-overlap .vanta-direct-chat { padding-bottom: 0; }');
    expect(css).toContain('html:not(.vanta-native-android) .vanta-direct-chat');
  });

  it('only follows layout resize when the reader is already near the latest messages', () => {
    expect(chat).toContain('const observer = new ResizeObserver(');
    expect(chat).toContain('if (initialScrollDoneRef.current && wasNearBottomRef.current) viewport.scrollTop = viewport.scrollHeight;');
    expect(chat).toContain('observer.disconnect();');
    expect(chat).toContain('geometry.height !== viewport.clientHeight || geometry.content !== viewport.scrollHeight');
    expect(chat).toContain('directScrollGeometryRef.current = null');
  });
  it('keeps intentional history anchors across viewport changes without native double anchoring', () => {
    expect(chat).toContain('shouldRecordChatScroll(geometry, viewport)');
    expect(chat).toContain('restoreChatAnchor(viewport, previous.anchor)');
    expect(chat).toContain('rememberDirectScroll(viewport)');
    expect(chat).toContain('jumpToChatMessage(original)');
    expect(css).toMatch(/\.vanta-direct-chat \.vanta-direct-wallpaper\s*\{[^}]*overflow-anchor:\s*none;/);
  });
  it('uses a separate jump control and observes both history and viewport size', () => {
    expect(chat).toContain('aria-label="Jump to latest message"');
    expect(chat).toContain('observer.observe(messagesContentRef.current)');
    expect(chat).toContain('captureChatAnchor(currentViewport)');
    expect(chat).toContain('restoreChatAnchor(viewport, pending.anchor)');
    expect(chat).not.toContain('.scrollIntoView(');
  });

  it('places the compact latest control outside message history and hides it when not relevant', () => {
    const jump = chat.slice(chat.indexOf('{/* In-flow jump row:'), chat.indexOf('{/* Message Input */}'));
    expect(jump).toContain("activeConv.type === 'direct' && awayFromLatest && messages.length > 0 && !selectedMessageIds.size && !detailsOpen && !mediaViewer");
    expect(jump).toContain('className="vanta-direct-latest-row"');
    expect(jump).toContain('<ArrowDown size={18} aria-hidden="true"/>');
    expect(jump).toContain('pendingNewMessage && <span');
    expect(jump).toContain('viewport.scrollTop = viewport.scrollHeight');
    expect(jump).toContain('rememberDirectScroll(viewport)');
    expect(jump).toContain('setAwayFromLatest(false)');
    expect(jump).toContain('setPendingNewMessage(false)');
    expect(jump).not.toContain('absolute');
    expect(chat).not.toContain("'Latest ↓'");
    expect(css).toMatch(/\.vanta-direct-latest-row\s*\{[^}]*position:\s*relative;[^}]*flex:\s*0 0 auto;/);
    expect(css).toMatch(/\.vanta-direct-latest-button\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;[^}]*box-shadow:\s*none;/);
  });

  it('uses native text rendering in direct, group and channel composers', () => {
    expect(chat).toMatch(/<MentionTextarea\s+nativeText\s+surfaceClassName=/);
    expect(chat).toContain('vanta-chat-native-composer-surface');
    expect(css).toContain('.vanta-chat-native-composer-surface textarea { display: block; }');
  });
  it('uses compact chat search and clears pending requests when returning to compose', () => {
    expect(chat).toContain('role="search" aria-label="Search conversation"');
    expect(chat).toContain('messageSearchAbortRef.current?.abort()');
    expect(chat).toContain('messageSearchAbortRef.current === controller && activeConversationRef.current === conversationId');
    expect(chat).toContain("messageSearchOpen && (searchingMessages || messageSearchOutcome !== 'idle')");
    expect(chat).toContain('if (messageSearchOpen) closeMessageSearch();');
    expect(chat).toContain('No matching messages');
    expect(css).toContain('.vanta-messaging-theme .vanta-chat-search-form:focus-within');
    expect(css).toMatch(/\.vanta-messaging-theme \.vanta-direct-input-row textarea:focus\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*none;/);
    expect(css).toContain('@media (forced-colors: active)');
  });

  it('standardizes direct message runs and displays a single timestamp outside every live bubble', () => {
    expect(chat).toContain('sharesChatMessageRun(previousMessage, msg)');
    expect(chat).toContain('!sharesChatMessageRun(msg, nextMessage)');
    expect(chat).toContain("const showMessageTime = activeConv.type !== 'direct' &&");
    expect(chat).toContain('className="vanta-message-time vanta-direct-message-meta"');
    expect(chat).toContain('chatCallKind(callLabel) === \'video\' ? Video : Phone');
    expect(chat).toContain('<CallRecordIcon size={16}');
    expect(chat).toContain('formatChatMessageTime(currentDate)');
    expect(css).toContain('.vanta-direct-chat .vanta-direct-message-item { margin-top: 8px; }');
    expect(css).toContain('.vanta-direct-chat .vanta-direct-message-run { margin-top: 3px; }');
  });

  it('keeps direct selection row geometry stable and excludes pending messages', () => {
    expect(chat).toContain("activeConv.type === 'direct' ? 'vanta-direct-selectable'");
    expect(chat).toContain("activeConv.type === 'direct' ? 'vanta-direct-selection-indicator' : 'left-2.5'");
    expect(css).toMatch(/\.vanta-direct-chat \.vanta-direct-wallpaper\.vanta-direct-selection-mode\s*\{[^}]*padding-inline:\s*0;/);
    expect(css).toMatch(/\.vanta-direct-selection-mode \.vanta-direct-message-item\s*\{[^}]*margin-top:\s*0;/);
    expect(css).toMatch(/\.vanta-direct-selection-mode \.vanta-direct-selectable\s*\{[^}]*width:\s*100%;[^}]*margin:\s*0;[^}]*border-radius:\s*0;/);
    expect(css).toMatch(/\.vanta-direct-chat \.vanta-direct-selected\s*\{[^}]*background:\s*var\(--active-soft\);[^}]*box-shadow:\s*none;[^}]*border-radius:\s*0;/);
    expect(chat).toContain('className="vanta-selection-toolbar"');
    expect(chat).toContain('aria-label="More selection actions"');
    expect(chat).toContain('vanta-direct-selected');
    expect(chat).toContain('Select all shown');
    expect(chat).toContain('if (messages.some(message => message.id === id && (message.pending || message.deletedAt))) return;');
    expect(css).toContain('.vanta-direct-chat .vanta-direct-selected');
  });
  it('keeps the direct reaction picker outside the scroller and away from the selection footer', () => {
    expect(chat).toContain('<ChatReactionPicker key=');
    expect(chat).toContain('data-chat-reaction-anchor=""');
    expect(chat).toContain("selectedMessageIds.size > 0 ? (activeConv.type === 'direct' || activeConv.type === 'channel' ? null : (");
    expect(chat).toContain("selectedReactionMessage && visibleReactions.length > 0 && <div");
    expect(css).toContain('.vanta-direct-chat .vanta-chat-reaction-picker');
  });
  it('reserves expression panel space and keeps media in the private attachment flow', () => {
    expect(chat).toContain('<ChatEmojiPanel key={activeConversation}');
    expect(chat).not.toContain('<EmojiPicker');
    expect(chat).toContain('input?.blur();');
    expect(chat).toContain('insertChatEmoji(messageInput, emoji, caret.start, caret.end)');
    expect(chat).toContain('draftConversationRef.current === activeConversation');
    expect(chat).toContain('chatMediaFile(media)');
    expect(chat).toContain('onMedia={sendChatPanelMedia}');
    const sendExpression = chat.slice(chat.indexOf('const sendChatPanelMedia = async'), chat.indexOf('const sendComposer ='));
    expect(sendExpression).toContain("await uploadAndSendMedia(drafts, '', undefined, true)");
    expect(sendExpression).toContain('expressionSendingRef.current');
    expect(sendExpression).not.toContain('setAttachmentDrafts(');
    expect(sendExpression).not.toContain('setComposerEmojiOpen(false)');
    expect(chat).toContain('if (!preserveComposer) {');
    expect(chat).toContain('fileName: draft.file.name, fileSize: draft.file.size');
    expect(chat).toContain('if (firstError || metas.length !== drafts.length)');
    expect(chat).toContain('preferences={expressionPreferences}');
    expect(css).toContain('.vanta-direct-chat .vanta-chat-emoji-panel');
  });
  it('uses an isolated direct conversation profile and existing history/privacy actions', () => {
    expect(chat).toContain('<DirectConversationInfo');
    expect(chat).toContain('buildDirectArchive(messages.map');
    expect(chat).toContain('onMute={toggleMute} onBlock={blockActiveUser}');
    expect(chat).toContain('onLoadMore={() => void loadOlderMessages()}');
    expect(chat).toContain('vanta-direct-info-shell overflow-hidden');
    expect(css).toContain('.vanta-direct-info-shell');
  });
  it('preserves original media in direct galleries and defers external media links', () => {
    expect(chat).toContain('<ChatMediaTile key={att.url}');
    expect(chat).toContain("activeConv.type === 'channel' || activeConv.type === 'direct' ? mediaAtts");
    expect(chat).toContain('album: directArchive.media');
    expect(chat).toContain('fileSize={att.fileSize}');
    expect(chat).toContain('Open link</span>');
    expect(css).toContain('.vanta-direct-chat .vanta-direct-media-grid');
  });
});
