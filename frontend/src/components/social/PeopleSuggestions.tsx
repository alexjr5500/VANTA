'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import { useToast } from '@/components/ui/Toast';
import { apiGet, apiPost } from '@/lib/apiClient';
import { blockSuspendedAction } from '@/lib/suspensionActions';
import type { VerificationType } from '@/types/verification';

type SuggestedPerson = {
  id: string;
  username: string;
  fullName?: string | null;
  avatar?: string | null;
  verified?: boolean;
  verificationType?: VerificationType | null;
};

type Props = {
  token: string;
  viewerId: string;
  fromUsername?: string;
  refreshKey?: number;
  onFollowed?: (_id: string) => void;
};

type FollowResult = { isFollowing?: boolean; currentUserId?: string; targetUserId?: string; counts?: { currentUser?: unknown } };

export default function PeopleSuggestions({ token, viewerId, fromUsername, refreshKey, onFollowed }: Props) {
  const headingId = useId();
  const toast = useToast();
  const [people, setPeople] = useState<SuggestedPerson[]>([]);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [dismissed, setDismissed] = useState(false);
  const inFlight = useRef(new Set<string>());
  const followed = useRef(new Set<string>());
  const mounted = useRef(false);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    const path = '/api/profiles/suggestions' + (fromUsername ? '?from=' + encodeURIComponent(fromUsername) : '');
    if (!dismissed) {
      apiGet<{ items: SuggestedPerson[] }>(path, token, { skipCache: true, signal: controller.signal })
        .then(result => {
          if (!active || controller.signal.aborted) return;
          const seen = new Set<string>([viewerId, ...followed.current]);
          setPeople((Array.isArray(result?.items) ? result.items : []).filter(person => {
            if (!person?.id || !person.username || seen.has(person.id)) return false;
            seen.add(person.id);
            return true;
          }));
        })
        .catch(() => {
          // Discovery is optional; a failed request must not break the feed/profile.
          if (active) setPeople([]);
        })
        .finally(() => window.clearTimeout(timeout));
    }
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [token, viewerId, fromUsername, refreshKey, dismissed]);

  useEffect(() => {
    const handleFollow = (event: Event) => {
      const result = (event as CustomEvent<FollowResult>).detail;
      if (result?.currentUserId !== viewerId || !result.targetUserId) return;
      if (result.isFollowing === true) {
        followed.current.add(result.targetUserId);
        setPeople(current => current.filter(person => person.id !== result.targetUserId));
      } else if (result.isFollowing === false) {
        followed.current.delete(result.targetUserId);
      }
    };
    window.addEventListener('vanta:follow-updated', handleFollow);
    return () => window.removeEventListener('vanta:follow-updated', handleFollow);
  }, [viewerId]);

  async function follow(person: SuggestedPerson) {
    if (blockSuspendedAction() || inFlight.current.has(person.id)) return;
    inFlight.current.add(person.id);
    setPending(new Set(inFlight.current));
    try {
      const result = await apiPost<FollowResult>(`/api/profiles/${encodeURIComponent(person.username)}/follow`, {}, token);
      if (!mounted.current) return;
      if (result?.isFollowing !== true) throw new Error('Follow was not confirmed. Please try again.');
      followed.current.add(person.id);
      setPeople(current => current.filter(candidate => candidate.id !== person.id));
      onFollowed?.(person.id);
      window.dispatchEvent(new CustomEvent('vanta:follow-updated', { detail: result }));
      if (result.counts?.currentUser) {
        window.dispatchEvent(new CustomEvent('vanta:profile-counts-updated', {
          detail: { userId: viewerId, counts: result.counts.currentUser },
        }));
      }
      toast.success(`Following @${person.username}`);
    } catch (error) {
      if (mounted.current) toast.error('Follow failed', error instanceof Error ? error.message : undefined);
    } finally {
      inFlight.current.delete(person.id);
      if (mounted.current) setPending(new Set(inFlight.current));
    }
  }

  if (dismissed || !people.length) return null;

  return (
    <section aria-labelledby={headingId} data-vanta-people-suggestions={fromUsername ? 'profile' : 'home'} className="my-4 min-w-0">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 id={headingId} className="text-sm font-semibold text-[var(--text-primary)]">Suggested people</h2>
          {fromUsername && <p className="truncate text-xs text-[var(--text-secondary)]">Followed by @{fromUsername}</p>}
        </div>
        <button type="button" aria-label="Hide suggested people" onClick={() => setDismissed(true)} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]"><X size={17} /></button>
      </div>
      <ul className="m-0 flex min-w-0 list-none snap-x gap-2 overflow-x-auto pb-2">
        {people.map(person => (
          <li key={person.id} className="flex w-[136px] shrink-0 snap-start flex-col items-center rounded-xl bg-[var(--surface)] px-2.5 pb-2.5 pt-4 sm:w-[146px]">
            <Link prefetch={false} href={`/profile/${encodeURIComponent(person.username)}`} className="flex w-full min-w-0 flex-col items-center gap-2 rounded-md text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]">
              <Avatar userId={person.id} src={person.avatar} alt="" fallback={person.username.slice(0, 2).toUpperCase()} size="xl" verified={person.verified} verificationType={person.verificationType} />
              <span className="w-full min-w-0">
                <strong className="block truncate text-sm font-semibold text-[var(--text-primary)]">{person.fullName || person.username}</strong>
                <span className="block truncate text-xs text-[var(--text-secondary)]">@{person.username}</span>
              </span>
            </Link>
            <button type="button" aria-label={`Follow @${person.username}`} onClick={() => void follow(person)} disabled={pending.has(person.id)} className="mt-3 min-h-11 w-full rounded-lg bg-[var(--text-primary)] px-2 text-xs font-semibold text-[var(--background)] transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--active)] disabled:opacity-60">
              {pending.has(person.id) ? 'Following…' : 'Follow'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
