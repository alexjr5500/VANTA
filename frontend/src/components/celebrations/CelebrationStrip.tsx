'use client';
import Link from 'next/link';
import CelebrationCard from './CelebrationCard';
import { useCelebrations } from './CelebrationProvider';

export default function CelebrationStrip({ onExplore }: { onExplore?: (_query: string) => void }) {
  const { events } = useCelebrations();
  if (!events.length) return null;
  return <section aria-label="Seasons & Celebrations" className="mb-4 space-y-2">
    <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Celebrations</h2><Link href="/settings/appearance" className="min-h-11 content-center rounded-md px-2 text-xs text-[var(--active-bright)] focus-visible:ring-2 focus-visible:ring-[var(--active)]">Preferences</Link></div>
    {events.map(event => <CelebrationCard key={event.id} event={event} onExplore={onExplore} />)}
  </section>;
}
