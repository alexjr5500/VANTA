const TABS = new Set(['/home','/discover','/reels','/chat','/profile','/settings','/notifications','/balance','/wallet','/bookmarks','/creator','/live','/homes','/gifts']);
export function accountSwitchDestination(pathname: string): string {
  const top = '/' + pathname.split('/')[1];
  return TABS.has(top) ? top : '/home';
}
