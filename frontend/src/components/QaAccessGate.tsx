'use client';

import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { API_BASE_URL } from '@/lib/api';

const QA = process.env.NEXT_PUBLIC_VANTA_LIVE_QA === '1';

async function checkSession(signal?: AbortSignal) {
  const response = await fetch(API_BASE_URL + '/qa/session/status', {
    method: 'GET', credentials: 'include', cache: 'no-store', redirect: 'error', signal,
  });
  return response.status === 204;
}

export default function QaAccessGate({ children }: { children: ReactNode }) {
  const [admitted, setAdmitted] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!QA) return;
    const controller = new AbortController();
    let active = true;
    const verify = async () => {
      let valid = false;
      try { valid = await checkSession(controller.signal); } catch { /* fail closed */ }
      if (active) { setAdmitted(valid); setChecking(false); }
    };
    void verify();
    const timer = window.setInterval(() => { void verify(); }, 30000);
    const onVisible = () => { if (!document.hidden) void verify(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { active = false; controller.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = field.current;
    if (!input || busy) return;
    const code = input.value.trim();
    input.value = '';
    if (!/^[a-f0-9]{64}$/i.test(code)) { setError('Enter your assigned 64-character QA access credential.'); return; }
    setBusy(true); setError('');
    try {
      const response = await fetch(API_BASE_URL + '/qa/session', {
        method: 'POST', headers: { 'X-VANTA-QA-Access': code },
        credentials: 'include', cache: 'no-store', redirect: 'error',
      });
      if (response.status !== 204 || !await checkSession()) throw Error('QA admission failed');
      setAdmitted(true);
    } catch {
      setError('QA access denied or unavailable. Confirm the gateway is enabled and the browser permits the QA session cookie.');
    } finally { setBusy(false); }
  }

  if (!QA || admitted) return <>{children}</>;
  return (
    <main className="min-h-dvh flex items-center justify-center px-6">
      <section className="w-full max-w-md space-y-4 rounded-2xl border border-white/10 p-6">
        <p className="text-sm font-semibold uppercase tracking-widest">VANTA · Internal QA</p>
        <h1 className="text-2xl font-semibold">Tester access required</h1>
        <p className="text-sm">Use only your assigned QA credential and synthetic test account. Never enter production account details.</p>
        {checking ? <p role="status">Checking tester session…</p> : (
          <form onSubmit={signIn} className="space-y-3">
            <label htmlFor="qa-access" className="block text-sm">QA access credential</label>
            <input id="qa-access" ref={field} type="password" autoComplete="off" spellCheck={false} required className="w-full rounded-lg border bg-transparent p-3" />
            <button type="submit" disabled={busy} className="w-full rounded-lg bg-white p-3 font-semibold text-black">{busy ? 'Verifying…' : 'Unlock QA'}</button>
          </form>
        )}
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </section>
    </main>
  );
}
