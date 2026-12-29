import { useCallback, useState } from 'react';
import { ChevronRight, Compass, Play, Radio } from 'lucide-react';
import VideoThumbnail from '@/components/social/VideoThumbnail';
import Avatar from '@/components/ui/Avatar';
import { featureCopy, type DiscoverFeatureData } from '@/lib/discoverPresentation';
import { isVideoMediaSource, videoPosterCandidates } from '@/lib/postVideoPoster';
import { resolveMediaUrl } from '@/lib/mediaUrl';

type Props = {
  feature?: DiscoverFeatureData;
  mediaOf: (item: DiscoverFeatureData['item']) => string;
  videoSourceOf: (item: DiscoverFeatureData['item']) => string;
  thumbnailOf: (item: DiscoverFeatureData['item']) => string;
  open: () => void;
};

/** Only reserve a large media card for an actual preview. Missing or failed
 * media stays discoverable as a compact, clearly tappable content row. */
export function DiscoverFeature({ feature, mediaOf, videoSourceOf, thumbnailOf, open }: Props) {
  if (!feature) return null;
  return <FeatureCard key={JSON.stringify([feature.kind, feature.item.id, mediaOf(feature.item), videoSourceOf(feature.item), thumbnailOf(feature.item)])} feature={feature} mediaOf={mediaOf} videoSourceOf={videoSourceOf} thumbnailOf={thumbnailOf} open={open}/>;
}

function FeatureCard({ feature, mediaOf, videoSourceOf, thumbnailOf, open }: Props & { feature: DiscoverFeatureData }) {
  const [failed, setFailed] = useState(false);
  const markUnavailable = useCallback(() => setFailed(true), []);
  const { item, kind } = feature;
  const { title, meta, creator } = featureCopy(feature);
  const image = mediaOf(item);
  const video = videoSourceOf(item) || (isVideoMediaSource(image) ? image : '') ||
    (kind === 'reel' ? resolveMediaUrl(item.mediaUrl || item.media || item.url) : '');
  const poster = thumbnailOf(item) || (image && !isVideoMediaSource(image) ? image : '');
  const isVideo = kind === 'reel' || Boolean(video);
  const compact = kind === 'creator' || failed || !(isVideo ? videoPosterCandidates(video, poster).length : image);
  const FallbackIcon = isVideo ? Play : kind === 'live' ? Radio : Compass;
  const avatar = creator.profile?.avatarUrl || creator.avatarUrl || creator.avatar;
  return <section aria-labelledby="discover-pick-heading">
    <h2 id="discover-pick-heading" className="mb-3 text-lg font-semibold tracking-tight text-[var(--text-primary)]">Discover pick</h2>
    <button type="button" onClick={open} className="group block w-full min-w-0 rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--active)]">
      {!compact && <span data-discover-feature-media className="relative block aspect-[2.6/1] max-h-[260px] w-full overflow-hidden rounded-xl bg-[var(--surface-active)]">
        {isVideo ? <VideoThumbnail source={video} poster={poster} onUnavailable={markUnavailable}/> :
          <img src={image} alt="" loading="lazy" decoding="async" onError={markUnavailable} className="h-full w-full object-cover"/>}
      </span>}
      <span data-discover-feature-compact={compact ? '' : undefined} className={compact ? 'flex min-h-16 min-w-0 items-center gap-3 rounded-xl bg-[var(--surface)] p-3' : 'mt-3 flex min-w-0 items-center gap-3'}>
        {compact && (kind === 'creator' || avatar ? <Avatar userId={creator.id} name={creator.fullName || creator.username} src={avatar} size="md" alt=""/> :
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-[var(--surface-active)] text-[var(--text-secondary)]"><FallbackIcon size={20} aria-hidden="true"/></span>)}
        <span className="min-w-0 flex-1">
          <span data-discover-feature-title className="truncate-2 break-words text-base font-semibold leading-[1.4] text-[var(--text-primary)]">{title}</span>
          <span className="mt-1 block truncate text-xs leading-5 text-[var(--text-secondary)]">{meta}</span>
        </span>
        <ChevronRight size={19} className="mr-1 shrink-0 text-[var(--text-secondary)]" aria-hidden="true"/>
      </span>
    </button>
  </section>;
}
