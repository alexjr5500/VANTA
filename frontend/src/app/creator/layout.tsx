"use client";

import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import {
  Home, FileText, Radio, DollarSign, Crown, Users, BarChart3, Megaphone,
  MessageCircle, Wallet, Gift, Bell, Shield, BadgeCheck,
  X, LogOut, Menu, BellRing, Sparkles,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useVAiAccess } from '@/lib/useVAiAccess';
import { checkStudioAccess } from '@/lib/verificationApi';
import { cn } from '@/lib/utils';
import VantaLogo from '@/components/ui/VantaLogo';

// ---------------------------------------------------------------------------
// VANTA CREATOR STUDIO SHELL
// A dedicated professional workspace: persistent desktop sidebar (the app
// maps `lg` -> 701px), compact drawer + top bar on phones. Navigation only
// links to routes that exist — every destination is a real page. Access is
// gated by the existing checkStudioAccess entitlement check, preserved
// verbatim from the previous layout (including degraded mode on API failure).
// ---------------------------------------------------------------------------

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

interface NavSection {
  label: string;
  items: NavItem[];
}

const navSections: NavSection[] = [
  { label: 'Overview', items: [{ href: '/creator', label: 'Overview', icon: Home }] },
  { label: 'Content', items: [{ href: '/creator/content', label: 'Content Manager', icon: FileText }] },
  { label: 'AI', items: [{ href: '/creator/v-ai', label: 'V-Ai', icon: Sparkles }] },
  { label: 'Insights', items: [{ href: '/creator/analytics', label: 'Analytics', icon: BarChart3 }, { href: '/creator/amplifier', label: 'Amplifier', icon: Megaphone }] },
  { label: 'Live', items: [{ href: '/creator/live', label: 'Live Studio', icon: Radio }] },
  {
    label: 'Monetization',
    items: [
      { href: '/creator/earnings', label: 'Earnings', icon: DollarSign },
      { href: '/creator/monetization', label: 'Monetization', icon: Wallet },
      { href: '/creator/rewards', label: 'Follower Rewards', icon: Gift },
      { href: '/creator/subscriptions', label: 'Subscriptions', icon: Crown },
    ],
  },
  {
    label: 'Audience',
    items: [
      { href: '/creator/community', label: 'Community', icon: Users },
      { href: '/creator/inbox', label: 'Inbox', icon: MessageCircle },
    ],
  },
  {
    label: 'Account',
    items: [
      { href: '/creator/verification', label: 'Verification', icon: BadgeCheck },
      { href: '/creator/notifications', label: 'Notifications', icon: Bell },
      { href: '/creator/security', label: 'Security', icon: Shield },
    ],
  },
];

// Route-derived title so every /creator/* page shares ONE canonical studio
// header rendered by this layout.
const STUDIO_TITLES: Record<string, string> = {
  ...Object.fromEntries(
    navSections.flatMap((section) => section.items.map((item) => [item.href, item.label])),
  ),
  '/creator': 'Creator Studio',
  '/creator/upgrade': 'Upgrade',
};

const isNavActive = (pathname: string, href: string) =>
  href === '/creator' ? pathname === '/creator' : pathname === href || pathname.startsWith(href + '/');

