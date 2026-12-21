import { describe, expect, it } from 'vitest';
import { intentPath, parseIntent, postActions, resumeIntent } from './socialIntent';

describe('VANTA social intents', () => {
  for (const action of ['follow', 'join', ...postActions] as const) {
    it('resumes ' + action + ' after sign-in at the correct target', () => {
      const [key, page] = action === 'follow' ? ['username','profile'] : action === 'join' ? ['communityId','communities'] : ['postId','post'];
      const path = '/intent/' + action + '?' + key + '=alex_1';
      expect(intentPath(action,'alex_1')).toBe(path);
      const login = new URL(resumeIntent(path, false)!, 'https://vanta.test');
      expect(login.pathname).toBe('/login');
      expect(resumeIntent(login.searchParams.get('next')!, true)).toBe('/' + page + '/alex_1?intent=' + action);
    });
  }
  it.each(['/intent/like?postId=', '/intent/follow?username=../', '/intent/like?postId=x&postId=y',
    '/intent/share?postId=x&redirect=https://example.com', '/intent/delete?postId=x',
    '/intent/join?communityId=invite-secret', '/intent/reply?username=ceo',
    '/intent/like?postId=%2fadmin', '//example.com/intent/follow?username=ceo',
    '/intent/follow?username=' + 'a'.repeat(31), '/intent/bookmark?postId=x#other',
  ])('rejects %s', path => expect(parseIntent(path)).toBeNull());
});
