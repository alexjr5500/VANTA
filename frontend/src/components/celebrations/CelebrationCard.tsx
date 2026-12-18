'use client';
import { useState } from 'react';
import { useAccessibility } from '@/context/AccessibilityContext';
import { celebrationPresets, type ActiveCelebration } from '@/lib/celebrations';

// Decoration is scoped to this card; neither accents, theme nor verification
// badge styles are mutated. No remote URLs, sounds or continuous animations.
export default function CelebrationCard({ event, preview = false }: { event: ActiveCelebration; preview?: boolean }) {
  const { reducedMotion, highContrast } = useAccessibility();
  const [feedback, setFeedback] = useState('');
  const preset = celebrationPresets[event.kind];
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
      <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[var(--surface-active)] text-2xl">{preset.icon}</span>
      <div className="min-w-0 flex-1">
        <h3 className="break-words text-sm font-semibold text-[var(--text-primary)]">{event.title}</h3>
        <p className="mt-1 break-words text-sm text-[var(--text-secondary)]">{event.greeting}</p>
        {!preview && <button type="button" onClick={() => void share()} className="mt-2 min-h-11 rounded-lg px-2 text-sm font-medium text-[var(--active-bright)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]">Share greeting</button>}
        {feedback && <p className="text-xs text-[var(--text-secondary)]" role="status">{feedback}</p>}
      </div>
      {!highContrast && <span aria-hidden="true" className={reducedMotion ? 'text-xl' : 'text-xl motion-safe:transition-transform motion-safe:hover:scale-110'}>{preset.decoration}</span>}
    </div>
  </article>;
}
