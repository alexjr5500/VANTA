"use client";
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { API_BASE_URL } from '@/lib/api';

function recordGoMineDownloadClick() {
  try {
    if (new URLSearchParams(window.location.search).get('utm_source') !== 'gomine' ||
        localStorage.getItem('vanta_cookie_analytics_consent') !== 'granted' ||
        localStorage.getItem('vanta_cookie_marketing_consent') !== 'granted') return;
    void fetch(`${API_BASE_URL}/api/analytics/track`, {
      method: 'POST', keepalive: true, credentials: 'omit',
      headers: { 'Content-Type': 'application/json', 'x-vanta-analytics-consent': 'granted', 'x-vanta-marketing-consent': 'granted' },
      body: JSON.stringify({ eventType: 'gomine.apk_download_click', source: 'gomine', path: '/download' }),
    }).catch(() => {});
  } catch { /* Never interrupt the APK download. */ }
}
import { Download, ShieldCheck, Smartphone } from 'lucide-react';
import VantaLogo from '@/components/ui/VantaLogo';
import { useNativeSettings } from '@/lib/nativeSettings';
import type { AndroidRelease } from '@/lib/androidRelease';

export default function AndroidDownload({ release }: { release: AndroidRelease | null }) {
  const [goMine, setGoMine] = useState(false);
  useEffect(() => { setGoMine(new URLSearchParams(window.location.search).get('utm_source') === 'gomine'); }, []);
  const [apple, setApple] = useState(false);
  const { settings, android } = useNativeSettings();
  useEffect(() => {
    setApple(/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  }, []);
  const current = android && settings && release && settings.versionCode >= release.versionCode;
  return <main className="landing-page min-h-screen px-5 py-12">
    <div className="mx-auto max-w-xl space-y-6">
      <Link href="/" className="inline-flex items-center gap-2 text-sm" aria-label="VANTA home"><VantaLogo size={28} /><strong>VANTA</strong></Link>
      <section className="space-y-5 rounded-xl border border-white/15 bg-[#111113] p-6 sm:p-8">
        <Smartphone className="text-[#c9a227]" size={32} aria-hidden="true" />
        <p className="eyebrow">OFFICIAL ANDROID DOWNLOAD</p>
        <h1 className="text-3xl font-semibold">Get the VANTA app</h1>
        <p className="text-sm leading-relaxed text-white/70">Create. Connect. Live. VANTA accounts are for adults aged 18 and over.</p>
        {release && <div className="space-y-2 text-sm text-white/80">
          <p className="flex items-center gap-2"><ShieldCheck size={18} className="text-[#c9a227]" aria-hidden="true" /> Official production release</p>
          <p>Version {release.version} · {(release.bytes / 1048576).toFixed(1)} MiB</p>
          <p>Released {new Date(release.publishedAt).toISOString().slice(0, 10)} (UTC)</p>
        </div>}
        {apple ? <p role="status" className="text-sm text-white/80">APK files are for Android only. Continue using VANTA on the web on your Apple device.</p>
          : current ? <p role="status" className="text-sm text-white/80">Your installed VANTA app is up to date.</p>
          : release ? <a className="gold-button w-full" href={release.url} onClick={recordGoMineDownloadClick} referrerPolicy="no-referrer"><Download size={18} aria-hidden="true" />{android ? 'Download latest Android update' : 'Download VANTA for Android'}</a>
          : <p role="status" className="text-sm text-white/80">An approved Android release is currently unavailable. Please check again later or continue on the web.</p>}
        <Link className="secondary-button w-full" href="/login">Continue on the web</Link>
        {goMine && <p className="text-sm">Joining from GoMine? Enter the optional campaign code <strong>GOMINE</strong> when creating your account in VANTA.</p>}
        {release && <details className="text-xs text-white/70">
          <summary className="cursor-pointer">Verify APK SHA-256 checksum</summary>
          <code className="mt-2 block break-all">{release.sha256}</code>
        </details>}
      </section>
      {!apple && <section className="space-y-3 rounded-xl border border-white/15 p-6">
        <h2 className="text-lg font-semibold">How to install on Android</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-white/75">
          <li>Download the official APK above using your Android browser.</li>
          <li>Open the downloaded file. If Android requests permission, allow installation from that browser temporarily.</li>
          <li>Follow Android&apos;s installation prompt. Keep Play Protect enabled and do not bypass security warnings.</li>
          <li>Turn off the temporary installation permission, then open VANTA and sign in or create an account.</li>
        </ol>
        <p className="text-sm text-white/70">For an update, install over your existing VANTA app. If Android rejects the update, do not uninstall or bypass the warning; contact support.</p>
      </section>}
      <nav aria-label="Download help" className="flex flex-wrap gap-4 text-sm text-[#d6ba60]">
        <Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><Link href="/contact">Support</Link>
      </nav>
    </div>
  </main>;
}
