'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { apiPost } from '@/lib/apiClient';

export default function AgeEligibilityPage() {
  const { user, token, updateUser, logout, isLoading } = useAuth();
  const router = useRouter();
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (isLoading) return <main className="p-6 text-white">Checking account eligibility…</main>;
  if (!token || !user) return <main className="p-6 text-white"><Link href="/login">Sign in to continue</Link></main>;
  const status = user.ageEligibility;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!dateOfBirth || busy || status !== 'required') return;
    setBusy(true); setError('');
    try {
      const result = await apiPost<{ ageEligibility: 'adult' | 'underage' | 'required' }>('/api/auth/age-declaration', { dateOfBirth }, token, undefined, { noRetry: true });
      await updateUser({ ageEligibility: result.ageEligibility });
      if (result.ageEligibility === 'adult') router.replace('/reels');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to confirm your date of birth.');
    } finally { setBusy(false); }
  };
  return (
    <main className="mx-auto max-w-lg space-y-5 p-6 pb-20 text-white">
      <h1 className="text-2xl font-bold">VANTA is 18+</h1>
      {status === 'required' ? <>
        <p className="text-white/70">Confirm your actual date of birth before using your account. This can only be submitted once.</p>
        <form onSubmit={submit} className="space-y-4">
          <label className="block">Date of birth
            <input className="mt-2 block w-full rounded-lg border border-white/20 bg-transparent p-3" type="date" required value={dateOfBirth} max={new Date().toISOString().slice(0,10)} onChange={e => setDateOfBirth(e.target.value)} />
          </label>
          {error && <p role="alert" className="text-red-300">{error}</p>}
          <button disabled={busy || !dateOfBirth} className="w-full rounded-lg bg-[#d6b45a] p-3 font-semibold text-black disabled:opacity-50">{busy ? 'Submitting…' : 'Confirm date of birth'}</button>
        </form>
      </> : status === 'underage' ? <p className="text-white/70">Your recorded date of birth does not meet the minimum age requirement. Access is restricted. Your account has not been deleted.</p> : status === 'adult' ? <Link href="/reels">Continue to VANTA</Link> : <p>Account eligibility could not be determined. Sign in again or contact support.</p>}
      <p className="text-sm text-white/70">If your recorded birth date is wrong, or you need help accessing or deleting your data, <a className="underline" href="mailto:vantapp74@gmail.com">contact support</a>. Do not send identity documents by ordinary email.</p>
      <div className="flex flex-wrap gap-4 text-sm"><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><button onClick={logout}>Sign out</button></div>
    </main>
  );
}
