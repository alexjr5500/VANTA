import { parseIntent } from './socialIntent';

// Match only public share destinations that the Android router supports.
// Do not retain arbitrary query strings, private routes, or external URLs.
const feeds = new Set(['/home', '/reels', '/homes', '/live']);
const reservedProfiles = new Set(['achievements', 'activity', 'editprofile', 'schedule', 'settings', 'wallet']);
const reservedHomes = new Set(['create', 'manage', 'saved']);

export function sharedContentDestination(raw: string): string | null {
  if (raw.length > 4096 || /[\u0000-\u0020\\]/.test(raw) || !raw.startsWith('/') || raw.startsWith('//')) return null;
  if (parseIntent(raw)) return raw;
  const [withoutHash] = raw.split('#', 1);
  const [path, ...queryParts] = withoutHash.split('?');
  const normalized = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  if (feeds.has(normalized)) return normalized;
  const match = /^\/(profile|post|reels|homes|live|stories|communities)\/([A-Za-z0-9_-]{1,128})$/.exec(normalized);
  if (!match) return null;
  const [, kind, id] = match;
  if (kind === 'profile' && (!/^[A-Za-z0-9_-]{3,30}$/.test(id) || reservedProfiles.has(id.toLowerCase()))) return null;
  if (kind === 'homes' && reservedHomes.has(id.toLowerCase())) return null;
  if (kind === 'live' && id.toLowerCase() === 'go-live') return null;
  if (kind === 'stories') {
    const starts = queryParts.join('?').split('&').filter(part => part.startsWith('start='));
    if (starts.length === 1 && /^start=[A-Za-z0-9_-]{1,128}$/.test(starts[0])) return normalized + '?' + starts[0];
  }
  return normalized;
}