function StudioNav({
  sections, pathname, onNavigate,
}: {
  sections: NavSection[];
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <>
      {sections.map((section) => (
        <section key={section.label} className="mb-4">
          <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-console-text-3">
            {section.label}
          </p>
          {section.items.map((item) => {
            const Icon = item.icon;
            const active = isNavActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'vc-focus group relative mb-0.5 flex min-h-11 items-center gap-3 rounded-[var(--vc-radius)] px-3 text-[13px] transition-colors',
                  active
                    ? 'bg-console-gold-soft font-semibold text-console-text'
                    : 'text-console-text-2 hover:bg-white/[0.04] hover:text-console-text',
                )}
              >
                {active && (
                  <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-console-gold" aria-hidden />
                )}
                <Icon size={16} className={active ? 'text-console-gold' : 'text-console-text-3 group-hover:text-console-text-2'} aria-hidden />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </section>
      ))}
    </>
  );
}


export default function CreatorLayout({ children }: { children: React.ReactNode }) {
  const { user, token, isLoading, logout } = useAuth();
  const vaiAccess = useVAiAccess(token);
  const visibleSections = vaiAccess.state === 'allowed' ? navSections : navSections.filter(section => section.label !== 'AI');
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    setDrawerOpen(false);
    scrollRef.current?.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    closeRef.current?.focus();
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onResize = () => { if (desktop.matches) setDrawerOpen(false); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setDrawerOpen(false); return; }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(drawerRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? []);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || !drawerRef.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !drawerRef.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    desktop.addEventListener('change', onResize);
    document.addEventListener('keydown', onKey);
    return () => { desktop.removeEventListener('change', onResize); document.removeEventListener('keydown', onKey); menuRef.current?.focus({ preventScroll: true }); };
  }, [drawerOpen]);

  // Check creator studio access on every route change
  useEffect(() => {
    if (!token || !pathname) {
      return;
    }

    // Skip access check for the upgrade page itself
    if (pathname === '/creator/upgrade') {
      return;
    }

    let active = true;
    const verifyAccess = async () => {
      try {
        const access = await checkStudioAccess(token);
        if (active && !access.allowed) {
          router.push('/creator/upgrade');
        }
      } catch {
        // If API fails, allow access (degraded mode) — unchanged behavior.
      }
    };

    void verifyAccess();
    return () => { active = false; };
  }, [token, pathname, router]);

  // Show a loading state while auth is being restored
  // This prevents showing the login prompt on page refresh
  if (isLoading) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center bg-console-bg">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-console-border border-t-console-gold" role="status" aria-label="Restoring session" />
      </div>
    );
  }

  if (!token) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center bg-console-bg px-4">
        <div className="vc-panel w-full max-w-sm p-8 text-center">
          <Radio size={34} className="mx-auto mb-4 text-console-gold" aria-hidden />
          <h1 className="text-lg font-semibold text-console-text">Creator Studio</h1>
          <p className="mt-1.5 text-sm text-console-text-3">Sign in to access your creator workspace.</p>
          <button
            onClick={() => router.push('/login')}
            className="vc-focus mt-6 inline-flex min-h-10 items-center rounded-[var(--vc-radius)] bg-console-gold px-6 text-sm font-semibold text-console-gold-fg transition-colors hover:bg-console-gold-hover"
          >
            Sign In
          </button>
        </div>
      </div>
    );
  }

  // V-Ai owns its screen and safe-area handling. The Studio entitlement
  // effect above still applies; the page also checks authenticated AI access.
  if (pathname === '/creator/v-ai') return <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[var(--background)] text-[var(--text-primary)]">{children}</div>;
  const title = STUDIO_TITLES[pathname || ''] || 'Creator Studio';


  return (
    <div className="vanta-creator-shell relative flex h-full min-h-0 w-full overflow-hidden bg-console-bg text-console-text">
      {drawerOpen && (
        <div className="absolute inset-0 z-50 min-[1024px]:hidden">
          <button type="button" tabIndex={-1} aria-label="Dismiss studio navigation" className="absolute inset-0 bg-black/70" onClick={() => setDrawerOpen(false)} />
          <aside ref={drawerRef} id="studio-drawer" role="dialog" aria-modal="true" aria-label="Creator Studio navigation"
            className="absolute inset-y-0 left-0 flex w-[min(300px,calc(100%_-_40px))] max-w-full flex-col border-r border-console-border bg-console-bg2">
            <div className="vanta-creator-header flex shrink-0 items-center justify-between border-b border-console-border px-4">
              <Link href="/creator" onClick={() => setDrawerOpen(false)} className="vc-focus flex items-center gap-2.5 rounded">
                <VantaLogo size={24} /><span className="text-sm font-semibold text-console-text">Creator Studio</span>
              </Link>
              <button ref={closeRef} type="button" onClick={() => setDrawerOpen(false)} data-vanta-back-close className="vc-focus grid h-11 w-11 place-items-center rounded-lg text-console-text-2" aria-label="Close navigation"><X size={20} aria-hidden /></button>
            </div>
            <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3" aria-label="Studio sections">
              <StudioNav sections={visibleSections} pathname={pathname} onNavigate={() => setDrawerOpen(false)} />
            </nav>
            <button type="button" onClick={logout} className="vc-focus flex min-h-12 shrink-0 items-center gap-3 border-t border-console-border px-6 text-sm text-console-text-2 hover:text-console-danger"><LogOut size={16} aria-hidden /> Logout</button>
          </aside>
        </div>
      )}

      <aside className="hidden min-h-0 w-[var(--vc-sidebar-w)] shrink-0 flex-col border-r border-console-border bg-console-bg2 min-[1024px]:flex" aria-label="Studio sidebar">
        <div className="vanta-creator-header flex shrink-0 items-center border-b border-console-border px-4">
          <Link href="/creator" className="vc-focus flex items-center gap-2.5 rounded"><VantaLogo size={24} /><span className="text-sm font-semibold">Creator Studio</span></Link>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3" aria-label="Creator Studio">
          <StudioNav sections={visibleSections} pathname={pathname} />
        </nav>
        <div className="shrink-0 border-t border-console-border px-4 py-3">
          <p className="truncate text-sm font-medium text-console-text">{user?.fullName || user?.username}</p>
          <p className="truncate text-xs text-console-text-3">{user?.email}</p>
          <button type="button" onClick={logout} className="vc-focus mt-2 flex min-h-11 items-center gap-2 text-sm text-console-text-2 hover:text-console-danger"><LogOut size={16} aria-hidden /> Logout</button>
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="vanta-creator-header z-10 flex shrink-0 items-center gap-2 border-b border-console-border bg-console-bg2 px-3 sm:px-5">
          <button ref={menuRef} type="button" onClick={() => setDrawerOpen(true)} aria-expanded={drawerOpen} aria-controls={drawerOpen ? 'studio-drawer' : undefined}
            className="vc-focus grid h-11 w-11 shrink-0 place-items-center rounded-lg text-console-text-2 hover:bg-white/[0.05] min-[1024px]:hidden" aria-label="Open studio navigation"><Menu size={21} aria-hidden /></button>
          <h1 className="min-w-0 flex-1 truncate text-base font-semibold text-console-text">{title}</h1>
          <Link href="/creator/notifications" aria-label="Studio notifications" aria-current={pathname === '/creator/notifications' ? 'page' : undefined} className={cn('vc-focus grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-white/[0.05]', pathname === '/creator/notifications' ? 'text-console-gold' : 'text-console-text-2')}><BellRing size={19} aria-hidden /></Link>
        </header>
        <div ref={scrollRef} data-vanta-creator-scroll className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain" aria-label={title + ' content'}>
          <section data-vanta-console-workspace="creator" className="vanta-creator-workspace">
            <div className="vanta-creator-page w-full min-w-0">{children}</div>
          </section>
        </div>
      </div>
    </div>
  );
}
