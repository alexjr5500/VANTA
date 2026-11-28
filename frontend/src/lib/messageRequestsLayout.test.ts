import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const screen = read('src/app/chat/requests/page.tsx');
const shell = read('src/components/AppLayout.tsx');

describe('message requests screen layout contract', () => {
  it('uses a non-bleeding header and its own bounded scroll container', () => {
    expect(screen).toContain('<PageHeader title="Message requests" back="/chat" className="px-3');
    expect(screen).not.toContain('<PageHeader sticky bleed');
    expect(screen).toContain('min-h-0 flex-1 overflow-y-auto overscroll-contain px-4');
    expect(screen).toContain('var(--vanta-native-safe-bottom,env(safe-area-inset-bottom,0px))');
    expect(shell).toContain("pathname === '/chat/requests' || pathname?.startsWith('/reels')");
  });
  it('retains existing protected send, review, open-chat and refresh endpoints', () => {
    expect(screen).toContain("apiGet<Inbox>('/api/messages/requests'");
    expect(screen).toContain("apiPost<RequestItem>('/api/messages/requests'");
    expect(screen).toContain("apiPut('/api/messages/requests/' + encodeURIComponent(item.id), { status }");
    expect(screen).toContain("apiPost<{ conversation: { id: string } }>('/api/messages/start'");
    expect(screen).toContain("aria-label=\"Refresh requests\"");
  });
  it('limits cancellation to pending requests and requires confirmation', () => {
    expect(screen).toContain("item.status === 'PENDING' && (confirmCancel === item.id");
    expect(screen).toContain("encodeURIComponent(item.id) + '/cancel'");
    expect(screen).toContain('Confirm cancel');
    expect(screen).toContain("CANCELLED: 'Cancelled'");
  });
});
