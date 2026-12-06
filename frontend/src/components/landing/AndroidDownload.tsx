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

import Image from 'next/image';
import splashPreview from '../../../public/download-previews/splash.webp';
import homePreview from '../../../public/download-previews/home.webp';
import discoverPreview from '../../../public/download-previews/discover.webp';
import menuPreview from '../../../public/download-previews/menu.webp';
import createPreview from '../../../public/download-previews/create.webp';
import reelsPreview from '../../../public/download-previews/reels.webp';
import chatPreview from '../../../public/download-previews/chat.webp';
import profilePreview from '../../../public/download-previews/profile.webp';

const appPreviews = [
  { image: homePreview, title: 'Home feed', description: 'Share moments and discover posts from your community.' },
  { image: discoverPreview, title: 'Discover', description: 'Explore creators, conversations and trending content.' },
  { image: menuPreview, title: 'Your VANTA', description: 'Find your bookmarks, communities and creator tools.' },
  { image: createPreview, title: 'Create your way', description: 'Publish posts, upload reels, go live or share a story.' },
  { image: reelsPreview, title: 'Reels', description: 'Enjoy short videos and discover new creators.' },
  { image: chatPreview, title: 'Messaging', description: 'Stay connected with people, groups and channels.' },
  { image: profilePreview, title: 'Your profile', description: 'Make your space your own and share what matters.' },
];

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
  return <main className="landing-page min-h-screen bg-[#08090c] px-4 py-8 text-white sm:px-8 sm:py-12">
    <div className="mx-auto max-w-6xl space-y-10 sm:space-y-16">
      <Link href="/" className="inline-flex items-center gap-2 text-sm" aria-label="VANTA home"><VantaLogo size={28} /><strong>VANTA</strong></Link>
      <section aria-label="Official VANTA Android download" className="grid items-center gap-8 overflow-hidden rounded-3xl border border-[#c9a227]/30 bg-[radial-gradient(ellipse_at_top_right,_#3b2c12_0%,_#111113_52%,_#090a0d_100%)] p-5 sm:p-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)] lg:p-12">
        <div className="min-w-0 space-y-5">
        <Smartphone className="text-[#c9a227]" size={32} aria-hidden="true" />
        <p className="eyebrow">OFFICIAL ANDROID DOWNLOAD</p>
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl">Your world.<br /><span className="text-[#e9bf48]">Your VANTA.</span></h1>
        <p className="text-sm leading-relaxed text-white/70">Create. Connect. Live. Discover a new space for content, conversations and community. VANTA accounts are for adults aged 18 and over.</p>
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
        </div>
        <figure className="mx-auto w-full max-w-[300px] overflow-hidden rounded-2xl border border-[#c9a227]/25">
          <Image src={splashPreview} alt="VANTA mobile welcome screen with the gold winged logo and Create. Connect. Live. tagline" priority unoptimized className="block h-auto w-full" sizes="(max-width: 640px) 260px, 300px" />
        </figure>
      </section>
      <section aria-labelledby="preview-heading" className="space-y-5">
        <div className="space-y-2">
          <p className="eyebrow text-[#e9bf48]">THE VANTA EXPERIENCE</p>
          <h2 id="preview-heading" className="text-3xl font-bold tracking-tight sm:text-4xl">See what&apos;s inside.</h2>
          <p className="max-w-2xl text-sm leading-relaxed text-white/70 sm:text-base">Explore VANTA through these mobile previews. Swipe through the screens on mobile.</p>
        </div>
        <div role="region" aria-label="VANTA app previews" tabIndex={0} className="grid auto-cols-[minmax(0,80%)] grid-flow-col snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain pb-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e9bf48] sm:auto-cols-auto sm:grid-flow-row sm:grid-cols-2 sm:overflow-visible sm:snap-none lg:grid-cols-4">
          {appPreviews.map(({ image, title, description }) => (
            <figure key={title} className="min-w-0 snap-start overflow-hidden rounded-2xl border border-white/10 bg-[#111318]">
              <Image src={image} alt={`VANTA mobile preview: ${title}`} unoptimized loading="lazy" className="block h-auto w-full" sizes="(max-width: 639px) 80vw, (max-width: 1023px) 45vw, 25vw" />
              <figcaption className="space-y-1 p-4">
                <h3 className="font-semibold text-[#e9bf48]">{title}</h3>
                <p className="text-sm leading-relaxed text-white/70">{description}</p>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>
      {!apple && <section className="space-y-3 rounded-2xl border border-white/15 bg-[#111318] p-6 sm:p-8">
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
