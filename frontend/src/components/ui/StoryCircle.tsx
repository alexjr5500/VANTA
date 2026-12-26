'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';
import Avatar from '@/components/ui/Avatar';

// ============================================================================
// Shared VANTA story ring — the premium 2026 treatment.
//
// The ring is rendered with a CSS conic-gradient (unviewed = refined gold;
// seen = faint silver) so it is buttery on low-end phones. When per-story
// viewed state is known (`segments`) a single SVG arc ring is used instead —
// one arc per active story — honouring each story's viewed/unviewed state.
// The avatar always fills the ring edge-to-edge (object-cover) so there is
// never a big empty bezel.
// ============================================================================

export interface StorySegment {
  id: string | number;
  /** true = this specific story has been viewed (muted), false = unviewed */
  viewed?: boolean;
}

export interface StoryCircleProps {
  src?: string | null;
  userId?: string;
  name?: string | null;
  alt?: string;
  verified?: boolean;
  verificationType?: import('@/types/verification').VerificationType | null;
  /**
   * Aggregate "has unviewed" flag used only when `segments` is omitted.
   * true = gold ring (unviewed); false = muted seen ring.
   */
  active: boolean;
  /** Show a small emerald "NEW" dot bottom-right (active only) */
  showDot?: boolean;
  /** Outer diameter: sm = 48px, md = 66px, lg = 72px. */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'compactStatus' | 'xl';
  /**
   * Optional per-story viewed segments. When provided the ring is ONE circle
   * divided into one gold/faint arc per story item.
   */
  segments?: StorySegment[];
  className?: string;
}

const SIZES = {
  xs: { outer: 'h-[44px] w-[44px]', pad: 'p-px', stroke: 3 },
  // outer size, avatar inner padding, ring stroke width (SVG viewBox units)
  tiny: { outer: 'h-11 w-11', pad: 'p-px', stroke: 3 },
  sm: { outer: 'h-[55px] w-[55px]', pad: 'p-[2px]', stroke: 4 },
  compactStatus: { outer: 'h-[69px] w-[69px]', pad: 'p-px', stroke: 3 },
  md: { outer: 'h-[76px] w-[76px]', pad: 'p-[2px]', stroke: 5 },
  lg: { outer: 'h-[95px] w-[95px]', pad: 'p-[2px]', stroke: 5 },
  xl: { outer: 'h-[105px] w-[105px]', pad: 'p-[2px]', stroke: 5 },
} as const;

// Center of the SVG (viewBox 0 0 100 100).
const RING_CENTER = 50;

/**
 * Segmented circular ring — one gold/faint arc per story item so multi-story
 * users clearly show each story's seen/unseen state.
 */
function SegmentedRing({
  n,
  viewed,
  stroke,
}: {
  n: number;
  viewed: boolean[];
  stroke: number;
}) {
  const gradientId = `story-ring-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const c = RING_CENTER;
  const r = 50 - stroke / 2 - 1; // keep the stroke fully inside the border-box
  const circumference = 2 * Math.PI * r;

  const segAngle = 360 / n;
  const gap = Math.min(circumference * 0.045, 5); // small gap between segments
  const arcLen = circumference / n;
  const visible = Math.max(arcLen - gap, 1);
  const seenColor = 'rgba(255,255,255,0.36)';

  return (
    <svg
      viewBox="0 0 100 100"
      className="absolute inset-0 h-full w-full"
      aria-hidden="true"
      preserveAspectRatio="none"
    >
      {Array.from({ length: n }).map((_, i) => {
        const startAngle = i * segAngle - 90;
        const isViewed = viewed[i];
        return (
          <circle
            key={i}
            cx={c}
            cy={c}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            stroke={isViewed ? seenColor : `url(#${gradientId})`}
            strokeDasharray={`${visible} ${Math.max(circumference - visible, 1)}`}
            transform={`rotate(${startAngle} ${c} ${c})`}
          />
        );
      })}
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="rgb(var(--theme-accent-bright-rgb))" />
          <stop offset="55%" stopColor="rgb(var(--theme-accent-base-rgb))" />
          <stop offset="100%" stopColor="rgb(var(--theme-accent-dark-rgb))" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export default function StoryCircle({
  src,
  userId,
  name,
  alt = 'Story',
  verified,
  verificationType,
  active,
  showDot = false,
  size = 'md',
  segments,
  className,
}: StoryCircleProps) {
  const { outer, pad, stroke } = SIZES[size];
  const hasSegments = Array.isArray(segments) && segments.length > 0;
  const count = hasSegments ? segments!.length : 0;
  const viewedFlags = hasSegments ? segments!.map(seg => Boolean(seg.viewed)) : [];
  // Overall "active" for the segmented ring = any segment is unviewed.
  const anyUnviewed = hasSegments ? viewedFlags.some(v => !v) : active;
  const label = hasSegments
    ? `${alt} — ${count} active ${count === 1 ? 'story' : 'stories'}`
    : alt;

  return (
    <span
      data-vanta-story-circle=""
      className={cn('relative block flex-none rounded-full transition-[width,height] duration-300 ease-out', outer, className)}
      role={alt ? 'img' : undefined}
      aria-label={alt ? label : undefined}
    >
      {hasSegments ? (
        <SegmentedRing n={count} viewed={viewedFlags} stroke={stroke} />
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            'absolute inset-0 h-full w-full rounded-full',
            active
              ? 'bg-[conic-gradient(from_210deg_at_50%_50%,rgb(var(--theme-accent-bright-rgb))_0%,rgb(var(--theme-accent-base-rgb))_38%,rgb(var(--theme-accent-dark-rgb))_52%,rgb(var(--theme-accent-bright-rgb))_76%,rgb(var(--theme-accent-base-rgb))_100%)]'
              : 'border border-white/10 bg-white/[0.05]'
          )}
        />
      )}

      {/* Inner padding keeps a small bezel between the ring and the avatar */}
      <span className={cn('block h-full w-full overflow-hidden rounded-full', pad)}>
        <Avatar
          src={src}
          userId={userId}
          name={name}
          alt={alt}
          size={size === 'sm' ? 'md' : 'lg'}
          wrapperClassName="!h-full !w-full !rounded-full !overflow-hidden"
          className="!h-full !w-full !rounded-full"
          verified={verified}
          verificationType={verificationType}
        />
      </span>

      {showDot && anyUnviewed && (
        <span
          className="absolute -bottom-0.5 -right-0.5 grid h-[15px] w-[15px] place-items-center rounded-full border-2 border-[#0a0a0f] bg-emerald-500"
          aria-hidden="true"
        >
          <span className="h-1 w-1 rounded-full bg-white/90" />
        </span>
      )}
    </span>
  );
}
