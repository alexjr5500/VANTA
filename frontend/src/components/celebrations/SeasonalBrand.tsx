'use client';

import { useAccessibility } from '@/context/AccessibilityContext';
import { Snowflake, MoonStar, Heart, Flame, Sparkles, Ghost, Egg, PartyPopper, LampCeiling, Star } from 'lucide-react';
import VantaLogo from '@/components/ui/VantaLogo';
import { type CelebrationKind } from '@/lib/celebrations';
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

export function HomeFestiveBrand() {
  const { events } = useCelebrations();
  const event = events[0];
  if (!event) return null;
  return <div data-vanta-seasonal-home className="mb-3 flex min-w-0 items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
    <FestiveLogoMark key={event.id} kind={event.kind} size={32} />
    <span className="min-w-0 flex-1">
      <span className="block break-words text-sm font-semibold text-[var(--text-primary)]">{event.title}</span>
      <span className="block break-words text-xs text-[var(--text-secondary)]">{event.greeting}</span>
    </span>
    <SeasonalArt key={event.id} kind={event.kind} size={36} />
  </div>;
}
