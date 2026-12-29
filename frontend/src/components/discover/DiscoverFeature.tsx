import { ChevronRight, Compass, Radio } from 'lucide-react';
import VideoThumbnail from '@/components/social/VideoThumbnail';
import Avatar from '@/components/ui/Avatar';
import { featureCopy, type DiscoverFeatureData } from '@/lib/discoverPresentation';
import { isVideoMediaSource } from '@/lib/postVideoPoster';
import { resolveMediaUrl } from '@/lib/mediaUrl';

type Props = {
  feature?: DiscoverFeatureData;
  mediaOf: (item: DiscoverFeatureData['item']) => string;
  videoSourceOf: (item: DiscoverFeatureData['item']) => string;
  thumbnailOf: (item: DiscoverFeatureData['item']) => string;
  open: () => void;
};

/** Media-first preview, without duplicating a Reel caption in a description.
 * All content comes from the existing Discover response, not a mock image.
 */
export function DiscoverFeature({ feature, mediaOf, videoSourceOf, thumbnailOf, open }: Props) {
  if (!feature) return null;
  const { item, kind } = feature;
  const { title, meta, creator } = featureCopy(feature);
  const image = mediaOf(item);
  const video = videoSourceOf(item) || (isVideoMediaSource(image) ? image : '');
  const poster = thumbnailOf(item) || (image && !isVideoMediaSource(image) ? image : '');
  return <section aria-labelledby="discover-pick-heading">
    <h2 id="discover-pick-heading" className="mb-3 text-lg font-semibold tracking-tight text-[var(--text-primary)]">Discover pick</h2>
    <button type="button" onClick={open} className="group block w-full min-w-0 rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--active)]">
      {kind === 'creator' ?
        <span className="flex min-h-[112px] items-center justify-center rounded-xl bg-[var(--surface)]">
          <Avatar userId={creator.id} name={creator.fullName || creator.username} src={creator.profile?.avatarUrl || creator.avatarUrl || creator.avatar} size="xl" alt=""/>
        </span> :
        <span className="relative block aspect-[2.6/1] max-h-[260px] w-full overflow-hidden rounded-xl bg-[var(--surface-active)]">
          {kind === 'reel' || video ?
            <VideoThumbnail source={video || resolveMediaUrl(item.mediaUrl || item.media || item.url)} poster={poster} /> :
            image ? <img src={image} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover"/> :
            <span className="grid h-full w-full place-items-center text-[var(--text-secondary)]">{kind === 'live' ? <Radio size={26} aria-hidden="true"/> : <Compass size={26} aria-hidden="true"/>}</span>}
        </span>}
      <span className="mt-3 flex min-w-0 items-center gap-3">
        <span className="min-w-0 flex-1">
          <span data-discover-feature-title className="truncate-2 break-words text-base font-semibold leading-[1.4] text-[var(--text-primary)]">{title}</span>
          <span className="mt-1 block truncate text-xs leading-5 text-[var(--text-secondary)]">{meta}</span>
        </span>
        <ChevronRight size={19} className="mr-1 shrink-0 text-[var(--text-secondary)]" aria-hidden="true"/>
      </span>
    </button>
  </section>;
}
