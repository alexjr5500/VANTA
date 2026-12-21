'use client';
import ActionLinks from '@/components/social/ActionLinks';
import IntentPrompt from '@/components/social/IntentPrompt';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Hash, Loader2, MessageCircle, Share2, Users } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { apiGet, apiPost } from '@/lib/apiClient';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import VerificationBadge from '@/components/ui/VerificationBadge';

type Community = {
  id: string;
  kind: 'group' | 'channel';
  name: string;
  description?: string;
  avatar?: string;
  category?: string;
  handle?: string;
  conversationId?: string;
  joined: boolean;
  isPrivate?: boolean;
  expiresAt?: string;
  owner?: { id: string; username: string; avatar?: string; verified?: boolean; verificationType?: 'BLUE' | 'GOLD' | null } | null;
  _count?: { members: number; posts: number };
};

const primary = 'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-theme-accent-classic px-4 py-3 text-sm font-semibold text-black transition hover:bg-theme-accent-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-accent-classic disabled:opacity-60';
const secondary = 'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-current/20 px-4 py-3 text-sm font-medium text-[var(--text-primary)] transition hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-accent-classic';

function conversationHref(id: string) {
  return '/chat?conversation=' + encodeURIComponent(id);
}

export default function CommunityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const inviteToken = /^invite-[a-f0-9]{64}$/.test(id) ? id.slice(7) : null;
  const { token, isLoading, user } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const [community, setCommunity] = useState<Community | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [joining, setJoining] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    if (isLoading) return;
    setCommunity(null);
    setFailed(false);
    setAvatarFailed(false);
    if (!token) { setLoading(false); return; }
    let current = true;
    setLoading(true);
    (inviteToken ? apiPost<Community>('/api/communities/invites/preview', { token: inviteToken }, token) : apiGet<Community>('/api/communities/discover/' + encodeURIComponent(id), token, { skipCache: true }))
      .then(data => {
        if (!current) return;
        setCommunity(data);
        if (data.joined && data.conversationId) router.replace(conversationHref(data.conversationId));
      })
      .catch(() => { if (current) setFailed(true); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [id, inviteToken, token, isLoading, attempt, router]);

  const join = async (fromIntent = false) => {
    if (!token || !community || community.joined || joining) return;
    setJoining(true);
    const endpoint = community.kind === 'channel' ? '/api/channels/' : '/api/groups/';
    try {
      if (inviteToken) {
        const accepted = await apiPost<{ conversationId: string }>('/api/communities/invites/accept', { token: inviteToken }, token, undefined, { noRetry: true });
        router.replace(conversationHref(accepted.conversationId));
        return;
      }
      await apiPost(endpoint + encodeURIComponent(community.id) + '/join', {}, token);
      toast.success(community.kind === 'channel' ? 'Subscribed to channel' : 'Joined group');
      // Re-read authoritative membership and conversation ID; never guess
      // a conversation or automatically retry a membership mutation.
      setCommunity(previous => previous ? { ...previous, joined: true } : previous);
      setAttempt(value => value + 1);
    } catch (error) {
      if (fromIntent) throw error;
      toast.error('Could not join this community', 'Please try again.');
    } finally {
      setJoining(false);
    }
  };

  const copyLink = async () => {
    const url = location.origin + '/communities/' + encodeURIComponent(id);
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy the link');
    }
  };

  const channel = community?.kind === 'channel';
  const KindIcon = channel ? Hash : Users;
  const signInHref = '/login?next=' + encodeURIComponent('/communities/' + encodeURIComponent(id));
  const busy = isLoading || (Boolean(token) && loading);
  return (
    <div className="flex min-h-full w-full flex-col bg-[var(--background)] text-[var(--text-primary)]">
      {token && !loading && !inviteToken && community?.id === id && !community.isPrivate &&
        <IntentPrompt kind="join" name={community.name} done={{ join: community.joined }} confirm={() => join(true)}/>}
      <header className="mx-auto flex w-full max-w-xl items-center justify-between px-4 pb-3 pt-[max(1rem,var(--vanta-native-safe-top,env(safe-area-inset-top,0px)))]">
        <Link href={user ? '/discover' : '/'} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-black/5 focus-visible:outline focus-visible:outline-theme-accent-classic"><ArrowLeft size={22}/></Link>
        <span className="text-sm font-bold tracking-[.24em] text-theme-accent-base">VANTA</span>
        <span className="w-11" aria-hidden="true"/>
      </header>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 pb-[max(2rem,var(--vanta-native-safe-bottom,env(safe-area-inset-bottom,0px)))] pt-6">
        {busy ? (
          <div role="status" aria-busy="true" className="flex min-h-60 flex-col items-center justify-center gap-3 text-sm text-[var(--text-secondary)]"><Loader2 size={30} className="animate-spin text-theme-accent-base"/> Opening community…</div>
        ) : !token ? (
          <section className="rounded-3xl border border-current/10 bg-[var(--surface)] p-6 text-center">
            <Users size={36} className="mx-auto mb-4 text-theme-accent-base"/>
            <h1 className="text-xl font-semibold">You're invited to a VANTA community</h1>
            <p className="my-4 text-sm leading-6 text-[var(--text-secondary)]">Sign in to view the invitation and choose whether to join.</p>
            <Link href={signInHref} className={primary}>Sign in to continue</Link>
          </section>
        ) : failed || !community ? (
          <section className="rounded-3xl border border-current/10 bg-[var(--surface)] p-6 text-center">
            <Users size={36} className="mx-auto mb-4 text-theme-accent-base"/>
            <h1 role="alert" className="text-xl font-semibold">Community unavailable</h1>
            <p className="my-4 text-sm leading-6 text-[var(--text-secondary)]">This link may be invalid, expired, revoked, or intended for another account. Check your connection and sign in with the correct account.</p>
            <button type="button" onClick={() => setAttempt(value => value + 1)} className={primary}>Try again</button>
            <Link href="/discover" className="mt-4 inline-block text-sm font-medium text-[var(--text-secondary)] underline">Explore Discover</Link>
          </section>
        ) : (
          <section className="overflow-hidden rounded-3xl border border-current/10 bg-[var(--surface)] shadow-lg">
            <div className="h-20 bg-gradient-to-br from-theme-accent-base/25 via-theme-accent-base/10 to-transparent" aria-hidden="true"/>
            <div className="relative -mt-12 px-5 pb-6 sm:px-7">
              <div className="mx-auto grid h-24 w-24 place-items-center overflow-hidden rounded-full border-4 border-[var(--surface)] bg-theme-accent-base/15 text-theme-accent-base shadow-md">
                {community.avatar && !avatarFailed ? <img src={resolveMediaUrl(community.avatar)} alt="" width={96} height={96} decoding="async" onError={() => setAvatarFailed(true)} className="h-full w-full object-cover"/> : <KindIcon size={38}/>}
              </div>
              <div className="mt-4 text-center">
                <h1 className="break-words text-2xl font-bold leading-tight">{community.name}</h1>
                {community.handle && <p className="mt-1 break-all text-sm text-[var(--text-secondary)]">@{community.handle}</p>}
                <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-sm">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-theme-accent-base/15 px-3 py-1 font-medium"><KindIcon size={15} className="text-theme-accent-base"/>{community.isPrivate ? 'Private' : 'Public'} {channel ? 'channel' : 'group'}</span>
                  {community._count && <span className="text-[var(--text-secondary)]">{countLabel(community._count.members)} {channel ? (community._count.members === 1 ? 'subscriber' : 'subscribers') : (community._count.members === 1 ? 'member' : 'members')}</span>}
                </div>
              </div>
              <div className="my-6 border-t border-current/10 pt-5">
                <h2 className="text-sm font-semibold">About this {channel ? 'channel' : 'group'}</h2>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[var(--text-secondary)]">{community.description || community.category || (channel ? 'Follow updates from this VANTA channel.' : 'Connect with members of this VANTA group.')}</p>
                {community.owner?.username && <p className="mt-3 flex flex-wrap items-center gap-1 break-all text-xs text-[var(--text-secondary)]">Created by @{community.owner.username}{community.owner.verified && (community.owner.verificationType === 'BLUE' || community.owner.verificationType === 'GOLD') && <VerificationBadge type={community.owner.verificationType} size="xs" showTooltip/>}</p>}
              </div>
              {inviteToken && community.expiresAt && <p className="mb-3 text-xs text-[var(--text-secondary)]">This private invitation is single-use and expires {new Date(community.expiresAt).toLocaleString()}.</p>}
              {community.joined ? (
                <Link href={community.conversationId ? conversationHref(community.conversationId) : '/chat'} className={primary}><MessageCircle size={18}/>{community.conversationId ? 'Open ' + (channel ? 'channel' : 'group') : 'Open chats'}</Link>
              ) : (
                <button type="button" disabled={joining} onClick={() => void join()} className={primary}>{joining && <Loader2 size={18} className="animate-spin"/>}{joining ? 'Joining…' : inviteToken ? 'Accept invitation' : channel ? 'Subscribe to channel' : 'Join group'}</button>
              )}
              {!community.isPrivate && !inviteToken && <ActionLinks kind="join" target={community.id}/>}
              {!community.isPrivate && <button type="button" onClick={() => void copyLink()} className={secondary + ' mt-3'}><Share2 size={17}/>Copy invite link</button>}
            </div>
          </section>
        )}
        <p className="mt-6 text-center text-xs leading-5 text-[var(--text-secondary)]">Connect with communities on VANTA.</p>
      </div>
    </div>
  );
}

function countLabel(value: number) {
  const number = Math.max(0, Number(value) || 0);
  return number >= 1e6 ? (number / 1e6).toFixed(1) + 'M' : number >= 1e3 ? (number / 1e3).toFixed(1) + 'K' : String(number);
}
