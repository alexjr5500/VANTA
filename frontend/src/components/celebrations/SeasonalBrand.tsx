'use client';

import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { useAccessibility } from '@/context/AccessibilityContext';
import { Snowflake, ArrowRight, MoonStar, Heart, Flame, Sparkles, Ghost, Egg, PartyPopper, LampCeiling, Star } from 'lucide-react';
import VantaLogo from '@/components/ui/VantaLogo';
import { celebrationHubHref, type ActiveCelebration, type CelebrationKind } from '@/lib/celebrations';
import { useCelebrations } from './CelebrationProvider';

// Tiny, locally rendered, purpose-built motifs: never replace the brand mark,
// set global theme tokens, or load a third-party image/animation.
const MOTIFS = {
  christmas: Snowflake,
  ramadan: MoonStar,
  eid: Star,
  'lunar-new-year': LampCeiling,
  halloween: Ghost,
  valentines: Heart,
  diwali: Flame,
  'new-year': Sparkles,
  easter: Egg,
  other: PartyPopper,
} satisfies Record<CelebrationKind, typeof Snowflake>;

export function SeasonalArt({ kind, size = 40 }: { kind: CelebrationKind; size?: number }) {
  const { reducedMotion, highContrast } = useAccessibility();
  const Motif = MOTIFS[kind];
  return <span data-celebration-art={kind} data-celebration-motion={reducedMotion || highContrast ? 'off' : 'on'}
    data-celebration-contrast={highContrast ? 'high' : 'normal'} aria-hidden="true"
    className="vanta-celebration-art" style={{ width: size, height: size }}>
    <span className="vanta-celebration-art-core"><Motif size={Math.round(size * .48)} strokeWidth={1.75} aria-hidden="true" /></span>
    <span className="vanta-celebration-particle vanta-celebration-particle-one" />
    <span className="vanta-celebration-particle vanta-celebration-particle-two" />
    <span className="vanta-celebration-particle vanta-celebration-particle-three" />
  </span>;
}

export function FestiveLogoMark({ kind, size = 32 }: { kind: CelebrationKind; size?: number }) {
  const { reducedMotion, highContrast } = useAccessibility();
  const Motif = MOTIFS[kind];
  return <span data-festive-logo={kind} data-celebration-art={kind} data-celebration-motion={reducedMotion || highContrast ? 'off' : 'on'}
    data-celebration-contrast={highContrast ? 'high' : 'normal'} className="vanta-festive-logo" style={{ width: size, height: size }}>
    <VantaLogo size={size} />
    {!highContrast && <span className="vanta-festive-logo-motif" aria-hidden="true">
      {kind === 'christmas' ? <span className="vanta-celebration-santa-hat" /> : <Motif size={Math.max(12, Math.round(size * .47))} strokeWidth={2.15} />}
    </span>}
  </span>;
}

// Stable first scheduled event for compact branding, all overlapping events
// remain available in Discover. The original logo asset is always preserved.
export function DiscoverFestiveBrand() {
  const { events } = useCelebrations();
  const event = events[0];
  if (!event) return null;
  return <span className="pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2">
    <FestiveLogoMark key={event.id} kind={event.kind} size={28} />
    <span className="text-sm font-semibold tracking-[.16em] text-theme-accent-base" aria-hidden="true">VANTA</span>
  </span>;
}

/** One responsive celebration surface for Home, Discover and the admin preview.
 * Local artwork is requested only when the scheduled event is enabled and visible.
 * The original VANTA brand and account accents remain untouched. */
export function SeasonalBanner({ event, variant = 'feature', children, heading: Heading = 'h3' }: { event: ActiveCelebration; variant?: 'compact' | 'feature'; children?: ReactNode; heading?: 'h1' | 'h3' }) {
  const { reducedMotion, highContrast } = useAccessibility();
  const christmas = event.kind === 'christmas';
  return <article data-celebration-banner={event.kind} data-celebration-art={event.kind}
    data-celebration-variant={variant} data-celebration-motion={reducedMotion || highContrast ? 'off' : 'on'}
    data-celebration-contrast={highContrast ? 'high' : 'normal'} className="vanta-celebration-banner">
    <div className="vanta-celebration-banner-content">
      <div className="vanta-celebration-banner-heading">
        <FestiveLogoMark key={event.id + event.kind} kind={event.kind} size={variant === 'compact' ? 28 : 34} />
        <Heading>{event.title}</Heading>
        {!christmas && <SeasonalArt key={event.id + event.kind} kind={event.kind} size={variant === 'compact' ? 30 : 36} />}
      </div>
      <p className="vanta-celebration-greeting">{event.greeting}</p>
      {children && <div className="vanta-celebration-actions">{children}</div>}
    </div>
    {christmas && !highContrast && <div className="vanta-celebration-banner-snow" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map(index => <span key={index} style={{ '--snow-index': index } as CSSProperties} />)}
    </div>}
    {christmas && <span className="vanta-celebration-banner-motif"><SeasonalArt kind={event.kind} size={30} /></span>}
  </article>;
}

export function HomeFestiveBrand() {
  const { events } = useCelebrations();
  const event = events.find(item => item.kind === 'christmas') ?? events[0];
  if (!event) return null;
  const christmas = event.kind === 'christmas';
  return <div data-vanta-seasonal-home className="mb-3 mt-2 min-w-0">
    <SeasonalBanner event={christmas ? { ...event, title: 'Christmas on VANTA', greeting: 'Celebrate the season with your community.' } : event} variant="compact">
      <Link href={christmas ? celebrationHubHref(event.id) : "/discover?celebration=1"} className="vanta-celebration-button vanta-celebration-button-primary">
        {christmas ? 'Explore Christmas' : 'Explore celebration'} <ArrowRight size={14} aria-hidden="true" />
      </Link>
    </SeasonalBanner>
  </div>;
}
