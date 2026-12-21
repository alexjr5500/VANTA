'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/apiClient';
import { rotateListings } from '@/lib/homeFeedListings';
import PropertyCard from './PropertyCard';

type Preview = { id: string; title: string; isSaved: boolean };

export function useFeedHomes(viewerId: string | undefined, token: string | undefined, seed: string) {
  const [result, setResult] = useState<{ viewerId: string; seed: string; rows: Preview[] }>();
  useEffect(() => {
    if (!viewerId || !token) { setResult(undefined); return; }
    const controller = new AbortController();
    apiGet<{ data: Preview[] }>('/api/homes/feed', token, { skipCache: true, signal: controller.signal })
      .then(response => {
        if (controller.signal.aborted) return;
        const rows = Array.isArray(response?.data) ? rotateListings(response.data, seed) : [];
        setResult({ viewerId, seed, rows });
      })
      .catch(() => { if (!controller.signal.aborted) setResult(undefined); });
    return () => controller.abort();
  }, [viewerId, token, seed]);
  return result && result.viewerId === viewerId && result.seed === seed ? result.rows : [];
}

export function FeedHome({ listing }: { listing: Preview }) {
  return <section aria-label="VANTA Homes" className="min-w-0 py-3 text-[var(--text-primary)]">
    <div className="mb-2 flex items-center justify-between">
      <h2 className="text-sm font-semibold">VANTA Homes</h2>
      <Link href="/homes" className="flex min-h-11 items-center text-sm text-[var(--text-secondary)]">Browse homes</Link>
    </div>
    <PropertyCard listing={listing}/>
  </section>;
}
