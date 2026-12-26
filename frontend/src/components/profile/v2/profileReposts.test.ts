import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const hub = readFileSync(path.resolve(__dirname, 'CreatorHubPage.tsx'), 'utf8');

describe('profile reposts', () => {
  it('does not display reposted or saved reply collections on any profile', () => {
    expect(hub).not.toMatch(/ProfileReplies|Reply collections|Reposted replies|Saved replies|profile-replies/i);
  });

  it('keeps the ordinary reposts tab, endpoint and content renderer', () => {
    expect(hub).toContain("id: 'reposts', label: 'Reposts'");
    expect(hub).toContain("tab === 'reposts') return");
    expect(hub).toContain('<ProfileContent tab={tab} rows={content[tab]}');
  });
});
