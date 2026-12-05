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
  const [showAgeReview, setShowAgeReview] = useState(false);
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
    <main className="mx-auto max-w-lg space-y-5 p-6 pb-20 text-[var(--text-primary)]">
      <h1 className="text-2xl font-bold">VANTA is 18+</h1>
      {status === 'required' ? <>
        <p className="text-[var(--text-secondary)]">Confirm your actual date of birth before using your account. This can only be submitted once.</p>
        <form onSubmit={submit} className="space-y-4">
          <label className="block">Date of birth
            <input className="mt-2 block w-full rounded-lg border border-white/20 bg-transparent p-3" type="date" required value={dateOfBirth} max={new Date().toISOString().slice(0,10)} onChange={e => setDateOfBirth(e.target.value)} />
          </label>
          {error && <p role="alert" className="text-red-300">{error}</p>}
          <button disabled={busy || !dateOfBirth} className="w-full rounded-lg bg-[#d6b45a] p-3 font-semibold text-black disabled:opacity-50">{busy ? 'Submitting…' : 'Confirm date of birth'}</button>
        </form>
      </> : status === 'underage' ? <p className="text-[var(--text-secondary)]">Your recorded date of birth does not meet the minimum age requirement. Access is restricted. Your account has not been deleted.</p> : status === 'adult' ? <Link href="/reels">Continue to VANTA</Link> : <p>Account eligibility could not be determined. Sign in again or contact support.</p>}
      {status === 'underage' && (
        <section aria-label="Date of birth review" className="space-y-3 border-t border-[var(--border)] pt-4">
          <p className="text-sm text-[var(--text-secondary)]">If your recorded date of birth is incorrect, you can request an age eligibility review when secure identity verification is available. VANTA remains restricted until your age is confirmed.</p>
          <button type="button" aria-expanded={showAgeReview} aria-controls="age-review-details" onClick={() => setShowAgeReview(value => !value)} className="w-full rounded-lg bg-[var(--vanta-gold)] p-3 font-semibold text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--vanta-gold)]">
            {showAgeReview ? 'Close review details' : 'Submit review'}
          </button>
          {showAgeReview && (
            <div id="age-review-details" className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--text-primary)] shadow-none">
              <h2 className="text-base font-semibold">Confirm your date of birth</h2>
              <p className="text-[var(--text-secondary)]">To request a review of an incorrect birth date, you will need:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>Your correct date of birth.</li>
                <li>A current selfie for identity confirmation.</li>
                <li>Your own valid government-issued identity document showing your date of birth and photograph.</li>
              </ul>
              <p role="status" className="rounded-md border border-[var(--border)] p-3 text-[var(--text-secondary)]">Secure identity-document submission is temporarily unavailable. No review has been submitted. Do not send your selfie or ID by email or upload it as a public post.</p>
              <p className="text-[var(--text-secondary)]">Only submit your own documents. A review does not grant access unless you meet VANTA’s minimum age requirement of 18.</p>
            </div>
          )}
        </section>
      )}
      <p className="text-sm text-[var(--text-secondary)]">For help accessing or deleting your data, email <a className="break-all underline" href="mailto:vantapp74@gmail.com">vantapp74@gmail.com</a>. Do not send identity documents by ordinary email.</p>
      <div className="flex flex-wrap gap-4 text-sm"><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><button onClick={logout}>Sign out</button></div>
    </main>
  );
}
