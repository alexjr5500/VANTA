'use client';

import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { videoPosterCandidates } from '@/lib/postVideoPoster';

/** Non-playing video preview for a card whose parent already opens the post.
 * Never expose the WebView's default poster, autoplay, or load video merely
 * for small thumbnails. Legacy public Cloudinary sources have a frame fallback.
 */
export default function VideoThumbnail({ source, poster, alt = '', className = '', onUnavailable }: {
  source?: string | null; poster?: string | null; alt?: string; className?: string; onUnavailable?: () => void;
}) {
  const original = resolveMediaUrl(source);
  const [failed, setFailed] = useState<string[]>([]);
  const candidate = videoPosterCandidates(original, resolveMediaUrl(poster)).find(url => !failed.includes(url));
  useEffect(() => { if (!candidate) onUnavailable?.(); }, [candidate, onUnavailable]);
  if (candidate) return <img src={candidate} alt={alt} loading="lazy" decoding="async"
    onError={() => setFailed(previous => [...previous, candidate])} className={`h-full w-full object-cover ${className}`} />;
  return <span className={`flex h-full w-full items-center justify-center bg-[var(--surface)] text-[var(--text-muted)] ${className}`} role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={!alt}><Play size={20} aria-hidden="true" /></span>;
}
