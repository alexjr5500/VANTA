'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import PageHeader from '@/components/ui/PageHeader';
import { API_BASE_URL } from '@/lib/api';

export default function UnsubscribePage() {
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<'ready' | 'busy' | 'done' | 'error'>('ready');
  const linkRead = useRef(false);
  useEffect(() => {
    if (linkRead.current) return;
    linkRead.current = true;
    const raw = window.location.hash.slice(1);
    try { setToken(decodeURIComponent(raw)); } catch { setToken(''); }
    window.history.replaceState(null, '', window.location.pathname);
  }, []);
  async function unsubscribe() {
    if (!token || status === 'busy' || status === 'done') return;
    setStatus('busy');
    try {
      const res = await fetch(API_BASE_URL + '/api/compliance/marketing/unsubscribe', {
        method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }), referrerPolicy: 'no-referrer',
      });
      if (!res.ok) throw new Error('Unable to unsubscribe');
      setToken(''); setStatus('done');
    } catch { setStatus('error'); }
  }
  return <div className="min-h-screen bg-[#07070d] text-white">
    <PageHeader title="Email preferences" back />
    <main className="mx-auto max-w-xl space-y-4 px-4 py-6 text-sm leading-7">
      <h1 className="text-xl font-semibold">Unsubscribe from promotional email</h1>
      <p>Security notices, purchase receipts and essential service messages are not affected.</p>
      {status === 'done' ? <p role="status">You have unsubscribed from promotional email.</p> : <>
        <button type="button" disabled={!token || status === 'busy'} onClick={() => void unsubscribe()} className="rounded-lg border border-white/40 px-4 py-2 font-semibold text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">{status === 'busy' ? 'Saving…' : 'Unsubscribe'}</button>
        {status === 'error' && <p role="alert">Unable to process this link. Please try again or use Privacy Center.</p>}
      </>}
      <p><Link className="underline underline-offset-4" href="/privacy-center?tab=consent">Manage preferences in Privacy Center</Link> or contact <a className="underline underline-offset-4" href="mailto:vantapp74@gmail.com">vantapp74@gmail.com</a>.</p>
    </main>
  </div>;
}
