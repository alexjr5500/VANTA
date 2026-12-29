/** The shell's five permanent destinations, including their nested routes. */
export const PRIMARY_NAVIGATION = [
  { href: '/home', key: 'home', label: 'Home' },
  { href: '/discover', key: 'discover', label: 'Discover' },
  { href: '/reels', key: 'reels', label: 'Reels' },
  { href: '/chat', key: 'chat', label: 'Chat' },
  { href: '/profile', key: 'profile', label: 'Profile' },
] as const;

export type PrimaryNavKey = typeof PRIMARY_NAVIGATION[number]['key'];

/** Derive selection from the committed route; secondary pages select no icon. */
export function activePrimaryNavigation(pathname: string | null | undefined): PrimaryNavKey | null {
  return PRIMARY_NAVIGATION.find(({ href }) => pathname === href || pathname?.startsWith(href + '/'))?.key ?? null;
}
