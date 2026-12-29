'use client';

import React, { useState, useEffect, memo, useCallback, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useAuth } from '@/context/AuthContext';
import DownloadManager from '@/components/social/DownloadManager';
import DeviceAccountHost from '@/components/auth/DeviceAccountHost';
import { deviceAccountsEligible, openDeviceAccounts } from '@/lib/deviceAccountApi';
import { useAccountSwitchHold } from '@/lib/useAccountSwitchHold';
import { useVAiAccess } from '@/lib/useVAiAccess';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { bottomNavScrollDecision, rememberRouteOffset, takeRouteOffset } from '@/lib/navigationInteraction';
import { cn } from '@/lib/utils';
import { notificationDestination } from '@/lib/notificationDestination';
import { isConstrainedNetwork } from '@/lib/networkBudget';
import { readContentPrefs } from '@/lib/useContentPrefs';
import { scheduleStartupResources } from '@/lib/startupResources';
import { isSettingsPage, settingsScrollKey, parseSettingsScrollOffset } from '@/lib/settingsPersistence';
import {
  Video,
  Bell,
  Settings,
  LogOut,
  X,
  Home,
  Bookmark,
  Sparkles,
  Gift,
  Store,
  Download,
  LayoutDashboard,
  ChevronRight,
  Plus,
} from 'lucide-react';
import VantaLogo from '@/components/ui/VantaLogo';
import { PrimaryNavIcon } from '@/components/navigation/PrimaryNavIcon';
import { PRIMARY_NAVIGATION, activePrimaryNavigation } from '@/lib/primaryNavigation';
import Avatar from '@/components/ui/Avatar';




import StoryComposer from '@/components/story/StoryComposer';
import { useContentCreation } from '@/components/create/ContentCreationContext';
import { UploadManagerProvider } from '@/components/upload/UploadManagerContext';
import UploadIndicator from '@/components/upload/UploadIndicator';
import { useNotifications } from '@/context/NotificationContext';
import { useChatUnread } from '@/context/ChatUnreadContext';
import { useCalls } from '@/context/CallContext';
import { mountVisualViewport } from '@/lib/visualViewport';
import { useGlobalSystemBars, useReelsSystemBars } from '@/lib/nativeSettings';
import IncomingCallBanner from '@/components/messages/IncomingCallBanner';
import ChatCallOverlay from '@/components/messages/ChatCallOverlay';
import GlobalGiftAnimations from '@/components/gifts/GlobalGiftAnimations';
import { useToast } from '@/components/ui/Toast';
import { useLocalizedUiText } from '@/lib/i18n/useLocalizedUiText';

// Keep heavy creation flows out of the startup bundle. Once opened they stay
// mounted until the shell unmounts, retaining the existing close/reset behavior.
const CreatePostModal = dynamic(() => import('@/components/create/CreatePostModal'), { ssr: false });
const GoLiveModal = dynamic(() => import('@/components/create/GoLiveModal'), { ssr: false });
const ReelUploader = dynamic(() => import('@/components/create/ReelUploader'), { ssr: false });
const CreateHub = dynamic(() => import('@/components/create/CreateHub'), { ssr: false });

function useOpened(open: boolean) {
  const [opened, setOpened] = useState(open);
  useEffect(() => { if (open) setOpened(true); }, [open]);
  return open || opened;
}

// Secondary destinations live in one compact mobile sheet. The permanent
// navigation below stays focused on the five primary product actions.
const mainNavItems = [
  { href: '/live', icon: Video, label: 'Live', group: 'Explore' },
  { href: '/homes', icon: Home, label: 'Homes', group: 'Explore' },
  { href: '/bookmarks', icon: Bookmark, label: 'Bookmarks', group: 'Explore' },
  { href: '/creator/v-ai', icon: Sparkles, label: 'V-Ai', group: 'Explore' },
  { href: '/creator', icon: LayoutDashboard, label: 'Creator Studio', group: 'Creator & Shop' },
  { href: '/balance', icon: Store, label: 'VANTA Shop', group: 'Creator & Shop' },
  { href: '/gifts', icon: Gift, label: 'Gifts', group: 'Creator & Shop' },
  { href: '/settings', icon: Settings, label: 'Settings', group: 'Account' },
  { href: '/download', icon: Download, label: 'Get VANTA app', group: 'Account' },
];

// Keep the shell quiet; content and creators provide the visual focus.
const BackgroundEffects = memo(function BackgroundEffects() {
  return <div className="pointer-events-none fixed inset-0 z-0 bg-[var(--background)]" />;
});

