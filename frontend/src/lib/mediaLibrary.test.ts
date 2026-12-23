import { afterEach, expect, it, vi } from 'vitest';
import { library, rankPage, remember, signal } from './mediaLibrary';
import { reelPreload } from './reelPlayback';
import { shouldMountReelVideo } from './reelMediaPolicy';
afterEach(() => vi.unstubAllGlobals());
it('warms two upcoming reels only for an active fast feed', () => {
  expect([2,3,4,5].map(i => reelPreload(i,2,false,true,true,true))).toEqual(['auto','auto','metadata',null]);
  expect(shouldMountReelVideo(4,2,true,false,true)).toBe(true);
  expect(shouldMountReelVideo(4,2,true,true,true)).toBe(false);
  expect(reelPreload(3,2,false,true,false,true)).toBeNull();
});
it('keeps history per account, updates positions and ranks unseen posts first', () => {
  const store = new Map<string,string>();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', { getItem: (key:string) => store.get(key), setItem: (key:string,value:string) => store.set(key,value) });
  remember('a','watched','/reels/1',5);
  remember('a','watched','/reels/1',9);
  expect(library('a').watched).toMatchObject([{position:9}]);
  expect(library('b').watched).toEqual([]);
  signal('a','/reels/1','one',2,true);
  const rows = [{id:1,author:'one'}, {id:2,author:'two'}, {id:3,author:'one'}];
  expect(rankPage(rows,library('a'),item=>'/reels/'+item.id,item=>item.author).map(i=>i.id)).toEqual([3,2,1]);
});
