'use client';


import { blockSuspendedAction } from '@/lib/suspensionActions';
import MonetizationGate from '@/components/wallet/MonetizationGate';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { AlertCircle, Check, Gift, Loader2, RefreshCw, Search, Send, X } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import GiftArtwork from '@/components/gifts/GiftArtwork';
import VantaCoinIcon from '@/components/ui/VantaCoinIcon';
import { apiPost } from '@/lib/apiClient';

import { useToast } from '@/components/ui/Toast';
import { filterGiftCatalog, visibleGiftCategories, giftVisualQuality, type GiftCatalogItem, type GiftCategoryId } from '@/lib/giftCatalog';
export type { GiftCatalogItem } from '@/lib/giftCatalog';

interface Recipient { id: string; username: string; fullName?: string; avatar?: string }
const number = (value: number) => new Intl.NumberFormat().format(value);

function Visual({ gift, preview = false, size = 68 }: { gift: GiftCatalogItem; preview?: boolean; size?: number }) {
  const asset = preview ? gift.previewAssetUrl || gift.animationUrl || gift.image || gift.thumbnailUrl : gift.thumbnailUrl || gift.image;
  // One renderer for every gift surface: old remote thumbnails must not
  // bypass the approved catalog artwork or reduced-motion preference.
  return <GiftArtwork slug={gift.slug} name={gift.name} artworkType={gift.artworkType} assetUrl={asset} size={size} responsive={!preview} animate={preview} quality={giftVisualQuality(gift)} />;
}