// Discover drawer: secondary destinations, grouped around the existing routes.
const MobileMenu = memo(function MobileMenu({
  open,
  onClose,
  pathname,
  onLogout,
  user,
}: {
  open: boolean;
  onClose: () => void;
  pathname: string;
  onLogout: () => void;
  user?: any;
}) {
  const { token } = useAuth();
  // Fetch capability only when Discover's drawer is open. Preserve the existing
  // backend entitlement and feature gate; never advertise a disabled workspace.
  const vaiAccess = useVAiAccess(open ? token : null);
  const visibleNavItems = mainNavItems.filter(item => item.href !== '/creator/v-ai' || (vaiAccess.state === 'allowed' && vaiAccess.inference));
  const { unreadCount: notificationUnread } = useNotifications();
  const { chatUnreadCount: chatUnread } = useChatUnread();
  const tr = useLocalizedUiText();
  const reducedMotion = useReducedMotion();
  const drawerRef = useRef<HTMLElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  useEffect(() => {
    if (!open) { setConfirmLogout(false); return; }
    const previous = document.activeElement as HTMLElement | null;
    drawerRef.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
      if (event.key !== 'Tab') return;
      const elements = Array.from(drawerRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') || []);
      const first = elements[0], last = elements[elements.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || !drawerRef.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !drawerRef.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus({ preventScroll: true }); };
  }, [open, onClose]);
  const navBadgeFor = (href: string) => {
    if (href === '/chat') return chatUnread;
    if (href === '/notifications') return notificationUnread;
    return 0;
  };
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.button
            type="button"
            aria-label="Close menu"
            className="fixed inset-0 z-[60] cursor-default bg-black/55" tabIndex={-1}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            data-vanta-origin-menu ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="VANTA navigation"
            className="fixed inset-y-0 left-0 z-[61] flex h-[var(--vanta-vh,100dvh)] w-[82vw] max-w-[340px] flex-col overflow-hidden bg-[var(--surface)] pt-[var(--vanta-edge-safe-top,env(safe-area-inset-top))] pb-[var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom))]"
            initial={reducedMotion ? false : { x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ duration: reducedMotion ? 0 : 0.22, ease: 'easeOut' }}
            onTouchStart={event => { const t = event.touches[0]; touchStart.current = t ? { x: t.clientX, y: t.clientY } : null; }}
            onTouchCancel={() => { touchStart.current = null; }}
            onTouchEnd={event => { const start = touchStart.current; const t = event.changedTouches[0]; touchStart.current = null; if (start && t && start.x - t.clientX > 70 && Math.abs(t.clientY - start.y) < 50) onClose(); }}
          >
            
            <div className="flex h-14 shrink-0 items-center justify-between gap-2 px-5">
              <div className="flex min-w-0 items-center gap-3">
                <VantaLogo size={28} />
                <span aria-hidden="true" className="truncate text-base font-semibold tracking-[.18em] text-[var(--active)]">VANTA</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-[var(--text-primary)] hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)] transition-colors"
                aria-label="Close menu"
              >
                <X size={22} strokeWidth={1.8} />
              </button>
            </div>

            {user && (
              <Link href="/profile" onClick={onClose} aria-label="Open your profile" className="mx-3 mb-2 flex min-h-[72px] shrink-0 items-center gap-3 rounded-lg px-2 py-2 hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]">
                <Avatar
                  src={user.profile?.avatarUrl || user.avatarUrl || user.avatar}
                  userId={user.id}
                  name={user.fullName || user.username}
                  alt={user.username || 'User'}
                  size="lg"
                  status="online"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold text-[var(--text-primary)]">{user.fullName || user.username || 'Guest'}</p>
                  <p className="truncate text-sm text-[var(--text-secondary)]">@{user.username || 'user'}</p>
                </div>
                <ChevronRight size={17} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
              </Link>
            )}

            <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-hide px-3 py-2" aria-label="More VANTA destinations">
              {['Explore', 'Creator & Shop', 'Account'].map(group => (
                <section key={group} aria-label={tr(group)} className="mb-4 last:mb-0">
                  <h2 className="px-2 pb-1.5 text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)]">{tr(group)}</h2>
                  {visibleNavItems.filter(item => item.group === group).map(item => {
                    const isActive = pathname === item.href || pathname?.startsWith(item.href + '/');
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={onClose}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                          'flex min-h-12 w-full min-w-0 items-center gap-3 rounded-lg px-2 py-2 transition-colors active:bg-[var(--surface-active)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]',
                          isActive ? 'bg-[var(--active-soft)] font-semibold text-[var(--active)]' : 'text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                        )}
                      >
                        <span className="relative grid w-7 shrink-0 place-items-center">
                          <Icon size={21} strokeWidth={1.8} aria-hidden="true" className={isActive ? 'text-[var(--active)]' : 'text-[var(--text-secondary)]'} />
                          {navBadgeFor(item.href) > 0 && (
                            <span className="absolute -right-2 -top-2 grid h-4 min-w-[16px] place-items-center rounded-full bg-theme-accent-base px-1 text-[9px] font-bold leading-none text-black ring-2 ring-[var(--surface)]">
                              {navBadgeFor(item.href) > 99 ? '99+' : navBadgeFor(item.href)}
                            </span>
                          )}
                        </span>
                        <span className="min-w-0 break-words text-sm">{tr(item.label)}</span>
                      </Link>
                    );
                  })}
                </section>
              ))}
            </nav>

            <div className="shrink-0 px-3 pb-3 pt-2">
              {confirmLogout ? <div className="space-y-2 px-2 py-1"><p className="text-sm text-[var(--text-primary)]">Log out of VANTA?</p><div className="flex gap-2"><button type="button" className="min-h-11 flex-1 rounded-lg bg-[var(--surface-secondary)] text-sm" onClick={() => setConfirmLogout(false)}>Cancel</button><button type="button" className="min-h-11 flex-1 rounded-lg text-sm text-[var(--error)]" onClick={onLogout}>Log out</button></div></div> : <button
                type="button"
                onClick={() => setConfirmLogout(true)}
                className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium text-[var(--error)] hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)] transition-colors"
                aria-label="Logout"
              >
                <span className="grid w-7 shrink-0 place-items-center"><LogOut size={21} strokeWidth={1.8} aria-hidden="true" /></span>
                {tr('Logout')}
              </button>}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
});

