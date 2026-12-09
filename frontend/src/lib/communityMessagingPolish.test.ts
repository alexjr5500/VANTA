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
