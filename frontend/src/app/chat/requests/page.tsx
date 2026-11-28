'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Clock3, Inbox as InboxIcon, MessageCircle, RefreshCw, Send, ShieldCheck, UserPlus } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import Avatar from '@/components/ui/Avatar';
import { useAuth } from '@/context/AuthContext';
import { apiGet, apiPost, apiPut } from '@/lib/apiClient';

type Peer = { id: string; username: string; avatar?: string | null };
type RequestStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED';
type RequestItem = { id: string; sender: Peer; recipient: Peer; status: RequestStatus; createdAt: string };
type Inbox = { incoming: RequestItem[]; outgoing: RequestItem[] };

const statusLabels: Record<RequestStatus, string> = { PENDING: 'Pending', ACCEPTED: 'Accepted', DECLINED: 'Declined', CANCELLED: 'Cancelled' };
const primary = 'flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl bg-[var(--vanta-gold)] px-3 text-sm font-semibold text-[#1f2630] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--vanta-gold)]';
const secondary = 'flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl border border-white/15 px-3 text-sm font-medium text-[var(--text-primary)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--vanta-gold)]';

function PeerIdentity({ peer }: { peer: Peer }) {
  return <Link href={'/profile/' + encodeURIComponent(peer.username)} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--vanta-gold)]">
    <Avatar src={peer.avatar} alt={peer.username} fallback={peer.username} size="lg" />
    <span className="min-w-0 break-all text-sm font-semibold">@{peer.username}</span>
  </Link>;
}

function EmptyState({ outgoing = false }: { outgoing?: boolean }) {
  const Icon = outgoing ? Send : InboxIcon;
  return <div className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/5 text-[var(--text-secondary)]"><Icon size={19} aria-hidden="true" /></span>
    <div className="min-w-0"><p className="text-sm font-medium">{outgoing ? 'No outgoing requests' : 'No pending incoming requests'}</p>
      <p className="mt-1 text-xs text-[var(--text-secondary)]">{outgoing ? 'Requests you send will appear here.' : 'New contact requests will appear here.'}</p></div>
  </div>;
}