// Main AppLayout component — V2 Redesign
export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user, logout } = useAuth();
  const accountHold = useAccountSwitchHold(openDeviceAccounts, deviceAccountsEligible(user));
  useEffect(() => {
    if (!user?.id || pathname !== '/home') return;
    return scheduleStartupResources();
  }, [user?.id, pathname]);
  const warmedRoutes = useRef(false);
  useEffect(() => {
    if (!user?.id) { warmedRoutes.current = false; return; }
    if (warmedRoutes.current || pathname !== '/home') return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (readContentPrefs().lowerData || isConstrainedNetwork(connection) || !navigator.onLine) return;
    // Do not compete with the first feed paint. Warm just two common route bundles.
    const timer = window.setTimeout(() => {
      if (document.visibilityState !== 'visible' || !navigator.onLine || readContentPrefs().lowerData || isConstrainedNetwork(connection)) return;
      warmedRoutes.current = true;
      router.prefetch('/profile'); router.prefetch('/notifications');
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [user?.id, pathname, router]);
  const tr = useLocalizedUiText();
  const { unreadCount: notificationUnread } = useNotifications();
  const { chatUnreadCount: chatUnread } = useChatUnread();
  const { chatCalls } = useCalls();
  const { activeFlow, reelFile, openReelUploader, createHubOpen, openCreateHub, openStoryModal, closeCreateHub, closeAll, christmasOwner } = useContentCreation();
  const { latestNotification: notificationToast, dismissLatestNotification } = useNotifications();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const closeMobileMenu = useCallback(() => setMobileMenuOpen(false), []);
  const [isFloatingCreateOpen, setIsFloatingCreateOpen] = useState(false);
  const [bottomNavHidden, setBottomNavHidden] = useState(false);
  const reduceMotion = useReducedMotion();
  const routeOffsets = useRef(new Map<string, number>());
  const historyDestination = useRef<string | null>(null);
  useEffect(() => { routeOffsets.current.clear(); historyDestination.current = null; }, [user?.id]);
  useEffect(() => {
    const onPopState = () => {
      const target = window.location.pathname;
      historyDestination.current = target !== pathname ? target : null;
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [pathname]);
  const persistentSettingsNav = isSettingsPage(pathname || '');
  const isCreatorStudio = pathname === '/creator' || Boolean(pathname?.startsWith('/creator/'));
  const isVAiPage = pathname === '/creator/v-ai';
  const isConnections = /^\/profile\/[^/]+\/connections\/?$/.test(pathname || '');
  const persistentBottomNav = persistentSettingsNav || isCreatorStudio || isConnections;
  // Settings must not inherit the previous feed's hidden navigation state.
  const hideBottomNav = !persistentBottomNav && bottomNavHidden;

  // Let the frontmost visible overlay consume Android Back before WebView
  // history changes. Chat's capture-phase handler gets the first chance to
  // dismiss a nested conversation sheet, so respect defaultPrevented here.
  useEffect(() => {
    const handleNativeBack = (event: Event) => {
      if (event.defaultPrevented) return;
      const overlays = Array.from(document.querySelectorAll<HTMLElement>(
        '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-vanta-overlay], dialog[open], [role="menu"], [role="listbox"]'
      )).filter(el => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return !el.closest('[aria-hidden="true"], [inert], [hidden]') && style.opacity !== '0' && style.display !== 'none' &&
          style.visibility !== 'hidden' && style.pointerEvents !== 'none' &&
          rect.width > 0 && rect.height > 0;
      });
      const top = overlays.at(-1);
      if (top) {
        event.preventDefault();
        // Never dismiss a busy confirmation or fall through to page history.
        if (top.getAttribute('aria-busy') === 'true') return;
        const close = top.querySelector<HTMLButtonElement>('[data-vanta-back-close]') ??
          top.querySelector<HTMLButtonElement>('button[aria-label^="Close"], button[aria-label^="Cancel"], button[aria-label^="Back"], button[aria-label="Go back"], button[title="Close"]');
        if (close) {
          if (!close.disabled && close.getAttribute('aria-disabled') !== 'true') close.click();
          return;
        }
        top.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        return;
      }
      if (createHubOpen) { event.preventDefault(); closeCreateHub(); return; }
      if (activeFlow) { event.preventDefault(); closeAll(); return; }
      if (mobileMenuOpen) { event.preventDefault(); setMobileMenuOpen(false); return; }
      if (isFloatingCreateOpen) {
        // A page-owned composer is still visible; never navigate the page
        // behind it. Let the owner handle its existing Escape close action.
        event.preventDefault();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }
    };
    window.addEventListener('vanta-native-back', handleNativeBack);
    return () => window.removeEventListener('vanta-native-back', handleNativeBack);
  }, [activeFlow, createHubOpen, mobileMenuOpen, isFloatingCreateOpen, closeCreateHub, closeAll]);

  // The bottom navigation is shared by the whole app, so observe scrolls at
  // the document capture phase. This catches the shell scroller and page-owned
  // nested scrollers (Home, Discover, Profile, Chat, and standard pages) alike.
  useEffect(() => {
    // Settings are task-oriented: scrolling and restored offsets never hide
    // the navigation. Keep the existing feed scroll behavior elsewhere.
    if (persistentBottomNav) return;
    const lastPositions = new WeakMap<Element, number>();
    // Seed the primary scroller after route restoration, not at a stale offset.
    const seedFrame = window.requestAnimationFrame(() => {
      const shell = document.querySelector('[data-vanta-scroll]');
      if (shell) lastPositions.set(shell, shell.scrollTop);
    });
    let frame = 0;
    let pendingHidden = false;
    const queueNavVisibility = (hidden: boolean) => {
      pendingHidden = hidden;
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setBottomNavHidden(current => current === pendingHidden ? current : pendingHidden);
      });
    };

    const handleScroll = (event: Event) => {
      // Reels and the dedicated request inbox keep primary navigation visible
      // while users swipe or scroll their content.
      if (pathname === '/chat/requests' || pathname?.startsWith('/reels')) {
        queueNavVisibility(false);
        return;
      }

      const target = event.target;
      const scroller =
        target instanceof Document
          ? target.scrollingElement
          : target instanceof Element
            ? target
            : null;
      if (!(scroller instanceof Element)) return;
      // Overlays, horizontal lists and small nested scroll panels must not
      // move the app's primary navigation. Immersive pages keep their own
      // main vertical scroller and can still drive the footer.
      if (scroller.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-vanta-overlay], [role="menu"], [role="listbox"]')) return;
      if (scroller.scrollHeight <= scroller.clientHeight + 8) return;
      const shell = document.querySelector('[data-vanta-scroll]');
      if (shell && scroller !== shell && !shell.contains(scroller)) return;
      if (shell && scroller !== shell && shell.scrollHeight > shell.clientHeight + 8 && window.getComputedStyle(shell).overflowY !== 'hidden') return;
      if (document.activeElement?.closest('[aria-label="Mobile navigation"]')) return;

      const position = scroller.scrollTop;
      const previous = lastPositions.get(scroller);
      lastPositions.set(scroller, position);

      const decision = bottomNavScrollDecision(previous, position);
      if (decision !== null) queueNavVisibility(decision);
    };

    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', handleScroll, true);
      if (frame) window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(seedFrame);
    };
  }, [pathname, persistentBottomNav]);

  useEffect(() => {
    setBottomNavHidden(false);
  }, [pathname]);

  useEffect(() => {
    const handleFloatingCreate = (event: Event) => {
      setIsFloatingCreateOpen(Boolean((event as CustomEvent<{ open?: boolean }>).detail?.open));
    };
    window.addEventListener('vanta:floating-create-open', handleFloatingCreate);
    return () => window.removeEventListener('vanta:floating-create-open', handleFloatingCreate);
  }, []);
  const ownsChristmasDraft = !christmasOwner || christmasOwner === user?.id;
  const postOpen = activeFlow === 'post' && ownsChristmasDraft;
  useEffect(() => { if (!ownsChristmasDraft) closeAll(); }, [ownsChristmasDraft, closeAll]);
  const mountHub = useOpened(createHubOpen);
  const mountPost = useOpened(postOpen);
  const mountLive = useOpened(activeFlow === 'live');
  const mountReel = useOpened(activeFlow === 'reel');

  // Surface push-intent failures (e.g. "call no longer available" after
  // tapping Answer on an expired notification) as toasts.
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  useEffect(() => {
    const onPushToast = (event: Event) => {
      const message = (event as CustomEvent<{ message?: string }>).detail?.message;
      if (message) {
        void toastRef.current.error('Call unavailable', message);
      }
    };
    window.addEventListener('vanta-push-toast', onPushToast);
    return () => window.removeEventListener('vanta-push-toast', onPushToast);
  }, []);

  // Mount the global visual-viewport / mobile-keyboard tracker once. It writes
  // --vanta-vh / --vanta-kb / --vanta-safe-bottom on :root so every fixed
  // composer, sheet, dialog and popup can stay above the on-screen keyboard.
  useEffect(() => mountVisualViewport(), []);

  // Pages now scroll inside the app's single [data-vanta-scroll] container
  // (the Chat scrolling model) instead of the document. Next.js resets the
  // document scroll on navigation, so we reset the container here — otherwise
  // a tall page would leave the next page starting mid-scroll. The Settings
  // "return and keep my place" feature intentionally re-applies its saved
  // offset once from the shell. Individual settings links only save offsets.
  useEffect(() => {
    const container = document.querySelector<HTMLElement>('[data-vanta-scroll]');
    const isHistoryReturn = historyDestination.current === pathname;
    historyDestination.current = null;
    let offset = takeRouteOffset(routeOffsets.current, pathname || '', isHistoryReturn);
    if (pathname && isSettingsPage(pathname)) {
      try {
        const key = settingsScrollKey(pathname);
        const saved = sessionStorage.getItem(key);
        if (saved !== null) offset = parseSettingsScrollOffset(saved);
        sessionStorage.removeItem(key);
      } catch { /* storage unavailable */ }
    }
    container?.scrollTo({ top: offset, behavior: 'auto' });
    // Only standard shell-owned scroll is restored here. Chat, feeds, media
    // and Creator Studio retain their existing page-owned scroll behavior.
    const saveOffset = () => {
      if (!container || !pathname || window.location.pathname !== pathname || window.getComputedStyle(container).overflowY === 'hidden') return;
      rememberRouteOffset(routeOffsets.current, pathname, container.scrollTop);
    };
    container?.addEventListener('scroll', saveOffset, { passive: true });
    // The Discover menu is page-scoped. Always dismiss it when navigating so
    // its drawer can never linger over Home, Reels, Profile, or another route.
    setMobileMenuOpen(false);
    return () => container?.removeEventListener('scroll', saveOffset);
  }, [pathname]);

  useEffect(() => {
    if (!notificationToast) return;
    const timer = window.setTimeout(dismissLatestNotification, 5000);
    return () => window.clearTimeout(timer);
  }, [dismissLatestNotification, notificationToast]);

  // Canonical drawer entry point. Pages open the VANTA menu through their
  // PageHeader's `onMenu` slot (see lib/openAppMenu) instead of a floating
  // overlay button that fought sticky headers and back buttons for the same
  // top-left corner of the shell.
  useEffect(() => {
    const open = () => {
      // This three-line drawer belongs to Discover only. Other pages may have
      // their own leading controls and must not open this Discover drawer.
      if (window.location.pathname === '/discover') setMobileMenuOpen(true);
    };
    window.addEventListener('vanta:open-menu', open);
    return () => window.removeEventListener('vanta:open-menu', open);
  }, []);

  const isAuthPage = ['/login', '/register', '/forgot-password', '/terms', '/privacy', '/community-guidelines', '/download', '/'].includes(pathname || '');
  // Chat is a separate application surface with /chat as its only route.
  const isChatPage = pathname?.startsWith('/chat');
  const selectedPrimaryNav = activePrimaryNavigation(pathname);
  // Conversation view (direct, group, or channel) is immersive; keep the
  // bottom navigation only on the Chat inbox/list surface.
  const isChatConversation = pathname === '/chat' && Boolean(searchParams.get('conversation'));
  const isPostDetailPage = Boolean(pathname && /^\/post\/[^/]+/.test(pathname));
  const isPostReplyPage = Boolean(pathname && /^\/post\/[^/]+\/reply$/.test(pathname));
  const isReelsPage = pathname?.startsWith('/reels');
  useGlobalSystemBars();
  useReelsSystemBars(pathname === '/reels' || Boolean(pathname?.startsWith('/reels/')));
  const isHomePage = pathname === '/home';
  const isEditProfilePage = pathname === '/profile/editprofile';
  // Discover is a primary tab like Home — it renders its own full-bleed,
  // edge-to-edge compact header and grabs the whole shell,
  // so it must not be inset by the default `px-4 py-5` page padding.
  const isDiscoverPage = pathname === '/discover';
  const isCommunityInvite = Boolean(pathname && /^\/communities\/[^/]+\/?$/.test(pathname));
  const isLiveViewer = /^\/live\/[^/]+$/.test(pathname || '');
  // Go-Live is a full-screen immersive capture surface — it owns the whole
  // viewport (camera fills the screen) and must not show the app navigation.
  const isGoLivePage = pathname === '/live/go-live';
  // The Story/Status viewer is a full-screen surface like Reels / the Live
  // viewer: it must occupy exactly the viewport so the page never scrolls.
  const isStoryPage = pathname?.startsWith('/stories');
  const isReelsFeed = pathname === '/reels';
  // A single-Reel page (/reels/:id) is an immersive viewing surface too: the
  // Reel owns the viewport exactly like the Reels feed, so it receives no
  // shell scroll container, no padding and no bottom navigation.
  const isReelViewerPage = Boolean(pathname && /^\/reels\/.+/.test(pathname));
  // Admin and Creator Studio are desktop-style consoles that previously relied
  // on the shell padding; keep their classic low bottom inset so their layout
  // is byte-for-byte unchanged while they gain the standard scroll container.
  const isAdminConsole = pathname === '/admin' || Boolean(pathname?.startsWith('/admin/'));
  const isConsolePage = isAdminConsole || pathname?.startsWith('/creator');
  // Immersive surfaces own the entire viewport and manage their own scrolling
  // (Chat is the reference implementation). Every other page is a standard
  // scroll page: the shell owns the dynamic viewport (100dvh), <main> fills it
  // exactly, and the page content scrolls inside a single container — the same
  // scrolling model Chat uses. The Live viewer/studio stay full-bleed but are
  // given the scroll fallback so a short viewport (keyboard, address bar)
  // can never clip their controls. Go-Live is a true immersive surface: the
  // camera feed owns the viewport and the page manages its own layers.
  // Settings (including the legacy Edit Profile entry) renders its own
  // persistent, full-bleed PageHeader (back + title) using the canonical
  // sticky-top pattern. As a standard scroll page it still scrolls inside the
  // shared container, so we only zero the container's top inset below — this
  // lets the sticky header sit flush against the shell's top edge (like Home /
  // Discover) while the Settings content scrolls beneath it.
  const isSettingsRoute = persistentSettingsNav || pathname === '/profile/editprofile';
  // Homes and +Property own their page-specific sticky headers and need the
  // same flush-to-top, full-bleed scroll surface as Discover without importing
  // any Discover header content.
  const isHomesEditor = pathname === '/homes/create';
  const isHomesDetail = Boolean(pathname && /^\/homes\/[^/]+$/.test(pathname) && !['/homes/create', '/homes/manage', '/homes/saved'].includes(pathname));
  const isHomesTaskPage = isHomesEditor || isHomesDetail;
  const isHomesHeaderRoute = pathname === '/homes' || isHomesTaskPage;
  // Notifications, Bookmarks, Gift Store (canonical route /gifts), Balance and
  // the Live feed render the same Discover-style full-bleed sticky header, so
  // they get the same flush-top treatment as Settings (the shell zeroes its top
  // inset below; each page keeps `px-4` so its header can bleed edge-to-edge
  // while the content retains its intended inset).
  const isFlushHeaderRoute =
    pathname === '/notifications' ||
    pathname === '/bookmarks' ||
    pathname === '/gift-store' ||
    pathname === '/gifts' ||
    pathname === '/balance' ||
    pathname === '/live' ||
    pathname === '/terms' ||
    pathname === '/privacy' ||
    pathname === '/community-guidelines';

  const isProfilePage = pathname === '/profile' || (pathname?.startsWith('/profile/') && pathname !== '/profile/settings');
  const isImmersiveSurface = isCreatorStudio || isHomesTaskPage || isChatPage || isHomePage || isDiscoverPage || isStoryPage || isReelsFeed || isReelViewerPage || isGoLivePage || isProfilePage || isPostReplyPage;
  const isScrollPage = !isImmersiveSurface;
  // Appearance is a focused settings task; keep its back header and safe-area padding.
  const isAppearanceSettings = pathname === '/settings/appearance';
  const showBottomNav = !isAdminConsole && !isAppearanceSettings && !isVAiPage && !isCommunityInvite && !isHomesTaskPage && !isEditProfilePage && !isPostDetailPage &&
    (!isReelsPage || isReelsFeed) && !isLiveViewer && !isStoryPage && !isGoLivePage &&
    !isChatConversation && !createHubOpen && !activeFlow && !isFloatingCreateOpen;

  const handleLogout = useCallback(() => {
    logout();
    setMobileMenuOpen(false);
  }, [logout]);

  // Recovery pages must never expose product navigation or mount product content
  // while the authentication redirect is catching up with the current route.
  const isAccountRecovery = Boolean(pathname?.startsWith('/account/'));
  const ageRestricted = user?.ageEligibility === 'required' || user?.ageEligibility === 'underage';
  const needsRecovery = (user?.status === 'ACTIVE' && ageRestricted) ||
    (user?.status === 'SUSPENDED' && user.ageEligibility !== 'adult') ||
    user?.status === 'DEACTIVATED' || user?.status === 'SCHEDULED_FOR_DELETION';
  if (needsRecovery && !isAccountRecovery && !['/terms', '/privacy', '/community-guidelines'].includes(pathname || '')) {
    return <div className="vanta-edge-auth-shell"><main role="status" className="p-6 text-[var(--text-primary)]">Checking account access…</main></div>;
  }
  if (isAuthPage || isAccountRecovery) {
    return <div className="vanta-edge-auth-shell">{children}</div>;
  }

  return (
    <div data-vanta-edge-surface={isVAiPage ? 'vai' : isReelsPage || isStoryPage || isGoLivePage || isLiveViewer ? 'media' : isChatPage && pathname === '/chat' ? 'chat' : isHomePage || isDiscoverPage || (isProfilePage && !isEditProfilePage && !persistentSettingsNav) ? 'feed' : 'standard'} data-vanta-edge-nav={showBottomNav ? 'visible' : 'hidden'} data-vanta-discover-shell={isDiscoverPage ? '' : undefined} className={cn(
      // TRUE FULL-SCREEN shell: the shell IS the browser/device viewport at every
      // breakpoint. No phone-frame max-width, no desktop letterboxing. All pages
      // scroll inside the shell's [data-vanta-scroll] region; immersive surfaces
      // (chat, home, discover, reels, stories, go-live) own their own scrolling.
      'vanta-app-shell relative w-full max-w-none overflow-hidden bg-[var(--background)] text-[var(--text-primary)]',
      isVAiPage ? 'h-[var(--vanta-vh,100dvh)]' : 'h-[100dvh]',
      persistentSettingsNav && 'vanta-settings-viewport'
    )}>
      <DeviceAccountHost key={user?.id ?? 'anonymous'} />
      <DownloadManager />
      {!isChatPage && <BackgroundEffects />}

      <div className="relative z-10 flex h-full min-h-0 flex-col overflow-hidden">
        <AnimatePresence>
          {notificationToast && !isChatPage && (
            <motion.button
              initial={{ opacity: 0, y: -16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12 }}
              onClick={() => { router.push(notificationDestination(notificationToast) ?? '/notifications'); dismissLatestNotification(); }}
              className="vanta-edge-notification fixed right-4 top-4 z-[100] w-[min(360px,calc(100vw-2rem))] rounded-xl border border-white/10 bg-[#1F2630]/95 p-4 text-left shadow-2xl backdrop-blur-xl"
            >
              <span className="flex items-start gap-3"><Bell className="mt-0.5 text-theme-accent-bright" size={18} /><span><strong className="block text-sm text-white">{notificationToast.title || 'New notification'}</strong><span className="mt-1 block text-xs text-white/60">{notificationToast.message}</span></span><X onClick={(event) => { event.stopPropagation(); dismissLatestNotification(); }} className="ml-auto text-white/40" size={15} /></span>
            </motion.button>
          )}
        </AnimatePresence>
        {!isChatPage && <>
          {mountHub && <CreateHub open={createHubOpen} onClose={closeCreateHub} />}
          {mountPost && ownsChristmasDraft && <CreatePostModal open={postOpen} initialIntent="post" onClose={closeAll} />}
          <StoryComposer open={activeFlow === 'story'} onClose={closeAll} onRequestOpen={openStoryModal} />
          {mountLive && <GoLiveModal open={activeFlow === 'live'} onClose={closeAll} />}
          {mountReel && <ReelUploader open={activeFlow === 'reel'} selectedFile={reelFile} onChooseAnother={openReelUploader} onClose={closeAll} />}
        </>}
        {/* Global background-upload indicator — always mounted so an in-progress
            Story/Reel upload stays visible and controllable while the user
            navigates anywhere in VANTA. */}
        <UploadManagerProvider>
          <UploadIndicator />
        </UploadManagerProvider>
        {/* Main Content Area */}
        {/* min-w-0 is essential: as a flex-1 item, <main> otherwise defaults to
            min-width:auto (= its content's min-content width). Wide intrinsic
            content (e.g. non-wrapping selector rows) would then push <main>
            past the 480px shell, and every width:100% child (page headers,
            cards, stats) would inherit that inflated width. min-w-0 keeps
            <main> equal to the available shell width so children stay contained
            and their own overflow-x-auto/hidden scroll regions work correctly. */}
        <main className="vanta-edge-content min-w-0 min-h-0 w-full flex-1 overflow-hidden">

          <div
            data-vanta-scroll
            className={cn(
              // Standard scroll pages: the page scrolls inside this single
              // container (the Chat scrolling model) instead of the document.
              // overflow-x-hidden prevents any page from creating its own
              // horizontal scrollbar inside the shell.
              'relative h-full min-h-0 w-full',
              isScrollPage && 'overflow-y-auto overflow-x-hidden overscroll-contain scrollbar-hide [-webkit-overflow-scrolling:touch]',
              !isScrollPage && 'overflow-hidden',
              // Reels renders its own full-bleed surface on every sub-route
              // (the feed owns the viewport; a single-Reel page owns its own
              // page-level inset and does not receive a shared one).
              isReelsPage && 'px-0 py-0',
              isPostReplyPage && 'px-0 py-0',
              // Home / Discover / Stories are full-bleed immersive surfaces.
              (isHomePage || isDiscoverPage || isStoryPage || isHomesTaskPage) && 'px-0 py-0',
              // Live viewer + studio are full-bleed playback surfaces.
              isLiveViewer && 'px-0 py-0',
              // Standard user pages keep the classic page inset (px-4 py-5).
              // Console surfaces (Admin / Creator Studio) keep their classic
              // low bottom inset so their desktop layouts stay unchanged.
              // Settings zeroes the top inset so its sticky full-bleed header
              // sits flush at the shell's top edge; the page keeps px-4 so the
              // Settings content itself retains its intended inset.
              isScrollPage &&
                !isLiveViewer &&
                !isConsolePage &&
                !isReelsPage && !isCommunityInvite && cn(isHomesHeaderRoute || isPostDetailPage ? 'px-0 pb-0' : persistentSettingsNav ? 'px-4' : 'px-4 pb-5', isSettingsRoute || isFlushHeaderRoute || isHomesHeaderRoute || isPostDetailPage ? 'pt-0' : 'pt-5'),
              isScrollPage && isConsolePage && !isAdminConsole && 'px-4 pt-5 pb-24',
              isAdminConsole && 'px-0 py-0',
              isCommunityInvite && 'px-0 py-0',
              isCreatorStudio && 'px-0 py-0',
              persistentSettingsNav && (showBottomNav ? 'pb-4' : 'pb-[max(1rem,var(--vanta-native-safe-bottom,env(safe-area-inset-bottom,0px)))]')
            )}>
            <div
              key={isCreatorStudio ? '/creator' : isAdminConsole ? '/admin' : pathname}
              className={cn(isCreatorStudio && 'h-full min-h-0', isCommunityInvite && 'min-h-full flex flex-col', isSettingsRoute && 'vanta-settings-shell', persistentSettingsNav && 'vanta-settings-content', (isHomesTaskPage || isHomePage || isDiscoverPage || isStoryPage || isReelsFeed || isReelViewerPage || isGoLivePage || isChatPage || isProfilePage || isPostReplyPage) && 'h-full min-h-0')}
            >
              {children}
            </div>
          </div>
        </main>

        {/* Global gift overlay — recipient/sender sees animated gifts on every
            page in real time (live pages mount their own overlay). */}
        <GlobalGiftAnimations />

        {/* ── Global call UI (any page) ─────────────────────────────────────
            Incoming calls have a dedicated full-screen interface that can collapse
            into a compact banner; the established call overlay preserves remote
            audio while minimized.  */}
        <IncomingCallBanner
          status={chatCalls.status}
          callType={chatCalls.callType}
          peerName={chatCalls.peerName}
          peerId={chatCalls.peerId}
          peerAvatar={chatCalls.peerAvatar}
          onAnswer={() => void chatCalls.acceptCall()}
          onDecline={chatCalls.declineCall}
        />

        {chatCalls.status !== 'idle' && chatCalls.status !== 'incoming' && (
          <ChatCallOverlay
            status={chatCalls.status}
            reconnecting={chatCalls.reconnecting}
            callType={chatCalls.callType}
            peerName={chatCalls.peerName}
          peerId={chatCalls.peerId}
            peerAvatar={chatCalls.peerAvatar}
            localStream={chatCalls.localStream}
            remoteStream={chatCalls.remoteStream}
            isMicOn={chatCalls.isMicOn}
            isCamOn={chatCalls.isCamOn}
            isFrontCamera={chatCalls.isFrontCamera}
            durationSeconds={chatCalls.durationSeconds}
            error={chatCalls.error}
            permissionError={chatCalls.permissionError}
            endedReason={chatCalls.endedReason}
            onAccept={() => void chatCalls.acceptCall()}
            onDecline={chatCalls.declineCall}
            onEnd={chatCalls.endCall}
            onCancel={chatCalls.cancelCall}
            onToggleMic={chatCalls.toggleMicrophone}
            onToggleCam={chatCalls.toggleCamera}
            videoUpgradePrompt={chatCalls.videoUpgradePrompt}
            videoUpgradeFeedback={chatCalls.videoUpgradeFeedback}
            onResolveVideoUpgrade={chatCalls.resolveVideoUpgrade}
            onFlipCamera={() => chatCalls.flipCamera()}
          />
        )}

        {/* Mobile Menu Drawer */}
        <MobileMenu
          open={mobileMenuOpen && isDiscoverPage}
          onClose={closeMobileMenu}
          pathname={pathname || ''}
          onLogout={handleLogout}
          user={user}
        />

        {!isConnections && (isHomePage || isDiscoverPage || pathname === '/profile' || (pathname?.startsWith('/profile/') && !isEditProfilePage && !persistentSettingsNav)) && (
          <button id="vanta-create-trigger" type="button" onClick={openCreateHub} aria-label="Create" aria-haspopup="dialog" aria-expanded={createHubOpen} aria-controls={createHubOpen ? "vanta-create-hub" : undefined} tabIndex={createHubOpen ? -1 : 0} style={{ bottom: 'calc(5.25rem + var(--vanta-native-safe-bottom, env(safe-area-inset-bottom)))' }} className="vanta-floating-action fixed right-4 z-40 grid h-[52px] w-[52px] place-items-center">
            <Plus size={25} strokeWidth={2.5} />
          </button>
        )}
        <AnimatePresence initial={false}>
          {showBottomNav && (
          <motion.nav
            initial={persistentBottomNav || reduceMotion ? false : { y: 64, opacity: 0 }}
            animate={{ y: hideBottomNav ? '100%' : 0, opacity: hideBottomNav ? 0 : 1 }}
            exit={persistentBottomNav ? { opacity: 0 } : { y: '100%', opacity: 0 }}
            transition={{ duration: persistentBottomNav || reduceMotion ? 0 : 0.22, ease: 'easeInOut' }}
            style={{ pointerEvents: hideBottomNav ? 'none' : 'auto' }}
            className={cn(
              'z-40 w-full border-t border-transparent bg-[var(--nav-surface)] pb-[var(--vanta-native-safe-bottom,env(safe-area-inset-bottom,0px))] shadow-none',
              // In Settings the navigation owns its real height as a flex sibling
              // of main. The scroll viewport ends above it without a guessed spacer.
              persistentSettingsNav ? 'relative shrink-0 vanta-settings-nav' : isCreatorStudio ? 'relative shrink-0 vanta-creator-bottom-nav' : isConnections ? 'relative shrink-0' : 'fixed inset-x-0 bottom-[var(--vanta-kb,0px)] will-change-transform'
            )}
            aria-label="Mobile navigation"
            aria-hidden={hideBottomNav || undefined}
          >
            <div className="mx-auto grid min-h-16 w-full max-w-5xl grid-cols-5 items-center px-2 pt-1">
              {PRIMARY_NAVIGATION.map((item) => {
                const active = selectedPrimaryNav === item.key;
                return (
                  <Link key={item.href} href={item.href} {...(item.href === '/profile' && deviceAccountsEligible(user) ? accountHold : {})} tabIndex={hideBottomNav ? -1 : undefined} className={cn('group flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-lg text-[11px] leading-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)] motion-safe:transition-colors motion-safe:duration-150', active ? 'font-semibold text-[var(--active)]' : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]')} aria-current={active ? 'page' : undefined}>
                    <span className="relative inline-flex motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-active:scale-95">
                      <PrimaryNavIcon name={item.key} active={active} />
                      {item.href === '/chat' && chatUnread > 0 && (
                        <span className="absolute -right-3 -top-2 grid h-4 min-w-4 place-items-center rounded-full bg-theme-accent-base px-1 text-[9px] font-bold leading-none text-black ring-2 ring-[var(--nav-surface)]" aria-label={`${chatUnread} unread messages`}>
                          {chatUnread > 99 ? '99+' : chatUnread}
                        </span>
                      )}
                    </span>
                    <span className="max-w-full truncate">{tr(item.label)}</span>
                  </Link>
                );
              })}
            </div>
          </motion.nav>
          )}
        </AnimatePresence>

      </div>
    </div>
  );
}
