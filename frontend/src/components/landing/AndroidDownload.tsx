"use client";
import { useEffect, useRef, useState } from 'react';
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
import { Download, ShieldCheck, ChevronLeft, ChevronRight, ArrowUpRight } from 'lucide-react';
import VantaLogo from '@/components/ui/VantaLogo';
import { useNativeSettings } from '@/lib/nativeSettings';
import type { AndroidRelease } from '@/lib/androidRelease';

import Image from 'next/image';
import styles from './AndroidDownload.module.css';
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
  const gallery = useRef<HTMLDivElement>(null);
  function moveGallery(direction: number) {
    const track = gallery.current;
    if (!track) return;
    const first = track.firstElementChild;
    if (!first) return;
    const gap = Number.parseFloat(getComputedStyle(track).columnGap) || 0;
    track.scrollBy({ left: direction * (first.getBoundingClientRect().width + gap), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.brand} aria-label="VANTA home"><VantaLogo size={32} /><span>VANTA</span></Link>
        <Link href="/login" className={styles.webLink}>Open web app <ArrowUpRight size={15} aria-hidden="true" /></Link>
      </header>
      <section aria-labelledby="download-title" className={styles.hero}>
        <div className={styles.heroCopy}>
          <p className={styles.kicker}>THE VANTA APP · ANDROID</p>
          <h1 id="download-title">Create.<br />Connect. <em>Live.</em></h1>
          <p className={styles.lead}>Your feed, your people, your creativity. Discover a new way to experience social.</p>
          <div className={styles.actions}>
            {apple ? <p role="status" className={styles.notice}>APK files are for Android only. Continue using VANTA on the web on your Apple device.</p>
              : current ? <p role="status" className={styles.notice}>Your installed VANTA app is up to date.</p>
              : release ? <a className={styles.download} href={release.url} onClick={recordGoMineDownloadClick} referrerPolicy="no-referrer"><Download size={20} aria-hidden="true" />{android ? 'Download latest Android update' : 'Download for Android'}</a>
              : <p role="status" className={styles.notice}>An approved Android release is currently unavailable. Please check again later or continue on the web.</p>}
            {apple || !release || current ? <Link className={styles.download} href="/login">Continue on the web <ArrowUpRight size={18} aria-hidden="true" /></Link> : null}
          </div>
          {release && <p className={styles.releaseMeta}><ShieldCheck size={16} aria-hidden="true" /> Official production APK <span>·</span> v{release.version} <span>·</span> {(release.bytes / 1048576).toFixed(1)} MiB</p>}
          <p className={styles.ageNote}>VANTA accounts are for adults aged 18 and over.</p>
          {goMine && <section className={styles.notice} aria-labelledby="gomine-campaign-title">
            <h2 id="gomine-campaign-title" className="font-semibold">Join VANTA — GoMine Campaign</h2>
            <p className="mt-2">Complete the following steps:</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Download and install the VANTA app.</li>
              <li>Create your VANTA account using the optional campaign code <strong>GOMINE</strong>.</li>
              <li>Upload a profile picture.</li>
              <li>Publish your first original feed post.</li>
              <li>Upload your first original reel.</li>
              <li>Discover and follow at least 3 creators you genuinely like.</li>
            </ol>
            <p className="mt-2">Welcome to the VANTA community!</p>
          </section>}
        </div>
        <div className={styles.heroVisual}>
          <Image src={splashPreview} alt="VANTA mobile welcome screen with the gold winged logo and Create. Connect. Live. tagline" priority unoptimized className={styles.heroImage} sizes="(max-width: 767px) 230px, 340px" />
        </div>
      </section>
      <div className={styles.featureLine} aria-label="VANTA features"><span>POSTS</span><span>REELS</span><span>LIVE</span><span>CHAT</span><span>COMMUNITIES</span></div>
      <section aria-labelledby="preview-heading" className={styles.showcase}>
        <div className={styles.showcaseHeading}>
          <div>
            <p className={styles.kicker}>EXPLORE VANTA</p>
            <h2 id="preview-heading">Made for the way<br />you connect.</h2>
            <p className={styles.sectionDescription}>Get a closer look at the app.</p>
          </div>
          <div className={styles.galleryControls}>
            <button type="button" aria-label="Previous app preview" onClick={() => moveGallery(-1)}><ChevronLeft size={23} aria-hidden="true" /></button>
            <button type="button" aria-label="Next app preview" onClick={() => moveGallery(1)}><ChevronRight size={23} aria-hidden="true" /></button>
          </div>
        </div>
        <p className={styles.swipeHint}>Swipe to explore · 7 app screens</p>
        <div ref={gallery} role="region" aria-label="VANTA app previews" tabIndex={0} className={styles.gallery}>
          {appPreviews.map(({ image, title, description }, index) => (
            <figure key={title} className={styles.slide}>
              <div className={styles.slideVisual}>
                <Image src={image} alt={`VANTA mobile preview: ${title}`} unoptimized loading="lazy" className={styles.slideImage} sizes="(max-width: 639px) 78vw, (max-width: 1023px) 45vw, 30vw" />
              </div>
              <figcaption className={styles.slideCaption}>
                <p className={styles.slideNumber}>{String(index + 1).padStart(2, '0')} / 07</p>
                <h3>{title}</h3>
                <p>{description}</p>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>
      <section className={styles.install} aria-labelledby="install-title">
        <div>
          <p className={styles.kicker}>GET STARTED</p>
          <h2 id="install-title">Ready when you are.</h2>
          <p className={styles.sectionDescription}>Official Android release and installation guidance.</p>
        </div>
        <div className={styles.installDetails}>
          {!apple && <details>
            <summary>How to install on Android</summary>
            <ol>
              <li>Download the official APK above using your Android browser.</li>
              <li>Open the downloaded file. If Android requests permission, allow installation from that browser temporarily.</li>
              <li>Follow Android&apos;s installation prompt. Keep Play Protect enabled and do not bypass security warnings.</li>
              <li>Turn off the temporary installation permission, then open VANTA and sign in or create an account.</li>
            </ol>
            <p>For an update, install over your existing VANTA app. If Android rejects the update, do not uninstall or bypass the warning; contact support.</p>
          </details>}
          {release && <details>
            <summary>Release information &amp; SHA-256 checksum</summary>
            <p>Version {release.version} · {(release.bytes / 1048576).toFixed(1)} MiB · Released {new Date(release.publishedAt).toISOString().slice(0, 10)} (UTC)</p>
            <code>{release.sha256}</code>
          </details>}
          <Link className={styles.supportLink} href="/contact">Need help? Contact support <ArrowUpRight size={15} aria-hidden="true" /></Link>
        </div>
      </section>
      <footer className={styles.footer}>
        <Link href="/" className={styles.brand} aria-label="VANTA home"><VantaLogo size={26} /><span>VANTA</span></Link>
        <nav aria-label="Download help"><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><Link href="/contact">Support</Link></nav>
      </footer>
    </main>
  );
}
