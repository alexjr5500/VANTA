'use client';

import PageHeader from '@/components/ui/PageHeader';
import VerificationCenter from '@/components/verification/VerificationCenter';

export default function VerificationPage() {
  return <main className="min-h-full bg-[var(--background)] pb-20"><div className="mx-auto w-full max-w-2xl px-4 sm:px-8"><PageHeader back="/settings" className="!border-0 !bg-transparent !backdrop-blur-none -ml-2"/><VerificationCenter allowRequest/></div></main>;
}
