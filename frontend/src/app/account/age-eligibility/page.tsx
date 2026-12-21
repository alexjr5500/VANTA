'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import AgeEvidenceCopy from '@/components/AgeEvidenceCopy';
import { useAuth } from '@/context/AuthContext';
import { apiPost, apiGet, apiUpload } from '@/lib/apiClient';

const syntheticAgeQa = process.env.NEXT_PUBLIC_VANTA_SYNTHETIC_AGE_QA === 'true';

export default function AgeEligibilityPage() {
  const { user, token, updateUser, logout, isLoading, revalidateAccount } = useAuth();
  const router = useRouter();
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showAgeReview, setShowAgeReview] = useState(false);
  const [review, setReview] = useState<{id:string; status:string; expiresAt:string} | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [syntheticPilot, setSyntheticPilot] = useState(false);
  const [copyEnabled, setCopyEnabled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [claimedDob, setClaimedDob] = useState('');
  const [selfie, setSelfie] = useState<File | null>(null);
  const [identityDocument, setIdentityDocument] = useState<File | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const refreshReview = useCallback(async () => {
    if (!token) return;
    setReviewError('');
    // Account eligibility is authoritative even when the review service is
    // disabled, unavailable, or the user has since reached adulthood.
    try {
      const current = await revalidateAccount();
      if (!current) return;
      if (current.status === 'ACTIVE' && current.ageEligibility === 'adult') {
        router.replace('/reels');
        return;
      }
      if (current.status !== 'ACTIVE' || current.ageEligibility !== 'underage') return;
      const result = await apiGet<{enabled:boolean;syntheticPilot?:boolean;evidenceCopyEnabled?:boolean;review:{id:string;status:string;expiresAt:string}|null}>('/api/auth/age-review', token, {skipCache:true});
      setEnabled(result.enabled); setSyntheticPilot(result.syntheticPilot === true); setCopyEnabled(result.evidenceCopyEnabled === true); setReview(result.review);
    } catch {
      setReviewError('Unable to check account or review status. Try again.');
      setEnabled(false); setSyntheticPilot(false); setCopyEnabled(false);
    } finally { setLoaded(true); }
  }, [token, revalidateAccount, router]);
  useEffect(() => {
    if (!token || user?.status !== 'ACTIVE') return;
    void refreshReview();
    const checkVisible = () => { if (document.visibilityState === 'visible') void refreshReview(); };
    const interval = window.setInterval(checkVisible, 30000);
    window.addEventListener('focus', checkVisible);
    window.addEventListener('online', checkVisible);
    document.addEventListener('visibilitychange', checkVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', checkVisible);
      window.removeEventListener('online', checkVisible);
      document.removeEventListener('visibilitychange', checkVisible);
    };
  }, [token, user?.id, user?.status, user?.ageEligibility, refreshReview]);
  const submitReview = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !enabled || reviewBusy || !selfie || !identityDocument || !acknowledged || !claimedDob) return;
    setReviewBusy(true); setReviewError('');
    try {
      const form = new FormData();
      form.append('dateOfBirth', claimedDob);
      form.append('acknowledged', 'true');
      form.append('selfie', selfie);
      form.append('identityDocument', identityDocument);
      const result = await apiUpload<{review:{id:string;status:string;expiresAt:string}}>('/api/auth/age-review', form, token);
      setReview(result.review);
      setSelfie(null); setIdentityDocument(null); setClaimedDob(''); setAcknowledged(false);
    } catch (err) { setReviewError(err instanceof Error ? err.message : 'Unable to submit review.'); }
    finally { setReviewBusy(false); }
  };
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
          <button disabled={busy || !dateOfBirth} className="w-full rounded-lg bg-theme-accent-warm p-3 font-semibold text-black disabled:opacity-50">{busy ? 'Submitting…' : 'Confirm date of birth'}</button>
        </form>
      </> : status === 'underage' ? <p className="text-[var(--text-secondary)]">Your recorded date of birth does not meet the minimum age requirement. Access is restricted. Your account has not been deleted.</p> : status === 'adult' && user.status === 'ACTIVE' ? <button type="button" onClick={() => void refreshReview()}>Continue to VANTA</button> : <p>Account eligibility could not be determined. Sign in again or contact support.</p>}
      {status === 'underage' && (
        <section aria-label="Date of birth review" className="space-y-3 border-t border-[var(--border)] pt-4">
          <p className="text-sm text-[var(--text-secondary)]">If your recorded date of birth is incorrect, you can request an age eligibility review if you meet the minimum age requirement. VANTA remains restricted until your age is confirmed.</p>
          <button type="button" aria-expanded={showAgeReview} aria-controls="age-review-details" onClick={() => setShowAgeReview(value => !value)} className="w-full rounded-lg bg-[var(--vanta-gold)] p-3 font-semibold text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--vanta-gold)]">
            {showAgeReview ? 'Close review details' : 'Request age review'}
          </button>
          {showAgeReview && (
            <div id="age-review-details" className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--text-primary)] shadow-none">
              <h2 className="text-base font-semibold">Confirm your date of birth</h2>
              <p className="text-[var(--text-secondary)]">Only submit your own documents if your recorded date of birth is incorrect. An authorized reviewer checks them manually; uploads do not unlock your account.</p>
              {review && <p role="status" className="font-medium">Review status: {review.status === 'PENDING' ? 'Pending review' : review.status === 'REJECTED' ? 'Rejected — access remains restricted' : review.status === 'EXPIRED' ? 'Expired — you may submit again' : 'Approved — checking account eligibility'}</p>}
              <button type="button" className="underline" onClick={() => void refreshReview()}>Refresh review status</button>
              {copyEnabled && review?.status === 'PENDING' && <AgeEvidenceCopy key={user.id+':'+review.id} token={token} reviewId={review.id} />}
              {reviewError && <p role="alert" className="text-red-400">{reviewError}</p>}
              {!loaded ? <p>Checking review availability…</p> : !enabled && reviewError ? <p>Review availability could not be confirmed. Use Refresh review status to try again.</p> : !enabled ? <p role="status">Secure identity-document submission is temporarily unavailable. Do not send documents by email.</p> : review?.status === 'PENDING' || review?.status === 'APPROVED' ? <p>We will update your account only after confirming that you meet the minimum age requirement.</p> : (
                <form onSubmit={submitReview} className="space-y-4">
                  <label className="block">Correct date of birth<input required type="date" max={new Date().toISOString().slice(0,10)} value={claimedDob} onChange={e => setClaimedDob(e.target.value)} className="mt-1 block w-full rounded-lg border border-[var(--border)] bg-transparent p-3" /></label>
                  {syntheticPilot && <p role="note" className="text-amber-400">Production synthetic pilot only. Select the two exact test PNG files supplied by the owner. Never upload real photos or ID. This pilot cannot approve an age correction.</p>}
                  {syntheticAgeQa && <p role="note" className="text-amber-400">Synthetic QA only: select the exact selfie and ID PNGs downloaded from the QA launcher. Never use real photos or documents.</p>}
                  <label className="block">Current selfie<input required type="file" accept="image/jpeg,image/png,image/webp" capture={syntheticAgeQa || syntheticPilot ? undefined : "user"} onChange={e => setSelfie(e.target.files?.[0] || null)} className="mt-1 block w-full text-sm" /></label>
                  <label className="block">Government-issued photo ID showing date of birth<input required type="file" accept="image/jpeg,image/png,image/webp" onChange={e => setIdentityDocument(e.target.files?.[0] || null)} className="mt-1 block w-full text-sm" /></label>
                  <p className="text-[var(--text-secondary)]">JPEG, PNG or WebP, up to 5 MB each. Evidence is encrypted and restricted to authorized human reviewers. Active evidence is erased after a decision or seven days pending. Closed review metadata is subject to a 90-day retention limit, except for lawful preservation and separate audit obligations. We do not use age-review evidence for advertising or automated facial recognition. See the Privacy Policy.</p>
                  <label className="flex items-start gap-2"><input type="checkbox" required checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />I confirm these are my own documents and understand they will be used to review my age eligibility.</label>
                  <button type="submit" disabled={reviewBusy || !selfie || !identityDocument || !acknowledged || !claimedDob} className="w-full rounded-lg bg-[var(--vanta-gold)] p-3 font-semibold text-black disabled:opacity-50">{reviewBusy ? 'Submitting securely…' : 'Submit review'}</button>
                </form>
              )}
            </div>
          )}
        </section>
      )}
      <p className="text-sm text-[var(--text-secondary)]">For help accessing or deleting your data, email <a className="break-all underline" href="mailto:vantapp74@gmail.com">vantapp74@gmail.com</a>. Do not send identity documents by ordinary email.</p>
      <div className="flex flex-wrap gap-4 text-sm"><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><button onClick={logout}>Sign out</button></div>
    </main>
  );
}
