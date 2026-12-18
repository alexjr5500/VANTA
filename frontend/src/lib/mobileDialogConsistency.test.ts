import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('Mobile dialog consistency contract', () => {
  it('uses a VANTA popup for notification categories, with the selected category indicated', () => {
    const page = readFileSync('src/app/notifications/page.tsx', 'utf8');
    expect(page).not.toContain('<select');
    expect(page).toContain('aria-haspopup="dialog" aria-expanded={categoryOpen}');
    expect(page).toContain('<VantaPopup title="Notification category"');
    expect(page).toContain('aria-pressed={selected}');
    expect(page).toContain('setFilterId(filter.id); setCategoryOpen(false);');
  });

  it('requires a VANTA confirmation for member actions, validates current context and keeps permission checks', () => {
    const page = readFileSync('src/app/chat/page.tsx', 'utf8');
    const actions = page.slice(page.indexOf('const requestMemberAction'), page.indexOf('const defaultPermission'));
    expect(actions).not.toContain('window.confirm');
    expect(actions).toContain('action.conversationId');
    expect(actions).toContain('entityInfoRequestRef.current !== action.requestId');
    expect(actions).toContain('action.userId === managedEntity?.ownerId');
    expect(actions).toContain('!canRemoveEntityMembers');
    expect(actions).toContain('!isManagedOwner');
    expect(page).toContain('onClick={() => void confirmMemberAction()}');
    expect(page).toContain('onClose={() => setMemberAction(null)}');
  });
});
