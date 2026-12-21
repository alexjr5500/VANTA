'use client';

import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { useState } from 'react';
import { ArrowUpRight, PenLine, Share2 } from 'lucide-react';
import { celebrationHubHref, christmasPostText, type ActiveCelebration } from '@/lib/celebrations';
import { useContentCreation } from '@/components/create/ContentCreationContext';
import { openHomeProfilePostShare } from '@/lib/homeProfilePostShare';
import { SeasonalBanner } from './SeasonalBrand';

// Admin preview uses the same artwork and hierarchy without live actions.
export default function CelebrationCard({ event, preview = false }: {
  event: ActiveCelebration; preview?: boolean;
}) {
  const [feedback, setFeedback] = useState('');
  const { openQuotePost, openChristmasPost } = useContentCreation();
  const { user } = useAuth();
  const christmas = event.kind === 'christmas';
  const greeting = event.postGreeting || event.greeting;
  const share = async () => {
    setFeedback('');
    try {
      if (window.VantaNative?.shareText && window.__VANTA_NATIVE_SHARE_NONCE) {
        await openHomeProfilePostShare(new URL('/discover?celebration=1', window.location.origin).href, event.greeting);
      } else if (navigator.share) await navigator.share({ title: event.title, text: event.greeting });
      else { await navigator.clipboard.writeText(event.greeting); setFeedback('Greeting copied'); }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setFeedback('Sharing unavailable');
    }
  };
  return <SeasonalBanner event={event}>
    {!preview && <>
      <button type="button" onClick={() => void share()} className="vanta-celebration-button vanta-celebration-button-primary"><Share2 size={15} aria-hidden="true" /> Share greeting</button>
      <button type="button" onClick={() => christmas && user?.id ? openChristmasPost(christmasPostText(greeting), user.id) : openQuotePost(event.greeting)} className="vanta-celebration-button"><PenLine size={15} aria-hidden="true" /> Post greeting</button>
      {christmas && <Link href={celebrationHubHref(event.id)} className="vanta-celebration-button vanta-celebration-explore">Explore Christmas posts <ArrowUpRight size={14} aria-hidden="true" /></Link>}
      {feedback && <p className="vanta-celebration-feedback" role="status">{feedback}</p>}
    </>}
  </SeasonalBanner>;
}
