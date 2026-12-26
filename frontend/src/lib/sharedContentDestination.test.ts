import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sharedContentDestination } from './sharedContentDestination';

describe('shared content sign-in continuation', () => {
  it.each(['/home', '/reels', '/live', '/homes', '/profile/alex_1', '/post/post-1', '/reels/reel-1',
    '/homes/home-1', '/live/stream-1', '/stories/owner-1?start=story-2', '/communities/invite-' + 'a'.repeat(64),
    '/intent/follow?username=alex_1', '/intent/join?communityId=community-1', '/intent/like?postId=post-1',
    '/intent/repost?postId=x', '/intent/bookmark?postId=x', '/intent/reply?postId=x', '/intent/share?postId=x'])
  ('preserves %s across sign in', path => {
    expect(sharedContentDestination(path)).toBe(path);
    const login = new URL('/login?next=' + encodeURIComponent(path), 'https://vanta.test');
    expect(sharedContentDestination(login.searchParams.get('next')!)).toBe(path);
  });

  it('discards unsupported parameters and retains only a unique validated story start', () => {
    expect(sharedContentDestination('/post/post-1/?intent=like&next=https://bad.example#frag')).toBe('/post/post-1');
    expect(sharedContentDestination('/stories/owner-1?utm_source=test&start=story-2')).toBe('/stories/owner-1?start=story-2');
    expect(sharedContentDestination('/stories/owner-1?start=story-2&start=story-3')).toBe('/stories/owner-1');
    expect(sharedContentDestination('/stories/owner-1?start=%2Fadmin')).toBe('/stories/owner-1');
  });

  it.each(['//evil.example/post/x', 'https://evil.example/post/x', '/profile/editprofile', '/profile/settings',
    '/profile/wallet', '/profile/ab', '/homes/manage', '/live/go-live', '/post/..', '/post/%2fadmin',
    '/post/x/reply', '/admin', '/download', '/login', '/chat', '/intent/like?postId=x&postId=y',
    '/intent/join?communityId=invite-secret', '/intent/like?postId=x#frag', '/intent/delete?postId=x'])
  ('rejects %s', path => expect(sharedContentDestination(path)).toBeNull());

  it('declares verified HTTPS filters for both hosts and every supported share family', () => {
    const manifest = readFileSync(resolve(process.cwd(), '../android/app/src/main/AndroidManifest.xml'), 'utf8');
    const filters = Array.from(manifest.matchAll(/<intent-filter android:autoVerify="true">([\s\S]*?)<\/intent-filter>/g), match => match[1]);
    expect(filters).toHaveLength(2);
    for (const host of ['vanta-nu.vercel.app', 'vanta-frontend-production-26cc360d.up.railway.app']) {
      const filter = filters.find(value => value.includes('android:host="' + host + '"'))!;
      expect(filter).toContain('android:scheme="https"');
      expect(filter).toContain('android.intent.category.BROWSABLE');
      for (const prefix of ['/profile/', '/post/', '/reels/', '/homes/', '/live/', '/stories/', '/communities/', '/intent/']) {
        expect(filter).toContain('android:pathPrefix="' + prefix + '"');
      }
      for (const excluded of ['/download', '/login', '/admin', '/checkout', '/api']) expect(filter).not.toContain('android:pathPrefix="' + excluded);
    }
    const activity = readFileSync(resolve(process.cwd(), '../android/app/src/main/java/com/vanta/app/MainActivity.kt'), 'utf8');
    expect(activity).toContain('if (intent?.action == Intent.ACTION_VIEW) publicLinkRoute(intent) else notificationRoute(intent)');
    expect(activity).toContain('PublicAppLink.resolve(it)');
    expect(activity).toContain('val initialRoute = incomingRoute(intent)');
    expect(activity).toContain('val route = incomingRoute(intent)');
  });
});
