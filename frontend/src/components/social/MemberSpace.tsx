'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, LockKeyhole, MessageCircle, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { apiDelete, apiGet, apiPost } from '@/lib/apiClient';
import './member-space.css';

const root = '/api/monetization/members';
const date = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
type Offer = { price: number; description: string; listed: boolean };
type Post = { id: string; body: string; createdAt: string };
type Reply = Post & { creator: boolean; username: string; canDelete: boolean };
type Data = {
  username: string; own: boolean; offer: Offer | null;
  metrics?: { members: number; credited: number };
  subscription: { currentPeriodEnd: string; autoRenew: boolean; price: number; tier: string } | null;
  posts: Post[]; next: string | null;
};

export default function MemberSpace({ studio = false, creatorId }: { studio?: boolean; creatorId?: string }) {
  const { token, user, isLoading } = useAuth();
  if (isLoading) return <p role="status">Loading…</p>;
  if (!token || !user) return <Link href="/login">Sign in to view subscriptions</Link>;
  if (!studio && creatorId === user.id) return <Link href="/creator/subscriptions">Open Creator Studio</Link>;
  const id = studio ? user.id : creatorId;
  if (!id) return null;
  return <Workspace key={user.id + ':' + id} id={id} token={token} />;
}

function Workspace({ id, token }: { id: string; token: string }) {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [body, setBody] = useState('');
  const version = useRef(0);
  const load = useCallback(async (cursor?: string) => {
    const request = ++version.current;
    setError('');
    try {
      const page = await apiGet<Data>(root + '/space/' + encodeURIComponent(id) + '?cursor=' + encodeURIComponent(cursor || ''), token, { skipCache: true });
      if (request !== version.current) return;
      setData(old => old && cursor && (page.own || page.subscription)
        ? { ...page, metrics: old.metrics, posts: [...old.posts, ...page.posts] } : page);
    } catch {
      if (request === version.current) { setData(undefined); setError('Couldn’t load this membership.'); }
    }
  }, [id, token]);
  useEffect(() => {
    void load();
    return () => { version.current++; };
  }, [load]);
  const end = data?.subscription?.currentPeriodEnd;
  useEffect(() => {
    if (!end) return;
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      const remaining = Date.parse(end!) - Date.now();
      if (remaining <= 0) { setData(undefined); setError('This membership period has ended.'); }
      else timer = setTimeout(check, Math.min(remaining, 86400000));
    }
    check();
    return () => clearTimeout(timer);
  }, [end]);

  async function run(action: () => Promise<unknown>, message: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await action();
      await load();
      setNotice(message);
    } catch { setError('Couldn’t save this change. Please try again.'); }
    finally { setBusy(false); }
  }
  const write = (path: string, payload: unknown) => apiPost(path, payload, token, undefined, { noRetry: true });
  const sub = data?.subscription;
  return <div className="member-space">
    {error && <p role="alert">{error} <button onClick={() => void load()}>Refresh</button></p>}
    {!data && !error && <p role="status">Loading subscriptions…</p>}
    {data && <>
      {data.own ? <>
        <div className="ms-line"><h1>Subscriptions</h1><Link href="/verification">Verification plans</Link></div>
        <div className="ms-stats">
          <Link href={'/profile/' + encodeURIComponent(data.username) + '/connections?tab=subscribers'}>
            Active subscribers<strong>{data.metrics?.members.toLocaleString()} <ChevronRight size={18} /></strong>
          </Link>
          <div>Lifetime credits (USD)<strong>${data.metrics?.credited.toFixed(2)}</strong></div>
        </div>
        <OfferForm initial={data.offer} busy={busy} save={offer => run(() => write(root + '/offer', offer), offer.listed ? 'Plan preview listed on your profile.' : 'Plan saved privately.')} />
      </> : <>
        <Link className="inline-flex items-center gap-2" href={'/profile/' + encodeURIComponent(data.username)}><ArrowLeft size={17} /> Back to profile</Link>
        <h1>@{data.username}</h1>
        {sub ? <section>
          <div className="ms-line"><h2>Subscriber</h2><strong>{sub.price.toLocaleString()} coins</strong></div>
          <p>Access through {date(sub.currentPeriodEnd)}.</p>
          {Date.parse(sub.currentPeriodEnd) - Date.now() < 3 * 86400000 && <p>Your current period ends soon.</p>}
          {sub.autoRenew ? confirm ? <>
            <p>Turn off renewal? You’ll keep your posts and comments access until this period ends.</p>
            <div className="ms-line"><button disabled={busy} className="ms-primary" onClick={() => void run(() => write('/api/monetization/subscribe/cancel', { creatorId: id }), 'Renewal turned off.')}>Confirm</button>
              <button onClick={() => setConfirm(false)}>Go back</button></div>
          </> : <button onClick={() => setConfirm(true)}>Turn off renewal</button> : <p>Renewal is off.</p>}
        </section> : data.offer ? <section>
          <h2>Subscription preview</h2>
          <p className="ms-body">{data.offer.description}</p>
          <strong>{data.offer.price.toLocaleString()} coins for 30 days</strong>
          <p>Subscriber posts and discussions are included. New subscriptions are unavailable. No coins will be taken.</p>
        </section> : <p>No subscription is available.</p>}
      </>}
      {notice && <p role="status">{notice}</p>}
      {(data.own || sub) && <>
        <section>
          <h2 className="flex items-center gap-2"><LockKeyhole size={17} /> Subscriber posts</h2>
          {data.own && <form onSubmit={e => {
            e.preventDefault();
            void run(async () => { await write(root + '/posts', { body }); setBody(''); }, 'Published to subscribers.');
          }}>
            <textarea aria-label="New subscriber post" rows={3} placeholder="Write to your subscribers…" maxLength={4000} value={body} onChange={e => setBody(e.target.value)} />
            <button className="ms-primary" disabled={busy || !body.trim()}>Publish to subscribers</button>
          </form>}
          {!data.posts.length && <p>No subscriber posts yet.</p>}
        </section>
        {data.posts.map(post => <article key={post.id}>
          <div className="ms-line"><small>{date(post.createdAt)}</small>
            {data.own && <button aria-label="Delete post" disabled={busy} onClick={() => {
              if (window.confirm('Delete this post and its comments?')) void run(() => apiDelete(root + '/posts/' + post.id, token), 'Post deleted.');
            }}><Trash2 size={16} /></button>}</div>
          <div className="ms-body">{post.body}</div>
          <Discussion token={token} postId={post.id} />
        </article>)}
        {data.next && <button disabled={busy} onClick={() => void load(data.next!)}>Older posts</button>}
      </>}
    </>}
  </div>;
}

