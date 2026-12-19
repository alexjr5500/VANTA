'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ArrowLeft, PenLine, Play } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useContentCreation } from '@/components/create/ContentCreationContext';
import { useCelebrations } from '@/components/celebrations/CelebrationProvider';
import { SeasonalBanner } from '@/components/celebrations/SeasonalBrand';
import VideoThumbnail from '@/components/social/VideoThumbnail';
import { apiGet } from '@/lib/apiClient';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { christmasPostText } from '@/lib/celebrations';

type Hub = {
  posts: { id: string; content: string; photoUrl?: string | null; author: { username: string } }[];
  reels: { id: string; title: string; thumbnailUrl: string | null; creator: { username: string } }[];
};
type Snapshot = { token: string; id: string; data: Hub | null };

export default function CelebrationHub() {
  const { id } = useParams<{ id: string }>();
  const { token, user } = useAuth();
  const { ready, enabled, events, loading } = useCelebrations();
  const { openChristmasPost } = useContentCreation();
  const event = events.find(item => item.id === id && item.kind === 'christmas');
  const eventId = event?.id;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!eventId || !token) return;
    const request = new AbortController();
    let inFlight = false;
    const load = () => {
      if (inFlight) return;
      inFlight = true;
      void apiGet<Hub>(`/api/settings/celebrations/${encodeURIComponent(eventId)}/christmas`, token, { skipCache: true, signal: request.signal })
      .then(data => { if (!request.signal.aborted) setSnapshot({ token, id: eventId, data }); })
      .catch(() => { if (!request.signal.aborted) setSnapshot({ token, id: eventId, data: null }); })
      .finally(() => { inFlight = false; });
    };
    const changed = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    const timer = window.setInterval(changed, 60_000);
    document.addEventListener('visibilitychange', changed);
    return () => {
      request.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', changed);
    };
  }, [attempt, eventId, token]);

  const result = snapshot?.token === token && snapshot?.id === eventId ? snapshot : undefined;
  const greeting = event?.postGreeting || event?.greeting;

  return <div data-vanta-christmas-hub className="mx-auto max-w-3xl space-y-5 pb-8">
    <Link href="/discover" className="inline-flex min-h-11 items-center gap-2 rounded text-sm text-[var(--text-secondary)]">
      <ArrowLeft size={17} aria-hidden="true" /> Back to Discover
    </Link>
    {!event || !greeting ? <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <h1 className="text-xl font-semibold">Christmas on VANTA</h1>
      <p className="mt-2 text-sm text-[var(--text-secondary)]" role="status">
        {loading || !ready ? 'Checking celebration availability…' : !enabled ? 'Turn on Seasons & Celebrations to join in.' : 'This celebration isn’t available right now.'}
      </p>
      {ready && !enabled && <Link href="/settings/appearance" className="mt-3 inline-flex min-h-11 items-center font-semibold text-[var(--active-bright)]">Appearance settings</Link>}
    </section> : <>
      <div className="vanta-christmas-hub-hero">
        <SeasonalBanner event={{ ...event, title: 'Christmas on VANTA', greeting }} heading="h1" />
      </div>
      <section aria-labelledby="holiday-reels">
        <h2 id="holiday-reels" className="mb-2 text-base font-semibold">Holiday reels</h2>
        {result?.data?.reels.length ? <ul className="grid auto-cols-[minmax(7rem,26%)] grid-flow-col gap-3 overflow-x-auto pb-2">
          {result.data.reels.map(reel => <li key={reel.id} className="min-w-0">
            <Link href={`/reels/${encodeURIComponent(reel.id)}`} className="group block rounded-lg focus-visible:outline focus-visible:outline-2" aria-label={`Watch ${reel.title || 'holiday reel'} by @${reel.creator.username}`}>
              <div className="relative aspect-[3/4] overflow-hidden rounded-lg border border-[var(--border)]">
                <VideoThumbnail poster={reel.thumbnailUrl} />
                {reel.thumbnailUrl && <Play className="absolute bottom-2 left-2 rounded bg-black/70 p-1 text-white" size={22} aria-hidden="true" />}
              </div>
              <p className="mt-1 truncate text-sm">@{reel.creator.username}</p>
            </Link>
          </li>)}
        </ul> : result?.data && <p className="text-sm text-[var(--text-secondary)]">Published reels tagged #Christmas will appear here.</p>}
      </section>
      <button type="button" onClick={() => user?.id && openChristmasPost(christmasPostText(greeting), user.id)}
        className="vanta-christmas-primary flex min-h-12 w-full items-center justify-center gap-2 rounded-lg text-sm font-bold">
        <PenLine size={17} aria-hidden="true" /> Share your Christmas
      </button>
      <section aria-labelledby="holiday-community">
        <h2 id="holiday-community" className="mb-2 text-base font-semibold">From the community</h2>
        {!result ? <p role="status" className="text-sm text-[var(--text-secondary)]">Loading holiday posts…</p> :
          !result.data ? <p role="status" className="text-sm text-[var(--text-secondary)]">Couldn’t load holiday posts. <button type="button" className="min-h-11 underline" onClick={() => setAttempt(value => value + 1)}>Try again</button></p> :
          !result.data.posts.length ? <p className="text-sm text-[var(--text-secondary)]">No holiday posts yet. Share a public post with #Christmas to join in.</p> :
          <ul className="space-y-2">
            {result.data.posts.map(post => {
              const photo = resolveMediaUrl(post.photoUrl);
              return <li key={post.id}>
              <Link href={`/post/${encodeURIComponent(post.id)}`} className="block rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 focus-visible:outline focus-visible:outline-2">
                <span className="text-sm font-semibold">@{post.author.username}</span>
                {photo && <div className="mt-2 aspect-[16/9] overflow-hidden rounded-md">
                  <img src={photo} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                </div>}
                <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-sm text-[var(--text-secondary)]">{post.content}</p>
              </Link>
            </li>; })}
          </ul>}
      </section>
    </>}
  </div>;
}
