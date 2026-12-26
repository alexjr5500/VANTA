'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FolderOpen, Accessibility, ArrowLeft, Bell, ChevronRight, CircleEllipsis, Database, Globe, LockKeyhole, MessageCircle, Mic, Newspaper, Search, ShieldCheck, SlidersHorizontal, User, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { deviceAccountsEligible, openDeviceAccounts } from '@/lib/deviceAccountApi';
import { useLocalizedUiText } from '@/lib/i18n/useLocalizedUiText';
import { useScrollRestore } from '@/components/settings/SettingsUI';

const categories = [
  { title: 'Account', href: '/settings/account', icon: User },
  { title: 'Security and access', href: '/settings/security', icon: LockKeyhole },
  { title: 'Privacy and safety', href: '/settings/privacy', icon: ShieldCheck },
  { title: 'Notifications', href: '/settings/notifications', icon: Bell },
  { title: 'Timeline', href: '/settings/content', icon: Newspaper },
  { title: 'Chat', href: '/settings/chat', icon: MessageCircle },
  { title: 'Explore', href: '/settings/explore', icon: Search },
  { title: 'Spaces', href: '/settings/spaces', icon: Mic },
  { title: 'Accessibility', href: '/settings/accessibility', icon: Accessibility },
  { title: 'Appearance', href: '/settings/appearance', icon: SlidersHorizontal },
  { title: 'Languages', href: '/settings/language', icon: Globe },
  { title: 'Media library and downloads', href: '/settings/media', icon: FolderOpen },
  { title: 'Storage and Data', href: '/settings/storage', icon: Database },
  { title: 'Additional resources', href: '/settings/about', icon: CircleEllipsis },
];

const searchable = [
  { title: 'Edit profile', href: '/profile/editprofile', icon: User },
  { title: 'Username and account information', href: '/settings/account/information', icon: User },
  { title: 'Email address', href: '/settings/account/information', icon: User },
  { title: 'Payments and wallet security', href: '/settings/payments', icon: LockKeyhole },
  { title: 'Verified Badge', href: '/verification/badge', icon: ShieldCheck },
  { title: 'Change password, email and two-factor authentication', href: '/settings/security', icon: LockKeyhole },
  { title: 'Delegated access and invitations', href: '/settings/security/delegation', icon: LockKeyhole },
  { title: 'Connected sign-in accounts', href: '/settings/security/connected', icon: LockKeyhole },
  { title: 'Two-factor recovery codes', href: '/settings/security/recovery', icon: LockKeyhole },
  { title: 'Trusted devices', href: '/settings/security/trusted', icon: LockKeyhole },
  { title: 'Active sessions and login activity', href: '/settings/security', icon: LockKeyhole },
  { title: 'Blocked and muted accounts', href: '/settings/privacy', icon: ShieldCheck },
  { title: 'Account privacy, messaging, follows and read receipts', href: '/settings/privacy', icon: ShieldCheck },
  { title: 'Audience, invitations and discoverability', href: '/settings/privacy/audience', icon: ShieldCheck },
  { title: 'Data sharing and consent', href: '/privacy-center?tab=consent', icon: ShieldCheck },
  { title: 'Notification filters and accounts you follow', href: '/settings/notifications', icon: Bell },
  { title: 'Push and email notifications', href: '/settings/notifications', icon: Bell },
  { title: 'Chat notifications, message previews and typing indicators', href: '/settings/chat', icon: MessageCircle },
  { title: 'Voice note playback speed', href: '/settings/chat', icon: Mic },
  { title: 'Message requests and contact approval', href: '/chat/requests', icon: MessageCircle },
  { title: 'Chat passcode and screen lock', href: '/settings/chat/passcode', icon: LockKeyhole },
  { title: 'Call history', href: '/settings/chat/history', icon: MessageCircle },
  { title: 'Chat storage and data', href: '/settings/chat/storage', icon: Database },
  { title: 'Chat and call troubleshooting', href: '/settings/chat/troubleshooting', icon: MessageCircle },
  { title: 'Autoplay, media quality and data usage', href: '/settings/content', icon: Newspaper },
  { title: 'Sensitive content feed filter', href: '/settings/content', icon: ShieldCheck },
  { title: 'External link opening preferences', href: '/settings/content/external-links', icon: Newspaper },
  { title: 'Chat home screen widget', href: '/settings/chat/widget', icon: MessageCircle },
  { title: 'Default timeline feed', href: '/settings/content', icon: Newspaper },
  { title: 'Default Explore category', href: '/settings/explore', icon: Search },
  { title: 'Default live tab and live audience', href: '/settings/spaces', icon: Mic },
  { title: 'Data usage', href: '/settings/content', icon: Database },
  { title: 'Clear cache', href: '/settings/device', icon: Database },
  { title: 'High contrast, font size and reduced motion', href: '/settings/accessibility', icon: Accessibility },
  { title: 'Accent color and reading layout', href: '/settings/appearance', icon: SlidersHorizontal },
  { title: 'Web app version and diagnostics', href: '/settings/about', icon: CircleEllipsis },
  { title: 'Help Center', href: '/settings/help', icon: CircleEllipsis },
  { title: 'Terms of Service', href: '/terms', icon: CircleEllipsis },
  { title: 'Privacy Policy', href: '/privacy', icon: ShieldCheck },
  { title: 'Community Guidelines', href: '/community-guidelines', icon: CircleEllipsis },
  { title: "What's New", href: '/settings/whats-new', icon: CircleEllipsis },
  { title: 'Download an archive of your data', href: '/settings/account/archive', icon: User },
  { title: 'Deactivate your account', href: '/settings/account/deactivate', icon: User },
  { title: 'Delete account and log out', href: '/settings/account', icon: User },
];

