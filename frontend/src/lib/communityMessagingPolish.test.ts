import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const chat = read('src/app/chat/page.tsx');
const css = read('src/app/globals.css');

describe('Group and channel messaging presentation contracts', () => {
  it('offers a dedicated group management hub with permission-gated destinations', () => {
    expect(chat).toContain("initialTab: ChannelManagementTab | 'hub' = 'hub'");
    expect(chat).toContain('Back to management sections');
    for (const item of [
      "label: 'Information', icon: Info, visible: canEditEntityInfo",
      "label: 'Members', icon: Users, visible: canManageEntityMembers",
      "label: 'Permissions', icon: Shield, visible: canManageEntityPermissions",
      "label: 'Reactions & welcome', icon: Smile, visible: canManageEntityPermissions",
      "label: 'Ownership', icon: Crown, visible: isManagedOwner",
      "label: 'Statistics', icon: BarChart3, visible: canViewEntityInsights",
    ]) expect(chat).toContain(item);
    expect(chat).not.toContain('vanta-community-settings-nav sticky');
  });
  it('uses the expression picker for group and direct chats and gold composer actions', () => {
    expect(chat).toContain("activeConv.type !== 'channel' && composerEmojiOpen");
    expect(css).toContain('.vanta-group-chat .vanta-direct-primary-action');
    expect(chat).not.toContain('bg-[#2b9de4]');
  });
  it('removes the redundant read-only channel footer while keeping header actions', () => {
    expect(chat).not.toContain('Only channel administrators can publish posts.');
    expect(chat).toContain('aria-label="Channel actions"');
    expect(chat).toContain('Mute notifications');
    expect(chat).toContain('aria-label="Search chat"');
    expect(chat).toContain('const canPublish =');
  });
  it('prevents navigation flashes and double native group info insets', () => {
    expect(chat).toContain('data-chat-conversation-open=');
    expect(css).toContain('body:has(.chat-screen[data-chat-conversation-open="true"]) nav[aria-label="Mobile navigation"]');
    expect(css).toMatch(/\.vanta-conversation-info:not\(\.vanta-channel-info\)\s*\{[^}]*padding-top: 0 !important/);
  });
});


describe('Full-screen chat creation contracts', () => {
  const fab = read('src/components/messages/MessageFab.tsx');
  it('shares the visible chat viewport and keeps footer outside the scrolling content', () => {
    expect(chat).toContain('vanta-entity-create vanta-chat-create-surface');
    expect(fab).toContain('vanta-new-message vanta-chat-create-surface');
    expect(css).toContain('height: var(--chat-viewport-height, 100dvh) !important');
    expect(css).toContain('.vanta-chat-create-surface > footer { flex: 0 0 auto; }');
    expect(css).toContain('body:has(.chat-screen[data-chat-create-open="true"]) nav[aria-label="Mobile navigation"]');
  });
  it('keeps the parent new message screen open when navigating to entity creation', () => {
    expect(chat).toContain('open={newMessageOpen}');
    expect(chat).toContain('onOpenChange={setNewMessageOpen}');
    expect(fab).toContain('searchRef.current?.blur(); onNewGroup();');
    expect(fab).toContain('searchRef.current?.blur(); onNewChannel();');
    expect(fab).not.toContain('focusTimer');
    expect(chat).toContain('if (newMessageOpen) return handled(() => setNewMessageOpen(false));');
  });
  it('anchors the group auto-delete options without a native select or modal backdrop', () => {
    expect(chat).not.toContain('<select aria-label="Auto delete messages"');
    expect(chat).toContain('ref={autoDeleteAnchorRef} className="relative"');
    expect(chat).toContain('aria-expanded={autoDeleteMenuOpen}');
    expect(chat).toContain('id="group-auto-delete-options"');
    expect(chat).toContain('absolute right-0 z-30 w-56 max-w-full');
    expect(chat).toContain("boxShadow: 'none'");
    expect(chat).toContain("'bottom-full mb-1' : 'top-full mt-1'");
    expect(chat).toContain("document.addEventListener('pointerdown', onOutside)");
    expect(chat).toContain("event.key === 'Escape'");
    expect(chat).toContain('aria-pressed={autoDeleteValue === option.value}');
    for (const value of ['0', '86400', '604800', '2592000', 'custom']) {
      expect(chat).toContain("value: '" + value + "'");
    }
    expect(chat).toContain('aria-label="Custom auto delete days"');
    expect(chat).toContain("...(createType === 'group' ? { autoDeleteSeconds } : {})");
  });
  it('keeps Requests at the left of the chat header and leaves the filters and notifications intact', () => {
    const header = chat.slice(chat.indexOf('{/* Conversation List */}'), chat.indexOf('{/* Search */}', chat.indexOf('{/* Conversation List */}')));
    expect(header).not.toContain('>Chats</h1>');
    expect(header).toMatch(/<div className="flex items-center gap-3">\s*<button[^\n]+aria-label="Message requests"/);
    expect(header).toContain("router.push('/chat/requests')");
    expect(header).toContain('aria-label="Open notifications"');
    expect(chat).toContain("value === 'all' ? 'Chats'");
  });
  it('prevents stale username search responses and keeps the auto-delete value readable', () => {
    expect(chat).toContain('const requestId = ++newChatSearchRequestRef.current');
    expect(chat).toContain('if (requestId === newChatSearchRequestRef.current) setNewChatResults');
    expect(chat).toContain('min-h-12 w-full rounded-xl border');
    expect(css).toContain('.vanta-entity-create textarea { resize: none; }');
  });
});


describe('Community administration access', () => {
  it('limits management UI to owners and administrators', () => {
    expect(chat).toContain("const canEditEntity = Boolean(isGroupPrivileged || isChannelPrivileged)");
    expect(chat).toContain("editEntityOpen && canEditEntity && activeConv");
    expect(chat).not.toContain("managedEntity?.permissions?.changeGroupInfo");
    expect(chat).not.toContain("'Change group info'");
    expect(chat).toMatch(/const isChannelPrivileged =[^\n]+\['OWNER', 'ADMIN'\]/);
  });
});