function GiftPickerContent({ gifts, balance, recipient, token, streamId, videoId, initialGift, live = false, loading = false, loadError, onRetry, onClose, onSent }: { gifts: GiftCatalogItem[]; balance: number; recipient: Recipient; token: string; streamId?: string; videoId?: string; initialGift?: GiftCatalogItem | null; live?: boolean; loading?: boolean; loadError?: string; onRetry?: () => void; onClose: () => void; onSent: (_balance: number, _amount: number, _gift: GiftCatalogItem, _quantity?: number) => void }) {
  const router = useRouter(), toast = useToast();
  const [query, setQuery] = useState(''), [category, setCategory] = useState<GiftCategoryId>('all');
  const [selected, setSelected] = useState<GiftCatalogItem | null>(initialGift || null);
  const [message, setMessage] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [sending, setSending] = useState(false), [sent, setSent] = useState(false);
  const sendingRef = useRef(false);
  const [limit, setLimit] = useState(24);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);
  const visible = useMemo(() => filterGiftCatalog(gifts, category, query), [gifts, category, query]);
  const displayed = live ? visible.slice(0, limit) : visible;
  const categories = useMemo(() => visibleGiftCategories(gifts), [gifts]);
  const totalCost = selected ? selected.price * quantity : 0;
  const insufficient = !!selected && totalCost > balance;
  const validRecipient = Boolean(recipient?.id && recipient?.username);
  useEffect(() => {
    const body = document.body, overflow = body.style.overflow, padding = body.style.paddingRight, overscroll = body.style.overscrollBehavior;
    const scrollbar = innerWidth - document.documentElement.clientWidth; body.style.overflow = 'hidden'; body.style.overscrollBehavior = 'none'; if (scrollbar) body.style.paddingRight = `${scrollbar}px`;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !sending) onClose(); }; addEventListener('keydown', key);
    return () => { body.style.overflow = overflow; body.style.paddingRight = padding; body.style.overscrollBehavior = overscroll; removeEventListener('keydown', key); };
  }, [onClose, sending]);
  const send = async () => {
    if (blockSuspendedAction()) return;
    if (!selected || insufficient || sendingRef.current || sending || loading || loadError || !validRecipient) return;
    sendingRef.current = true; setSending(true);
    const requestId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
    try { const response = await apiPost<any>('/api/monetization/gifts/send', { receiverId: recipient.id, giftId: selected.id, expectedPrice: selected.price, streamId, videoId, quantity, message: message.trim() || undefined, requestId }, token); const result = response.transaction || response; onSent(response.remainingBalance ?? result.remainingBalance ?? balance, response.amount ?? result.amount ?? totalCost, selected, quantity); setSent(true); if (!live) closeTimer.current = setTimeout(onClose, 2100); }
    catch (error: any) { toast.error('Gift not sent', error?.message || 'The transaction could not be completed.'); sendingRef.current = false; setSending(false); }
  };
  return <>
    <motion.button aria-label="Close gift picker" disabled={sending} onClick={onClose} className={`fixed inset-0 z-[70] bg-[var(--overlay)] ${live ? "" : "backdrop-blur-sm"}`} initial={{opacity:0}} animate={{opacity:1}} />
    <motion.section
      role="dialog"
      aria-modal="true"
      aria-labelledby="gift-title"
      initial={{ opacity: 0, y: '24%' }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: '24%' }}
      className={live ? "fixed inset-x-0 bottom-[var(--vanta-kb,0px)] z-[80] mx-auto flex h-[min(66dvh,calc(var(--vanta-vh,100dvh)-12px))] w-full max-w-lg flex-col overflow-y-auto overscroll-contain rounded-t-[26px] border-x border-t border-[var(--border-strong)] bg-[var(--background)] shadow-xl" : "fixed inset-x-0 bottom-[var(--vanta-kb,0px)] z-[80] mx-auto flex h-[min(690px,var(--vanta-vh,100dvh))] max-h-[calc(var(--vanta-vh,100dvh)_-_20px)] w-full max-w-[520px] flex-col overflow-hidden rounded-t-[28px] border-x border-t border-[var(--border-strong)] bg-[var(--background)] shadow-[0_-24px_90px_rgba(0,0,0,.6)] sm:max-w-[540px] md:inset-y-0 md:left-1/2 md:my-auto md:h-[min(740px,calc(var(--vanta-vh,100dvh)_-_100px))] md:max-h-none md:max-w-[580px] md:-translate-x-1/2 md:rounded-[28px]"}
    >
      <header className={`relative flex shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--background-secondary)] px-3.5 py-3 sm:px-4 ${live ? "" : "backdrop-blur-xl"}`}>
        <Avatar userId={recipient.id} name={recipient.fullName || recipient.username} src={recipient.avatar} alt={recipient.username} size="sm" />
        <div className="min-w-0 flex-1">
          <h2 id="gift-title" className="truncate text-[15px] font-bold leading-tight tracking-tight text-[var(--text-primary)]">{live ? "Send a live gift" : "Send a Gift"}</h2>
          <p className="mt-0.5 truncate text-[11px] leading-tight text-[var(--text-secondary)]">
            to {recipient.fullName || recipient.username} <span className="text-[var(--text-muted)]">· @{recipient.username}</span>
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-theme-accent-soft/25 bg-theme-accent-warm/[0.09] px-3 py-1.5 text-sm font-bold tabular-nums text-[var(--text-primary)]">
          <VantaCoinIcon size={14} className="text-[var(--vanta-gold)]" />{number(balance)}
        </span>
        <button aria-label="Close gift picker" disabled={sending} onClick={onClose} className="-mr-1 grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"><X size={19} /></button>
      </header>
      <AnimatePresence mode="wait">{sent && selected ? <motion.div key="success" initial={{ opacity: 0, scale: .9 }} animate={{ opacity: 1, scale: 1 }} className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden p-8 text-center">
        <motion.div initial={{ y: 30, scale: .5 }} animate={{ y: [0, -6, 0], scale: 1 }} className="relative flex h-44 w-44 items-center justify-center"><Visual gift={selected} preview size={168} /></motion.div>
        <span className="relative grid h-10 w-10 place-items-center rounded-full bg-white text-black"><Check size={22} /></span>
        <h3 className="relative mt-3 text-xl font-bold text-[var(--text-primary)]">Gift sent</h3>
        <p className="relative mt-1 text-sm text-[var(--text-secondary)]">You sent a {selected.name} to {recipient.fullName || recipient.username}</p>
      </motion.div> : loading ?
      <div className="flex min-h-64 flex-1 flex-col items-center justify-center gap-3 text-sm text-[var(--text-secondary)]"><Loader2 className="animate-spin text-[#d8d8d8]" /><span>Loading gifts and balance...</span></div> : loadError ?
      <div className="flex min-h-64 flex-1 flex-col items-center justify-center p-6 text-center"><AlertCircle className="text-rose-300" /><h3 className="mt-3 font-semibold">Unable to load gifts. Please try again.</h3><p className="mt-1 max-w-sm text-xs text-[var(--text-secondary)]">{loadError}</p>{onRetry && <button onClick={onRetry} className="mt-5 flex h-10 items-center gap-2 rounded-lg bg-white/10 px-4 text-sm hover:bg-white/15"><RefreshCw size={15} />Retry</button>}</div> : !gifts.length ?
      <div className="flex min-h-64 flex-1 flex-col items-center justify-center p-6 text-center"><Gift className="text-[var(--text-muted)]" /><h3 className="mt-3 font-semibold">No gifts available right now</h3><p className="mt-1 text-xs text-[var(--text-secondary)]">The gift catalog is currently empty.</p>{onRetry && <button onClick={onRetry} className="mt-5 flex h-10 items-center gap-2 rounded-lg bg-white/10 px-4 text-sm hover:bg-white/15"><RefreshCw size={15} />Retry</button>}</div> :
      <motion.div key="catalog" className={`flex flex-1 flex-col ${live ? "min-h-[320px]" : "min-h-0"}`}>
        <div className="shrink-0 space-y-3 border-b border-[var(--border)] bg-[var(--background-secondary)] px-3.5 py-3.5 sm:px-4">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input value={query} onChange={event => { setQuery(event.target.value); setLimit(24); }} disabled={sending} aria-label="Search gifts" placeholder="Search gifts..." className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3 text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] transition focus:border-theme-accent-warm/50 focus:bg-[var(--surface-hover)]" />
          </div>
          <div className="-mx-0.5 flex items-center gap-1.5 overflow-x-auto px-0.5 scrollbar-hide">
            {categories.map(tab => <button key={tab.id} aria-pressed={category === tab.id} disabled={sending} onClick={() => { setCategory(tab.id); setLimit(24); }} className={`shrink-0 rounded-full border px-3.5 py-2 text-[11px] font-semibold transition-all ${category === tab.id ? 'border-theme-accent-light/70 bg-gradient-to-b from-theme-accent-light to-theme-accent-dark text-[#17130a] shadow-[0_3px_14px_rgb(var(--theme-accent-base-rgb)/.16)]' : 'border-white/[0.06] bg-[var(--surface)] text-[var(--text-secondary)] hover:border-white/15 hover:bg-white/[0.07] hover:text-[var(--text-primary)]'}`}>{tab.label}</button>)}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-3 sm:px-4">
          <div className="grid grid-cols-3 gap-2 min-[380px]:grid-cols-4 sm:grid-cols-5 sm:gap-2.5">
            {displayed.map(gift => {
              const active = selected?.id === gift.id;
              return <button key={gift.id} aria-pressed={active} disabled={sending} onClick={() => setSelected(gift)} className={`group relative flex min-w-0 flex-col items-center overflow-hidden rounded-xl border px-1 pb-2.5 pt-2 text-center transition-colors select-none ${active ? 'border-[var(--active-border)] bg-[var(--active-soft)]' : 'border-[var(--border-strong)] bg-[var(--surface)] hover:border-[var(--vanta-gold)]'}`}>
                <span className={`relative mb-1 flex w-full items-center justify-center ${live ? "h-14" : "h-[74px] sm:h-[82px]"}`}>
                  <span className={`relative flex w-full items-center justify-center ${live ? "h-14" : "h-[62px] sm:h-[70px]"}`}>
                    <Visual gift={gift} size={live ? 64 : 80} />
                  </span>
                </span>
                <b className="flex min-h-[2.2em] w-full items-center justify-center break-words text-[11px] font-medium leading-tight text-[var(--text-primary)]">{gift.name}</b>
                <span className={`mt-1 flex max-w-full items-center justify-center gap-1 text-[11px] font-medium tabular-nums ${active ? 'text-theme-accent-light' : 'text-[var(--text-secondary)]'}`}>
                  <VantaCoinIcon size={12} decorative />{number(gift.price)}
                </span>
              </button>;
            })}
            {live && displayed.length < visible.length && <button type="button" onClick={() => setLimit(n => n + 24)} className="col-span-full min-h-11 rounded-xl border border-[var(--border)] text-xs font-semibold text-[var(--vanta-gold)]">Show more gifts</button>}
            {!visible.length && <p className="col-span-full py-12 text-center text-sm text-[var(--text-muted)]">No gifts match your search.</p>}
          </div>
        </div>
        <footer className={`shrink-0 border-t border-[var(--border)] bg-[var(--background-secondary)] px-3.5 pt-3 sm:px-4 ${live ? "pb-[calc(8px+var(--vanta-visible-safe-bottom,env(safe-area-inset-bottom)))]" : "pb-[calc(.75rem_+_env(safe-area-inset-bottom))]"}`}>
          <label className="mb-2 block">
            <span className="sr-only">Optional gift message</span>
            <input value={message} disabled={sending} maxLength={160} onChange={event => setMessage(event.target.value)} placeholder="Add a message (optional)" className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--gold-border-strong)]" />
          </label>
          <div className="mb-3 flex items-center gap-1.5" aria-label="Gift quantity">
            {[1, 5, 10].map(amount => <button key={amount} type="button" disabled={sending} onClick={() => setQuantity(amount)} aria-pressed={quantity === amount} className={`min-w-10 rounded-full px-3 py-1.5 text-[11px] font-bold transition ${quantity === amount ? 'bg-theme-accent-warm text-[#17130a]' : 'bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}>×{amount}</button>)}
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="min-w-0">
              {selected ? <>
                <p className={`truncate text-[13px] font-semibold ${insufficient ? 'text-rose-300' : 'text-[var(--text-primary)]'}`}>{selected.name}</p>
                <p className={`flex items-center gap-1 truncate text-[12px] font-bold tabular-nums ${insufficient ? 'text-rose-300/90' : 'text-theme-accent-light'}`}><VantaCoinIcon size={12} />{number(totalCost)}</p>
              </> : <>
                <p className="truncate text-[13px] text-[var(--text-secondary)]">Select a gift</p>
              </>}
            </div>
            <button disabled={!selected || insufficient || sending || loading || !!loadError || !validRecipient} onClick={() => void send()} className="h-11 min-w-[116px] max-w-[45vw] rounded-xl border border-theme-accent-light/50 bg-theme-accent-warm px-4 text-xs font-extrabold text-theme-accent-tint-deep transition hover:brightness-105 active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-45 sm:min-w-[132px] sm:px-5">
              <span className="flex min-w-0 items-center justify-center gap-1.5">{sending ? <><Loader2 size={16} className="shrink-0 animate-spin" /><span>Sending</span></> : <><Send size={15} className="shrink-0" /><span className="truncate">{selected ? `Send${quantity > 1 ? ` ×${quantity}` : ''}` : 'Send Gift'}</span></>}</span>
            </button>
          </div>
          {insufficient && <button onClick={() => router.push('/balance')} className="btn-gold-ghost mt-2.5 h-10 w-full text-xs">Add VANTA Coins</button>}
          {!validRecipient ? <p className="mt-2 text-center text-[11px] text-rose-300/90">Select a creator or stream before sending a gift.</p> : insufficient && <p className="mt-2 text-center text-[11px] text-rose-300/90">Not enough coins for this gift.</p>}
        </footer>
      </motion.div>}</AnimatePresence>
    </motion.section>
  </>;
}

export default function GiftPicker(props: Parameters<typeof GiftPickerContent>[0]) {
  return <MonetizationGate open token={props.token} onClose={props.onClose}><GiftPickerContent {...props} /></MonetizationGate>;
}
