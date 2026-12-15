const TABS = new Set(['/home','/discover','/reels','/chat','/profile','/settings','/notifications','/balance','/wallet','/bookmarks','/creator','/live','/homes','/gifts']);
export function accountSwitchDestination(pathname: string): string {
  const top = '/' + pathname.split('/')[1];
  return TABS.has(top) ? top : '/home';
}
export function canRemountSwitchInPlace(pathname: string, search: string, hash: string, destination: string): boolean {
  // Only primary client-rendered product tabs can reuse the current Next route.
  // All deep links and query-bearing routes hard-navigate to their safe root.
  return ['/home','/discover','/reels','/chat','/profile','/settings'].includes(pathname) &&
    pathname === destination && !search && !hash;
}