export default function ChatRequestsPage() {
  const { token } = useAuth();
  const router = useRouter();
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const lock = useRef(false);
  useEffect(() => { setUsername(new URLSearchParams(window.location.search).get('to') || ''); }, []);
  // Never display a previous account's request history after the token changes.
  useEffect(() => { setInbox(null); setNotice(''); setError(''); setConfirmCancel(null); }, [token]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoadError('');
    setLoading(Boolean(token));
    if (token) apiGet<Inbox>('/api/messages/requests', token, { skipCache: true, signal: controller.signal })
      .then(data => { if (active) setInbox(data); })
      .catch(() => { if (active) setLoadError('Could not load requests.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [token, revision]);

  const refresh = () => setRevision(value => value + 1);
  const run = async (action: (authToken: string) => Promise<void>) => {
    if (!token || lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(token); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not complete action.'); }
    finally { lock.current = false; setBusy(false); }
  };

  const validUsername = /^[a-zA-Z0-9_]{1,30}$/.test(username.trim().replace(/^@/, ''));
  const submit = () => run(async (authToken) => {
    if (!validUsername) return;
    const result = await apiPost<RequestItem>('/api/messages/requests', { username: username.trim() }, authToken);
    setNotice(result.status === 'PENDING' ? 'Request is pending approval.' : result.status === 'ACCEPTED' ? 'This contact has already approved your request.' : result.status === 'CANCELLED' ? 'You previously cancelled this request. Another request cannot be sent to this contact.' : 'This contact has declined your request.');
    setUsername(''); refresh();
  });

  const review = (item: RequestItem, status: 'ACCEPTED' | 'DECLINED') => run(async (authToken) => {
    await apiPut('/api/messages/requests/' + encodeURIComponent(item.id), { status }, authToken);
    setInbox(old => old && ({ ...old, incoming: old.incoming.filter(request => request.id !== item.id) }));
    setNotice(status === 'ACCEPTED' ? 'Request accepted. This person may now start a chat, subject to your privacy settings.' : 'Request declined.');
    refresh();
  });

  const cancel = (item: RequestItem) => run(async (authToken) => {
    await apiPut('/api/messages/requests/' + encodeURIComponent(item.id) + '/cancel', {}, authToken);
    setInbox(old => old && ({ ...old, outgoing: old.outgoing.map(request => request.id === item.id ? { ...request, status: 'CANCELLED' } : request) }));
    setConfirmCancel(null); setNotice('Request cancelled.'); refresh();
  });
  const openChat = (peer: Peer) => run(async (authToken) => {
    const result = await apiPost<{ conversation: { id: string } }>('/api/messages/start', { participantIds: [peer.id] }, authToken);
    router.push('/chat?conversation=' + encodeURIComponent(result.conversation.id));
  });

  const disabled = busy || loading || !token;
  return <div className="flex h-[min(100%,var(--vanta-vh,100dvh))] min-h-0 w-full flex-col overflow-hidden bg-[var(--background)]">
    <PageHeader title="Message requests" back="/chat" className="px-3 bg-[var(--header-surface)]" actions={
      <button type="button" disabled={disabled} onClick={refresh} aria-label="Refresh requests" title="Refresh requests" className="grid h-11 w-11 place-items-center rounded-xl text-[var(--vanta-gold)] hover:bg-white/5 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--vanta-gold)]">
        <RefreshCw size={19} className={loading ? 'animate-spin motion-reduce:animate-none' : ''} />
      </button>
    } />
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(81px+var(--vanta-native-safe-bottom,env(safe-area-inset-bottom,0px)))] pt-4">
      <div className="mx-auto w-full max-w-2xl space-y-5">
        <div className="flex items-start gap-2.5 rounded-xl bg-[var(--surface)] p-3 text-xs leading-relaxed text-[var(--text-secondary)]">
          <ShieldCheck size={18} className="mt-0.5 shrink-0 text-[var(--vanta-gold)]" aria-hidden="true" />
          <p>Request permission to start a direct chat. No message content is sent before approval. Account privacy and blocks still apply.</p>
        </div>
        <section aria-labelledby="send-request-heading" className="space-y-3">
          <h2 id="send-request-heading" className="text-sm font-semibold">Send a contact request</h2>
          <form className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3" onSubmit={event => { event.preventDefault(); void submit(); }}>
            <label className="block text-xs font-medium text-[var(--text-secondary)]" htmlFor="request-username">VANTA username</label>
            <input id="request-username" value={username} onChange={event => setUsername(event.target.value)} maxLength={31} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="@username" className="min-h-12 w-full rounded-xl border border-white/15 bg-[var(--background)] px-3 text-base outline-none focus:border-[var(--vanta-gold)]" />
            <button type="submit" disabled={disabled || !validUsername} className={primary + ' w-full'}><UserPlus size={18} aria-hidden="true" /> Send request</button>
          </form>
        </section>
        {notice && <p role="status" className="rounded-lg bg-[var(--surface)] p-3 text-sm text-[var(--vanta-gold)]">{notice}</p>}
        {error && <p role="alert" className="rounded-lg border border-red-400/30 p-3 text-sm text-red-400">{error}</p>}
        {loading && <p role="status" className="text-xs text-[var(--text-secondary)]">Loading requests…</p>}
        {loadError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-400/30 p-3 text-sm"><span>{loadError}</span><button type="button" disabled={disabled} onClick={refresh} className={secondary}>Try again</button></div>}
        {!token && <p role="status" className="text-sm text-[var(--text-secondary)]">Sign in to view your requests.</p>}
        {inbox && <>
          <section aria-labelledby="incoming-heading" className="space-y-2">
            <h2 id="incoming-heading" className="flex items-center justify-between gap-2 text-sm font-semibold">Incoming requests <span className="text-xs text-[var(--text-secondary)]">{inbox.incoming.length}</span></h2>
            {inbox.incoming.length === 0 ? <EmptyState /> : inbox.incoming.map(item => <article key={item.id} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <div className="flex items-center gap-2"><PeerIdentity peer={item.sender} /><span className="shrink-0 text-xs text-[var(--text-secondary)]">{new Date(item.createdAt).toLocaleDateString()}</span></div>
              <div className="grid grid-cols-2 gap-2"><button type="button" disabled={disabled} onClick={() => void review(item, 'ACCEPTED')} className={primary}>Accept</button><button type="button" disabled={disabled} onClick={() => void review(item, 'DECLINED')} className={secondary}>Decline</button></div>
            </article>)}
          </section>
          <section aria-labelledby="outgoing-heading" className="space-y-2">
            <h2 id="outgoing-heading" className="flex items-center justify-between gap-2 text-sm font-semibold">Outgoing requests <span className="text-xs text-[var(--text-secondary)]">{inbox.outgoing.length}</span></h2>
            {inbox.outgoing.length === 0 ? <EmptyState outgoing /> : inbox.outgoing.map(item => <article key={item.id} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <div className="flex flex-wrap items-center gap-2"><PeerIdentity peer={item.recipient} />
                <span className={'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs ' + (item.status === 'PENDING' ? 'bg-[var(--background)] text-[var(--vanta-gold)]' : 'bg-[var(--background)] text-[var(--text-secondary)]')}>{item.status === 'PENDING' && <Clock3 size={12} aria-hidden="true" />}{statusLabels[item.status]}</span>
              </div>
              {item.status === 'PENDING' && (confirmCancel === item.id ? <div className="space-y-2">
                <p className="text-xs text-[var(--text-secondary)]">Cancel this request? You cannot send another request to this contact.</p>
                <div className="grid grid-cols-2 gap-2"><button type="button" disabled={disabled} onClick={() => setConfirmCancel(null)} className={secondary}>Keep request</button><button type="button" disabled={disabled} onClick={() => void cancel(item)} className={secondary + ' !text-red-400'}>Confirm cancel</button></div>
              </div> : <button type="button" disabled={disabled} onClick={() => setConfirmCancel(item.id)} className={secondary + ' w-full'}>Cancel request</button>)}
              {item.status === 'ACCEPTED' && <button type="button" disabled={disabled} onClick={() => void openChat(item.recipient)} className={primary + ' w-full'}><MessageCircle size={16} aria-hidden="true" /> Open chat</button>}
            </article>)}
          </section>
        </>}
      </div>
    </div>
  </div>;
}
