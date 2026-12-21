'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { resumeIntent } from '@/lib/socialIntent';

export default function IntentEntry() {
  return <Suspense fallback={null}><OpenIntent/></Suspense>;
}

function OpenIntent() {
  const { token, refreshToken, isLoading } = useAuth();
  const router = useRouter();
  const { action } = useParams<{ action: string }>();
  const query = useSearchParams();
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    if (isLoading || (!token && refreshToken)) return;
    const next = resumeIntent('/intent/' + action + '?' + query.toString(), Boolean(token));
    if (next) router.replace(next);
    else setInvalid(true);
  }, [router, token, refreshToken, isLoading, action, query]);
  return <main className="p-6 text-center text-[var(--text-primary)]">
    {invalid ? <><p>This action link is invalid.</p><Link className="underline" href="/">Open VANTA</Link></>
      : <p role="status">Opening VANTA…</p>}
  </main>;
}
