'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { ArrowLeft, BadgeCheck, Search, UserCheck, UserPlus, Users, UserRound, X } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import VerificationBadge from '@/components/ui/VerificationBadge';
import { useAuth } from '@/context/AuthContext';
import { apiDelete, apiGet, apiPost } from '@/lib/apiClient';
import type { VerificationType } from '@/types/verification';
import './connections.css';

const tabs = [
  ['verified', 'Verified followers', BadgeCheck, 'No verified followers yet'],
  ['known', 'Followers you know', Users, 'Nobody you follow is here yet'],
  ['followers', 'Followers', UserRound, 'No followers yet'],
  ['following', 'Following', UserCheck, 'No accounts followed yet'],
  ['subscribers', 'Subscribers', UserPlus, 'You don’t have any subscribers yet'],
  ['subscriptions', 'Subscriptions', UserCheck, 'You don’t have any subscriptions yet'],
] as const;

type Person = {
  id: string; username: string; fullName?: string; avatarUrl?: string; bio?: string;
  verified: boolean; verificationType?: VerificationType; followsYou: boolean; isFollowing: boolean;
};
type Result = {
  name: string; counts: { followers: number; following: number };
  items: Person[]; nextCursor: string | null;
};

export default function ConnectionsPage() {
  return <Suspense fallback={<Skeleton />}><Connections /></Suspense>;
}

function Connections() {
  const { token, user, isLoading } = useAuth();
  const params = useParams();
  const username = String(params?.username || '');
  const query = useSearchParams();
  const router = useRouter();
  const own = user?.username?.toLowerCase() === username.toLowerCase();
  const available = own ? tabs : tabs.slice(0, 4);
  const selected = available.findIndex(([id]) => id === query?.get('tab'));
  const index = selected < 0 ? 2 : selected;
  const [tab, title, , empty] = available[index];
  const [direction, setDirection] = useState(0);
  const [search, setSearch] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const active = useRef<HTMLButtonElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [header, setHeader] = useState<Pick<Result, 'name' | 'counts'>>();
  const profile = '/profile/' + encodeURIComponent(username);

  useEffect(() => {
    active.current?.scrollIntoView({ inline: 'center', block: 'nearest' });
    setSearch(null);
    setFilter('');
  }, [tab]);
  useEffect(() => {
    const timer = setTimeout(() => setFilter(search?.trim().replace(/^@/, '') || ''), 220);
    return () => clearTimeout(timer);
  }, [search]);

  function select(next: number) {
    if (!available[next] || next === index) return;
    setDirection(next > index ? 1 : -1);
    window.history.replaceState(null, '', profile + '/connections?tab=' + available[next][0]);
  }

  if (isLoading) return <Skeleton />;
  if (!token || !user) return <Link className="block p-6" href={'/login?next=' + encodeURIComponent(profile + '/connections?tab=' + tab)}>Sign in to view connections</Link>;
  return <section className="connections" aria-label="Profile connections">
    <header>
      <button aria-label="Back to profile" onClick={() => window.history.length > 1 ? router.back() : router.replace(own ? '/profile' : profile)}><ArrowLeft size={21} /></button>
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-bold">{header?.name || username}</h1>
        {header && (tab === 'followers' || tab === 'following') && <small>{header.counts[tab].toLocaleString()} {title}</small>}
      </div>
      <button aria-label={search === null ? 'Search this list' : 'Close search'} onClick={() => setSearch(search === null ? '' : null)}>
        {search === null ? <Search size={19} /> : <X size={19} />}
      </button>
      <Link href="/discover" aria-label="Find people"><UserPlus size={20} /></Link>
    </header>
    <div className="connection-tabs" role="tablist" aria-label="Connections">
      {available.map(([id, label, Icon], i) => <button key={id} id={'tab-' + id} ref={i === index ? active : undefined}
        role="tab" aria-controls="connection-list" aria-selected={i === index} tabIndex={i === index ? 0 : -1}
        onClick={() => select(i)} onKeyDown={event => {
          const next = event.key === 'ArrowLeft' ? i - 1 : event.key === 'ArrowRight' ? i + 1 : event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1 : -1;
          if (!available[next]) return;
          event.preventDefault();
          document.getElementById('tab-' + available[next][0])?.focus();
          select(next);
        }}>{i === index && <Icon size={16} />}{label}</button>)}
    </div>
    {search !== null && <input type="search" autoFocus maxLength={80} aria-label="Search this list" placeholder={'Search ' + title.toLowerCase()} value={search}
      onKeyDown={e => { if (e.key === 'Escape') setSearch(null); }} onChange={e => setSearch(e.target.value)} />}
    {own && tab === 'subscribers' && <Link className="px-4 py-3 text-sm font-semibold underline" href="/creator/subscriptions">Manage creator subscriptions</Link>}
    <div id="connection-list" style={{ transformOrigin: 'center', '--slide': (direction * 32) + 'px' } as React.CSSProperties} role="tabpanel" aria-labelledby={'tab-' + tab} tabIndex={0}
      key={tab + ':' + filter + ':' + user.id}
      onTouchStart={e => {
        const point = e.touches[0];
        touch.current = e.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
      }}
      onTouchCancel={() => { touch.current = null; }}
      onTouchEnd={e => {
        const start = touch.current;
        touch.current = null;
        if (!start || !e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - start.x;
        const dy = e.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) > Math.max(55, Math.abs(dy) * 1.6)) select(index + (dx < 0 ? 1 : -1));
      }}>
      <Directory path={'/api/profiles/' + encodeURIComponent(username) + '/connections/' + tab + '?q=' + encodeURIComponent(filter)}
        viewer={user.id} token={token} empty={filter ? 'No matching accounts' : empty} setHeader={setHeader} adjustCount={delta => setHeader(prev => prev && ({ ...prev, counts: { ...prev.counts, following: Math.max(0, prev.counts.following + delta) } }))} tab={tab} own={own} />
    </div>
  </section>;
}

