'use client';

// Shared appeal-status panel + submission form for the suspended/banned
// screens. The parent supplies the credential (restricted session token or
// banned appeal token) and receives the resulting appeal through onSubmitted.
import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { APPEAL_CATEGORY_OPTIONS, APPEAL_STATUS_COPY, timeAgoShort } from '@/lib/appealUi';
import { submitAppeal } from '@/lib/appealApi';
import type { AppealRecord } from '@/lib/adminApi';
import { InlineStatus } from './AccountNotice';

export function AppealStatusPanel({ appeal }: { appeal: AppealRecord }) {
  const copy = APPEAL_STATUS_COPY[appeal.status];
  return (
    <div className="mt-3 rounded-lg border border-[var(--border)] p-3 text-sm" role="status">
      <p className={appeal.status === 'APPROVED' ? "font-semibold text-emerald-300" : appeal.status === 'REJECTED' ? "font-semibold text-red-300" : "font-semibold text-amber-200"}>{copy?.label || appeal.status}</p>
      <p className="mt-1 text-[var(--text-primary)]">
        {appeal.status === 'APPROVED' && appeal.accountRestored
          ? 'This appeal was approved and the restriction was lifted. Check your current account status to continue.'
          : copy?.detail}
      </p>
      <p className="mt-2 text-xs text-[var(--text-secondary)]">
        {appeal.status === 'PENDING' || appeal.status === 'UNDER_REVIEW'
          ? `Submitted ${timeAgoShort(appeal.createdAt)} · ${appeal.category.replace(/_/g, ' ').toLowerCase()}`
          : `Decided ${appeal.reviewedAt ? timeAgoShort(appeal.reviewedAt) : 'recently'}`}
      </p>
    </div>
  );
}

export function AppealForm({
  credential,
  hasPreviousAppeal,
  onSubmitted,
  submitLabel,
}: {
  credential: string;
  hasPreviousAppeal: boolean;
  onSubmitted: (appeal: AppealRecord, alreadyPending: boolean) => void;
  submitLabel: string;
}) {
  const [category, setCategory] = useState<string>('ACCOUNT_RESTRICTION');
  const [explanation, setExplanation] = useState('');
  const [supportingInfo, setSupportingInfo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const submittingRef = useRef(false);

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    setFormError('');
    if (explanation.trim().length < 20) {
      setFormError('Please explain why the decision should be reviewed (at least 20 characters).');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await submitAppeal(credential, {
        category,
        explanation: explanation.trim(),
        supportingInfo: supportingInfo.trim() || undefined,
      });
      setExplanation('');
      setSupportingInfo('');
      onSubmitted(result.appeal, false);
    } catch (caught: any) {
      const code = caught?.data?.code;
      if (code === 'APPEAL_ALREADY_PENDING' && caught?.data?.details) {
        onSubmitted(caught.data.details, true);
      } else {
        setFormError(caught?.message || 'Could not submit your appeal. Please try again.');
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <form className="mt-5 space-y-4" onSubmit={event => { event.preventDefault(); void handleSubmit(); }}>
      <label className="block text-sm font-medium text-[var(--text-primary)]" htmlFor="appeal-category">
        Reason for appeal
      </label>
      <select
        id="appeal-category"
        disabled={submitting}
        value={category}
        onChange={(e) => setCategory(e.target.value)}
        className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm text-[var(--text-primary)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--active)]"
      >
        {APPEAL_CATEGORY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <label className="block text-sm font-medium text-[var(--text-primary)]" htmlFor="appeal-explanation">
        Explain your appeal
      </label>
      <textarea
        id="appeal-explanation"
        value={explanation}
        onChange={(e) => setExplanation(e.target.value)}
        rows={4}
        maxLength={4000}
        required
        minLength={20}
        disabled={submitting}
        aria-describedby="appeal-explanation-count"
        placeholder="Tell us why you think the decision should be reviewed."
        className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)] focus-visible:ring-2 focus-visible:ring-[var(--active)]"
      />
      <p id="appeal-explanation-count" className="text-right text-xs text-[var(--text-secondary)]">{explanation.length}/4000</p>
      <label className="block text-sm font-medium text-[var(--text-primary)]" htmlFor="appeal-support">
        Supporting information <span className="font-normal text-[var(--text-secondary)]">(optional)</span>
      </label>
      <textarea
        id="appeal-support"
        value={supportingInfo}
        onChange={(e) => setSupportingInfo(e.target.value)}
        rows={2}
        maxLength={2000}
        disabled={submitting}
        placeholder="Anything else a moderator should know…"
        className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)] focus-visible:ring-2 focus-visible:ring-[var(--active)]"
      />
      {formError ? <p role="alert" className="text-sm text-red-300">{formError}</p> : null}
      <button
        type="submit"
        disabled={submitting}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[var(--vanta-gold)] px-5 py-3 text-sm font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {submitting && <Loader2 size={15} className="animate-spin" aria-hidden />}
        {hasPreviousAppeal ? 'Submit a new appeal' : submitLabel}
      </button>
    </form>
  );
}

export function AppealSection({
  credential,
  latestAppeal,
  sectionLabel,
  onSubmitted,
}: {
  credential: string;
  latestAppeal: import('@/lib/adminApi').AppealRecord | null;
  sectionLabel: string;
  onSubmitted: (appeal: import('@/lib/adminApi').AppealRecord, alreadyPending: boolean) => void;
}) {
  const [notice, setNotice] = useState('');
  const openAppeal =
    latestAppeal && (latestAppeal.status === 'PENDING' || latestAppeal.status === 'UNDER_REVIEW')
      ? latestAppeal
      : null;

  const handleSubmitted = (appeal: import('@/lib/adminApi').AppealRecord, alreadyPending: boolean) => {
    setNotice(alreadyPending ? 'You already have an appeal awaiting review.' : 'Your appeal was submitted for review.');
    onSubmitted(appeal, alreadyPending);
  };

  return (
    <section aria-label={sectionLabel} className="mt-6 w-full border-t border-[var(--border)] pt-5">
      <h2 className="text-lg font-semibold text-[var(--text-primary)]">Appeal this decision</h2>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">A moderator will review your explanation and the account decision.</p>
      {notice ? (
        <InlineStatus tone="success">
          {notice}
        </InlineStatus>
      ) : null}
      {openAppeal ? (
        <>
          <AppealStatusPanel appeal={openAppeal} />
          <p className="mt-3 text-sm text-[var(--text-secondary)]">
            Your appeal is awaiting a decision. You do not need to submit it again.
          </p>
        </>
      ) : latestAppeal?.status === 'APPROVED' && latestAppeal.accountRestored ? (
        <AppealStatusPanel appeal={latestAppeal} />
      ) : (
        <>
          {latestAppeal ? <AppealStatusPanel appeal={latestAppeal} /> : null}
          <AppealForm
            credential={credential}
            hasPreviousAppeal={Boolean(latestAppeal)}
            onSubmitted={handleSubmitted}
            submitLabel="Submit appeal"
          />
        </>
      )}
    </section>
  );
}
