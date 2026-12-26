'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Megaphone,
  Plus,
  Search,
  Users,
  UserPlus,
  X,
} from 'lucide-react';
import Avatar from '@/components/ui/Avatar';

interface MessageFabProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searching: boolean;
  search: string;
  results: any[];
  onSearch: (value: string) => void;
  onSelectUser: (person: any) => void | Promise<void>;
  onNewGroup: () => void;
  onNewChannel: () => void;
}

const actionBase =
  'flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent-classic/70';

export default function MessageFab({
  open,
  onOpenChange: setOpen,
  searching,
  search,
  results,
  onSearch,
  onSelectUser,
  onNewGroup,
  onNewChannel,
}: MessageFabProps) {
  const [contactMode, setContactMode] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const close = () => { setOpen(false); setContactMode(false); };

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('vanta:floating-create-open', { detail: { open } }));
    return () => {
      if (open) window.dispatchEvent(new CustomEvent('vanta:floating-create-open', { detail: { open: false } }));
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (contactMode) setContactMode(false); else setOpen(false);
        return;
      }

      if (event.key !== 'Tab' || !dialogRef.current) return;

      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);

      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, setOpen, contactMode]);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (wasOpenRef.current && !open) triggerRef.current?.focus({ preventScroll: true });
    wasOpenRef.current = open;
  }, [open]);

  const choose = (action: () => void | Promise<void>) => {
    close();
    void action();
  };

  const people = Array.isArray(results) ? results : [];
  const query = search.trim();

  return (
    <>
      {open && (
        <>
          <section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="message-fab-title"
            className="vanta-new-message vanta-chat-create-surface fixed inset-x-0 top-[var(--chat-viewport-offset,0px)] z-[81] flex h-[var(--chat-viewport-height,100dvh)] min-h-0 w-full max-w-none flex-col overflow-hidden bg-[#1F2630] text-white"
          >
            <header className="vanta-community-compact-header flex shrink-0 items-center gap-2 px-4">
              <button type="button" onClick={() => { if (contactMode) { searchRef.current?.blur(); setContactMode(false); } else close(); }} aria-label="Go back" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/80 transition hover:bg-white/[0.06]">
                <ArrowLeft size={21} />
              </button>
              <h2 id="message-fab-title" className="text-base font-semibold tracking-tight text-white">{contactMode ? "New Contact" : "New Message"}</h2>
            </header>
            <div className="shrink-0 px-4 pb-3 pt-3">
              <label htmlFor="message-fab-search" className="sr-only">Search username</label>
              <div className="relative">
                <Search size={17} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/40" />
                <input ref={searchRef} id="message-fab-search" type="search" autoComplete="off" enterKeyHint="search" value={search}
                  onChange={(event) => onSearch(event.target.value)} placeholder="Search username"
                  className="h-12 w-full rounded-2xl border border-transparent bg-[#171f29] pl-11 pr-10 text-sm text-white outline-none placeholder:text-white/65 focus:border-theme-accent-classic/45" />
                {query.length > 0 && <button type="button" onClick={() => onSearch('')} aria-label="Clear search" className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-white/40 hover:bg-white/[0.06] hover:text-white"><X size={15} /></button>}
              </div>
            </div>

            <div className="mx-auto min-h-0 w-full max-w-3xl flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(28px,env(safe-area-inset-bottom))] pt-1 [-webkit-overflow-scrolling:touch]">
              <div className="mb-2 hidden items-center justify-between px-1">
                <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-white/35">
                  {query.length >= 2 ? 'Search results' : 'Create something'}
                </p>
                {query.length >= 2 && (
                  <span className="text-[11px] tabular-nums text-white/30">
                    {people.length} {people.length === 1 ? 'person' : 'people'}
                  </span>
                )}
              </div>

              {query.length >= 2 ? (
                searching ? <p role="status" className="px-3 py-4 text-sm text-white/65">Searching…</p> : people.length > 0 ? (
                  <div className="space-y-1">
                    {people.map((person) => (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => choose(() => onSelectUser(person))}
                        className={actionBase + ' min-h-[72px] rounded-[20px] bg-[#171f29] px-4 hover:bg-[#202b37]'}
                      >
                        <Avatar
                          userId={person.id}
                          name={person.fullName || person.username}
                          src={person.avatar || person.profilePicture}
                          alt={person.username || person.fullName || 'VANTA member'}
                          size="sm"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-white">
                            {person.fullName || person.username || 'VANTA member'}
                          </span>
                          {person.username && (
                            <span className="mt-0.5 block truncate text-xs text-white/40">
                              @{person.username}
                            </span>
                          )}
                        </span>
                        <ChevronRight size={19} className="shrink-0 text-white/55" />
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-white/[0.10] px-4 py-7 text-center">
                    <Search size={19} className="mx-auto mb-2 text-white/25" />
                    <p className="text-sm font-medium text-white/75">No people found</p>
                    <p className="mt-1 text-xs text-white/35">
                      Try another name or username.
                    </p>
                  </div>
                )
              ) : (
                <p className="rounded-xl bg-white/[0.025] px-3 py-3 text-xs leading-5 text-white/65">
                  Type at least 2 characters to find someone on VANTA.
                </p>
              )}

              <div className="mt-3">
                <p className="px-1 text-xs font-semibold text-white/65">
                  Create a group or channel
                </p>
              </div>

              <div className="space-y-1 pb-2">
                <button
                  type="button"
                  onClick={() => { searchRef.current?.blur(); onNewGroup(); }}
                  className={actionBase + ' hover:bg-white/[0.055]'}
                >
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-theme-accent-classic/20 bg-theme-accent-classic/10 text-theme-accent-light">
                    <Users size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-white">New Group</span>
                    
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-white/30" />
                </button>
                <button
                  type="button"
                  onClick={() => { searchRef.current?.blur(); onNewChannel(); }}
                  className={actionBase + ' hover:bg-white/[0.055]'}
                >
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-theme-accent-classic/20 bg-theme-accent-classic/10 text-theme-accent-light">
                    <Megaphone size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-white">New Channel</span>
                    
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-white/30" />
                </button>
                <button
                  type="button"
                  onClick={() => { setContactMode(true); searchRef.current?.focus(); }}
                  className={actionBase + ' hover:bg-white/[0.055]'}
                >
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-theme-accent-classic/20 bg-theme-accent-classic/10 text-theme-accent-light">
                    <UserPlus size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-white">New Contact</span>
                    <span className="mt-0.5 block text-xs text-white/40">Find a member and start a chat</span>
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-white/30" />
                </button>
              </div>
            </div>
          </section>
        </>
      )}

      {!open && <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={open ? 'Close new conversation menu' : 'Start a conversation'}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="vanta-floating-action fixed bottom-[max(5rem,calc(env(safe-area-inset-bottom)+4.25rem+var(--vanta-kb,0px)))] right-4 z-[79] grid h-[52px] w-[52px] place-items-center md:bottom-6 md:right-6"
      >
        <Plus
          size={25}
          strokeWidth={2.2}
          className={'transition-transform duration-200 ' + (open ? 'rotate-45' : 'rotate-0')}
        />
      </button>}
    </>
  );
}