function Directory({ path, viewer, token, empty, setHeader, adjustCount, tab, own }: {
  path: string; viewer: string; token: string; empty: string; tab: string; own: boolean;
  adjustCount: (delta: number) => void;
  setHeader: (header: Pick<Result, 'name' | 'counts'>) => void;
}) {
  const [rows, setRows] = useState<Person[]>([]);
  const [cursor, setCursor] = useState('');
  const [more, setMore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const end = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    apiGet<Result>(path + '&cursor=' + encodeURIComponent(cursor), token, { skipCache: true }).then(data => {
      if (!active) return;
      setHeader({ name: data.name, counts: data.counts });
      setRows(old => cursor ? [...old.filter(row => !data.items.some(item => item.id === row.id)), ...data.items] : data.items);
      setMore(data.nextCursor);
    }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [path, token, cursor, retry, setHeader]);
  useEffect(() => {
    if (!more || !end.current || loading || error || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries[0]?.isIntersecting) setCursor(more);
    }, { rootMargin: '200px' });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [more, loading, error]);

  return <>
    {rows.map(person => <PersonRow membership={tab === 'subscriptions'} key={person.id} person={person} viewer={viewer} token={token}
      update={following => {
        setRows(old => old.map(row => row.id === person.id ? { ...row, isFollowing: following } : row));
        if (own && tab === 'following') adjustCount(following ? 1 : -1);
      }} />)}
    {loading ? rows.length ? <p role="status" className="p-4 text-center">Loading…</p> : <Skeleton />
      : error ? <div className="connection-message" role="alert">Couldn’t load this list. <button onClick={() => setRetry(n => n + 1)}>Try again</button></div>
      : !rows.length ? <div className="connection-message"><h2>{empty}</h2>
        {empty.startsWith('You don’t') && <p>{tab === 'subscribers' ? 'People who subscribe to you will appear here.' : 'Accounts you subscribe to will appear here.'}</p>}
        {own && tab === 'following' && empty.startsWith('No accounts') && <Link href="/discover">Find people</Link>}
      </div> : more && <button className="w-full p-4" ref={end} onClick={() => setCursor(more)}>Load more</button>}
  </>;
}

function PersonRow({ person, viewer, token, update, membership }: {
  membership: boolean;
  person: Person; viewer: string; token: string; update: (following: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const label = person.isFollowing ? 'Following' : person.followsYou ? 'Follow Back' : 'Follow';
  const href = '/profile/' + encodeURIComponent(person.username);
  async function toggle() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const path = '/api/profiles/' + encodeURIComponent(person.username) + '/follow';
      const result: { isFollowing?: boolean } = person.isFollowing ? await apiDelete(path, token) : await apiPost(path, {}, token);
      update(result?.isFollowing ?? !person.isFollowing);
      window.dispatchEvent(new CustomEvent('vanta:follow-updated', { detail: result }));
    } catch { setError('Couldn’t update this follow. Try again.'); }
    finally { setBusy(false); }
  }
  return <article className="connection-person">
    {person.followsYou && <small className="col-start-2 col-span-2 flex items-center gap-1"><UserRound size={12} />Follows you</small>}
    <Link href={href} tabIndex={-1} aria-hidden="true"><Avatar userId={person.id} name={person.fullName || person.username} src={person.avatarUrl || undefined} alt="" size="md" /></Link>
    <Link href={href} className="min-w-0">
      <strong className="flex items-center gap-1"><span className="truncate">{person.fullName || person.username}</span>
        {person.verified && person.verificationType && <VerificationBadge verified type={person.verificationType} size="sm" className="shrink-0" />}</strong>
      <small className="block truncate">@{person.username}</small>
    </Link>
    {viewer !== person.id && <button aria-label={(person.isFollowing ? 'Unfollow' : label) + ' @' + person.username}
      className={person.isFollowing ? 'following' : ''} disabled={busy} onClick={toggle}>{busy ? 'Saving…' : label}</button>}
    {membership && <Link className="col-start-2 col-span-2 py-2 text-sm font-semibold underline" href={'/members/' + encodeURIComponent(person.id)}>Posts and subscription settings</Link>}
    {person.bio && <Link href={href} className="connection-bio">{person.bio}</Link>}
    {error && <p role="alert" className="col-span-3">{error}</p>}
  </article>;
}

function Skeleton() {
  return <div role="status" aria-label="Loading connections" className="motion-safe:animate-pulse">
    {Array.from({ length: 10 }, (_, i) => <div key={i} className="connection-person" aria-hidden="true"><i /><i /><i /></div>)}
  </div>;
}
