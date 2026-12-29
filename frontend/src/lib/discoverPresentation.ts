// Preserve the source collection, so a Reel without a type field is still a
// Reel and a live stream without viewer counts is still a live stream.
type DiscoverItem = Record<string, any>;
type FeatureKind = 'live' | 'reel' | 'post' | 'creator';
export type DiscoverFeatureData = { kind: FeatureKind; item: DiscoverItem };

export function featuredContent(
  sources: { live: DiscoverItem[]; reels: DiscoverItem[]; trending: DiscoverItem[]; posts: DiscoverItem[]; creators: DiscoverItem[] },
  mediaOf: (item: DiscoverItem) => string,
  hasReelPoster?: (item: DiscoverItem) => boolean,
  hasPostPreview: (item: DiscoverItem) => boolean = item => Boolean(mediaOf(item)),
): DiscoverFeatureData | undefined {
  if (sources.live[0]) return { kind: 'live', item: sources.live[0] };
  const reel = hasReelPoster ? sources.reels.find(hasReelPoster) : sources.reels[0];
  if (reel) return { kind: 'reel', item: reel };
  const post = sources.trending.find(hasPostPreview) || sources.posts.find(hasPostPreview);
  if (post) return { kind: 'post', item: post };
  // A Reel without a poster is still reachable, but shouldn't displace a
  // confirmed media-backed feature. Don't fetch full videos just for a card.
  if (sources.reels[0]) return { kind: 'reel', item: sources.reels[0] };
  if (sources.creators[0]) return { kind: 'creator', item: sources.creators[0] };
}

export function featureCopy({ item, kind }: DiscoverFeatureData) {
  const creator = kind === 'creator' ? item : item.author || item.creator || item.user || item.host || item.owner || {};
  const text = (value: unknown) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  const name = text(creator.fullName) || text(creator.username);
  const candidates = kind === 'creator' ? [creator.fullName, creator.username] : [item.title, item.caption, item.content, item.description];
  const title = candidates.map(text).find(value => value && !/^untitled(?: reel| video)?$/i.test(value));
  const label = { live: 'Live', reel: 'Reel', post: 'Post', creator: 'Creator' }[kind];
  return {
    creator,
    title: title || (kind === 'creator' ? 'VANTA creator' : label),
    meta: [kind === 'creator' ? (creator.username ? '@' + creator.username : '') : name, label].filter(Boolean).join(' · '),
  };
}

// The post opener keeps its existing mixed-feed routing rules. For the known
// source collections, select the correct destination even without type fields.
export function featureDestination({ item, kind }: DiscoverFeatureData): string | undefined {
  if (kind === 'creator') return item.username ? '/profile/' + encodeURIComponent(item.username) : undefined;
  const id = String(item.id || '').replace(/^(video-|live-|community-|creator-)/, '');
  if (!id) return undefined;
  if (kind === 'reel') return '/reels?reel=' + encodeURIComponent(id);
  if (kind === 'live') return '/live/' + encodeURIComponent(id);
  return undefined;
}
