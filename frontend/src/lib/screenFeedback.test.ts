import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');

describe('screen feedback interaction contracts', () => {
  it('shares explicit error, empty and retry controls for feeds', () => {
    const ui = read('components/ui/ScreenFeedback.tsx');
    expect(ui).toContain("kind === 'error' ? 'alert' : 'status'");
    expect(ui).toContain('min-h-11');
    for (const path of ['app/home/page.tsx', 'app/discover/page.tsx']) {
      expect(read(path)).toContain('<ScreenFeedback kind="error"');
    }
  });
  it('never shows an unexplained Reels retry state', () => {
    expect(read('app/reels/page.tsx')).toContain('<State error title="Couldn’t load Reels."');
    expect(read('app/reels/page.tsx')).not.toContain('<State title="" copy=""');
  });
  it('labels key loading and failure states', () => {
    expect(read('app/chat/page.tsx')).toContain('aria-label="Loading chats"');
    expect(read('app/communities/[id]/page.tsx')).toContain('role="alert" className="text-xl font-semibold">Community unavailable');
    expect(read('app/balance/page.tsx')).toContain('aria-label="Loading balance"');
    expect(read('app/gift-store/page.tsx')).toContain('role={loading ? "status" : "alert"}');
  });
  it('keeps compliance selection and search controls accessible', () => {
    expect(read('app/admin/compliance/page.tsx')).toContain('aria-pressed={activeTab === tab.id}');
    expect(read('app/bookmarks/page.tsx')).toContain('aria-label="Search saved posts or creators"');
    expect(read('app/explore/page.tsx')).toContain('back="/discover"');
  });
});
