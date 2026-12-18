'use client';
import { useState } from 'react';
import { type ActiveCelebration } from '@/lib/celebrations';
import { SeasonalArt, FestiveLogoMark } from './SeasonalBrand';

// Decoration is scoped to this card; neither accents, theme nor verification
// badge styles are mutated. No remote URLs, sound or continuous animations.
export default function CelebrationCard({ event, preview = false }: { event: ActiveCelebration; preview?: boolean }) {
  const [feedback, setFeedback] = useState('');
  const share = async () => {
    setFeedback('');
    try {
      if (navigator.share) await navigator.share({ title: event.title, text: event.greeting });
      else { await navigator.clipboard.writeText(event.greeting); setFeedback('Greeting copied'); }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setFeedback('Sharing unavailable');
    }
  };
  return <article className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
    <div className="flex items-start gap-3">
      <SeasonalArt key={event.id + event.kind} kind={event.kind} size={46} />
      <div className="min-w-0 flex-1">
        <h3 className="break-words text-sm font-semibold text-[var(--text-primary)]">{event.title}</h3>
        <p className="mt-1 break-words text-sm text-[var(--text-secondary)]">{event.greeting}</p>
        {!preview && <button type="button" onClick={() => void share()} className="mt-2 min-h-11 rounded-lg px-2 text-sm font-medium text-[var(--active-bright)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]">Share greeting</button>}
        {feedback && <p className="text-xs text-[var(--text-secondary)]" role="status">{feedback}</p>}
      </div>
      <FestiveLogoMark key={event.id + event.kind} kind={event.kind} size={32} />
    </div>
  </article>;
}
