'use client';

import PageHeader from '@/components/ui/PageHeader';
import VerificationCenter from '@/components/verification/VerificationCenter';

export default function VerificationPage() {
  return <main className="min-h-full bg-[var(--background)] pb-20"><div className="mx-auto w-full max-w-3xl px-4 sm:px-8"><PageHeader title="Verification" back="/settings"/><VerificationCenter allowRequest/></div></main>;
}
