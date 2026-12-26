'use client';

import { useRouter } from 'next/navigation';
import { Play, Eye, Gift, Clock } from 'lucide-react';
import { cn, formatNumber } from '@/lib/utils';
import LivePreviewImage from './LivePreviewImage';
import Avatar from '@/components/ui/Avatar';
import VerificationBadge from '@/components/ui/VerificationBadge';
import type { VerificationType } from '@/types/verification';

interface LiveStreamCardProps {
  stream: {
    id: string;
    title: string;
    thumbnailUrl?: string | null;
    viewerCount: number;
    likes?: number;
    gifts?: number;
    categoryName?: string | null;
    category?: { name?: string } | null;
    status?: string;
    active?: boolean;
    startedAt?: string | null;
    endedAt?: string | null;
    duration?: number;
    host: {
      id: string;
      username: string;
      fullName?: string | null;
      avatar?: string | null;
      verified?: boolean;
      verificationType?: VerificationType | null;
    };
    _count?: {
      viewers?: number;
      giftEvents?: number;
    };
  };
  ended?: boolean;
  index?: number;
  portrait?: boolean;
}

export default function LiveStreamCard({ stream, ended = false, portrait = false }: LiveStreamCardProps) {
  const router = useRouter();
  const host = stream.host;
  const category = stream.category?.name || stream.categoryName || 'General';
  const viewerCount = stream.viewerCount ?? stream._count?.viewers ?? 0;
  const giftCount = stream.gifts ?? stream._count?.giftEvents ?? 0;

  const formatDuration = (seconds?: number) => {
    if (!seconds) return '';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  };

  const handleClick = () => {
    if (ended) {
      router.push(`/profile/${host.username}`);
    } else {
      router.push(`/live/${stream.id}`);
    }
  };

  return (
    <article
      onClick={handleClick}
      className="group relative min-w-0 cursor-pointer rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-accent-classic"
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleClick(); } }}
      aria-label={ended ? `View ${host.username}'s profile` : `Watch ${stream.title} live`}
    >
      {/* Thumbnail */}
      <div className={cn("relative overflow-hidden rounded-xl border border-white/[0.07] bg-[var(--surface)] transition-colors group-hover:border-white/[0.16]", portrait ? "aspect-[3/4]" : "aspect-video")}>
        <LivePreviewImage thumbnail={stream.thumbnailUrl} avatar={host.avatar} name={host.username} />

        {/* Overlay */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />

        {/* Top Badges */}
        <div className="absolute inset-x-2 top-2 flex min-w-0 items-center gap-1.5">
          {!ended && (
            <div className="flex items-center gap-1.5 rounded-md bg-red-600 px-2 py-1 text-[9px] font-bold tracking-[.12em] text-white shadow-lg">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-white" />
              LIVE
            </div>
          )}
          {ended && (
            <div className="rounded-md bg-black/75 px-2 py-1 text-[9px] font-semibold tracking-[.1em] text-white/70">
              ENDED
            </div>
          )}
          {category && !ended && (
            <div className="min-w-0 truncate rounded-md bg-black/70 px-1.5 py-1 text-[9px] font-medium text-white/85">
              {category}
            </div>
          )}
        </div>


        {/* Bottom Overlay */}
        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between">
          <div className="flex items-center gap-1 rounded bg-black/75 px-2 py-1 text-[9px] text-white/85">
            <Eye size={10} />
            <span className="tabular-nums">{formatNumber(viewerCount)}</span>
          </div>
          {!ended && stream.startedAt && !!stream.duration && (
            <div className="flex items-center gap-1 rounded bg-black/70 px-2 py-1 text-[9px] text-white/60">
              <Clock size={10} />
              {formatDuration(stream.duration)}
            </div>
          )}
          {ended && stream.duration && stream.duration > 0 && (
            <div className="flex items-center gap-1 rounded bg-black/70 px-2 py-1 text-[9px] text-white/60">
              <Clock size={10} />
              {formatDuration(stream.duration)}
            </div>
          )}
        </div>

        {/* Hover Play Overlay */}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-300">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-full bg-black/60"
          >
            <Play size={16} className="text-white ml-0.5" fill="white" />
          </div>
        </div>
      </div>

      {/* Info */}
      <div className="pt-2.5">
        <p className={cn("font-semibold leading-snug text-[#F5F5F5]", portrait ? "line-clamp-2 min-h-[2.75em] text-sm" : "truncate text-[13px]")}>{stream.title}</p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Avatar userId={host.id} name={host.fullName || host.username} src={host.avatar} alt={host.username} size="xs" verified={Boolean(host.verified && host.verificationType)} verificationType={host.verificationType} />
            <div className="min-w-0">
              <div className="flex items-center gap-1">
                <span className="min-w-0 truncate text-[11px] font-medium text-[#C8C8CC]">{host.fullName || host.username}</span>
                {host.verified && host.verificationType && <VerificationBadge verified type={host.verificationType} size="xs" />}
              </div>
              <span className="block truncate text-[10px] text-[var(--text-secondary)]">@{host.username}</span>
            </div>
          </div>
          {giftCount > 0 && (
            <span className="flex shrink-0 items-center gap-1 text-[9px] text-[#666]">
              <Gift size={9} />
              {formatNumber(giftCount)}
            </span>
          )}
        </div>
      </div>

    </article>
  );
}