function OfferForm({ initial, busy, save }: { initial: Offer | null; busy: boolean; save: (offer: Offer) => Promise<void> }) {
  const [price, setPrice] = useState(initial?.price.toString() || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [listed, setListed] = useState(initial?.listed || false);
  return <section>
    <h2>Subscription plan</h2>
    <p>Set a proposed price for 30 days of subscriber posts and discussions. Purchases are paused. Existing subscriptions keep their price.</p>
    <form onSubmit={e => { e.preventDefault(); void save({ price: Number(price), description, listed }); }}>
      <label>Price in VANTA coins<input required type="number" inputMode="numeric" min="1" max="2147483647" step="1" value={price} onChange={e => setPrice(e.target.value)} /></label>
      <label>What subscribers get<textarea rows={2} required maxLength={280} placeholder="Describe what you’ll share…" value={description} onChange={e => setDescription(e.target.value)} /></label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={listed} onChange={e => setListed(e.target.checked)} /> Show a preview on my profile</label>
      <button className="ms-primary" disabled={busy || !description.trim() || !price}>{listed ? 'Save and show preview' : 'Save privately'}</button>
    </form>
  </section>;
}

function Discussion({ token, postId }: { token: string; postId: string }) {
  const [items, setItems] = useState<Reply[]>();
  const [next, setNext] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const path = root + '/posts/' + postId + '/comments';
  async function refresh(cursor?: string, action?: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setError(false);
    try {
      if (action) await action();
      const result = await apiGet<{ items: Reply[]; next: string | null }>(path + '?cursor=' + encodeURIComponent(cursor || ''), token, { skipCache: true });
      setItems(old => cursor && old ? [...old, ...result.items] : result.items);
      setNext(result.next);
    } catch { setError(true); setItems(undefined); }
    finally { setBusy(false); }
  }
  return <div>
    <button disabled={busy} className="inline-flex items-center gap-2" onClick={() => items ? setItems(undefined) : void refresh()}><MessageCircle size={15} />{items ? 'Hide comments' : 'Comments'}</button>
    {error && <p role="alert">Couldn’t load the discussion. Tap Comments to retry.</p>}
    {items && <>
      {items.map(item => <div key={item.id} className="mb-3">
        <div className="ms-line"><strong>@{item.username} · {item.creator ? 'Creator' : 'Subscriber'}</strong>
          {item.canDelete && <button disabled={busy} aria-label="Delete comment" onClick={() => {
            if (window.confirm('Delete this comment?')) void refresh(undefined, () => apiDelete(root + '/comments/' + item.id, token));
          }}><Trash2 size={15} /></button>}</div>
        <div className="ms-body">{item.body}</div>
      </div>)}
      {next && <button disabled={busy} onClick={() => void refresh(next)}>Older comments</button>}
      <form onSubmit={e => {
        e.preventDefault();
        void refresh(undefined, async () => { await apiPost(path, { body }, token, undefined, { noRetry: true }); setBody(''); });
      }}>
        <label>Your username and subscriber status will be visible to members.
          <textarea aria-label="Comment" maxLength={600} rows={2} value={body} onChange={e => setBody(e.target.value)} /></label>
        <button disabled={!body.trim() || busy} className="ms-primary">Comment</button>
      </form>
    </>}
  </div>;
}
