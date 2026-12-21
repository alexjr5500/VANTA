"use client";
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useNativeSettings } from '@/lib/nativeSettings';
import { useAuth } from '@/context/AuthContext';
import { androidUpdateDismissKey, shouldOfferAndroidUpdate, validAndroidVersion } from '@/lib/androidLaunch';

export default function AndroidUpdateNotice() {
  const { settings, android } = useNativeSettings();
  const { user, isLoading } = useAuth();
  const pathname = usePathname();
  const [latest, setLatest] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const eligible = android && !isLoading && user?.status === 'ACTIVE' &&
    user.ageEligibility !== 'required' && user.ageEligibility !== 'underage' && validAndroidVersion(settings?.versionCode);
  useEffect(() => {
    if (!eligible) return;
    let cancelled = false;
    let pending = false;
    const controller = new AbortController();
    try { setDismissed(localStorage.getItem(androidUpdateDismissKey)); } catch { /* session-only dismissal */ }
    async function check() {
      if (cancelled || pending || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const response = await fetch('/download/release', { signal: controller.signal });
        const data = response.ok ? await response.json() : null;
        if (!cancelled) setLatest(validAndroidVersion(data?.versionCode) ? data.versionCode : null);
      } catch { if (!cancelled) setLatest(null); }
      finally { pending = false; }
    }
    void check();
    document.addEventListener('visibilitychange', check);
    const timer = window.setInterval(check, 15 * 60000);
    return () => { cancelled = true; controller.abort(); document.removeEventListener('visibilitychange', check); window.clearInterval(timer); };
  }, [eligible]);
  if (!eligible || !['/home', '/discover', '/reels'].includes(pathname) || !shouldOfferAndroidUpdate(settings?.versionCode, latest, dismissed)) return null;
  function dismiss() {
    const value = String(latest);
    setDismissed(value);
    try { localStorage.setItem(androidUpdateDismissKey, value); } catch { /* session-only dismissal */ }
  }
  return <aside aria-label="VANTA app update" className="fixed left-3 right-3 top-[calc(3.5rem+var(--vanta-native-safe-top,env(safe-area-inset-top,0px)))] z-50 mx-auto max-w-md rounded-xl border border-theme-accent-base/50 bg-[var(--surface)] p-3 shadow-xl">
    <p role="status" className="text-sm font-semibold text-[var(--text-primary)]">VANTA app update available</p>
    <p className="mt-1 text-xs text-[var(--text-secondary)]">Version 0.1.{latest} is ready to download.</p>
    <div className="mt-3 flex flex-wrap gap-2">
      <Link href="/download" onClick={dismiss} className="gold-button">View update</Link>
      <button type="button" onClick={dismiss} className="min-h-11 rounded-lg px-3 text-sm text-[var(--text-primary)]">Not now</button>
    </div>
  </aside>;
}