export default function SettingsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const tr = useLocalizedUiText();
  const saveScroll = useScrollRestore();
  const [query, setQuery] = useState('');
  const username = user?.username || '';
  const index = useMemo(() => [...categories, ...searchable].map(item => {
    const label = tr(item.title);
    return { ...item, label, searchText: (item.title + ' ' + label).toLocaleLowerCase() };
  }), [tr]);
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const searching = terms.length > 0;
  const rows = searching ? index.filter(item => terms.every(term => item.searchText.includes(term))) : index.slice(0, categories.length);

  return (
    <div className="bg-[var(--background)]">
      <header className="sticky top-0 z-30 -mx-4 flex h-14 items-center gap-2 bg-[var(--header-surface)] px-2">
        <button type="button" aria-label={tr('Go back')} onClick={() => router.push('/profile')}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--text-primary)] hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] focus-visible:ring-2 focus-visible:ring-[var(--active)]">
          <ArrowLeft size={21} aria-hidden="true" />
        </button>
        <div role="search" className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-[var(--surface-active)] px-3 focus-within:ring-1 focus-within:ring-[var(--settings-accent)]">
          <Search size={18} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            aria-label={tr('Search settings')} placeholder={tr('Search settings')}
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--text-secondary)] outline-none [&::-webkit-search-cancel-button]:hidden" />
          {query && <button type="button" aria-label={tr('Clear search')} onClick={() => setQuery('')}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]"><X size={17} /></button>}
        </div>
      </header>
      <h1 className="sr-only">{tr('Settings')}</h1>
      <nav aria-label={tr('Settings')} className="-mx-4">
        {deviceAccountsEligible(user) && (!searching || terms.every(term => 'add manage switch accounts'.includes(term))) && <button type="button" onClick={openDeviceAccounts} className="flex min-h-[56px] w-full items-center gap-4 px-4 py-3 text-left text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]"><User size={22} strokeWidth={1.8} className="shrink-0 text-[var(--text-primary)]" aria-hidden="true" /><span className="flex-1">{tr('Add and manage accounts')}</span><ChevronRight size={17} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" /></button>}
        {rows.map(({ title, href, label, icon: Icon }) => (
          <Link key={title} href={href} prefetch={false} onClick={saveScroll}
            className="flex min-h-[56px] items-center gap-4 px-4 py-3 text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]">
            <Icon size={22} strokeWidth={1.8} className="shrink-0 text-[var(--text-primary)]" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-sm font-medium">{label}</span>
            {!searching && title === 'Account' && username && <span className="max-w-[35%] truncate text-xs text-[var(--text-secondary)]">@{username}</span>}
            <ChevronRight size={17} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
          </Link>
        ))}
      </nav>
      {searching && rows.length === 0 && <p role="status" className="py-10 text-center text-sm text-[var(--foreground)] opacity-70">{tr('No matching settings')}</p>}
      {!searching && <footer className="mt-4 pb-6 text-center text-xs text-[var(--text-secondary)]">
        <Link href="/settings/about" prefetch={false} onClick={saveScroll} className="block py-2">VANTA · {tr('App version')}</Link>
        <Link href="/settings/whats-new" prefetch={false} onClick={saveScroll} className="block py-2 underline">{tr("What's New")}</Link>
      </footer>}
    </div>
  );
}
