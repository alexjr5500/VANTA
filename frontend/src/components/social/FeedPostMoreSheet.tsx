'use client';
import MediaActions, { type MediaTarget } from './MediaActions';
import ActionLinks from '@/components/social/ActionLinks';

import { isVideoItem } from '@/lib/feedIdentity';
import BookmarkIcon from '@/components/ui/BookmarkIcon';

import { motion } from 'framer-motion';
import { Download, Flag, Link2, MessageCircle, Smartphone, Trash2, Users } from 'lucide-react';

type Item = Record<string, any>;

type Props = {
  item: Item;
  dropdown?: boolean;
  mediaTarget?: MediaTarget;
  isOwn: boolean;
  close: () => void;
  openProfile: () => void;
  save: () => void;
  remove: () => void;
  /** Share actions (copy link / device share / VANTA chat) shown in this menu. */
  share?: (destination: 'COPY_LINK' | 'NATIVE' | 'MESSAGE') => void;
  /** Save a VANTA-watermarked copy of the post video. Omit to hide. */
  download?: () => void;
  downloading?: boolean;
  downloadProgress?: number | null;
  follow?: () => void;
  followLabel?: string;
  /** Renders the reel-flavoured labels + a Report action (used on Reel detail). */
  reel?: boolean;
  /** Show the report action (reels only). The caller submits the compliance report. */
  report?: () => void;
};

/**
 * FeedPostMoreSheet — the "more (•••)" menu that opens on every post rendered
 * with FeedPostCard, and on Post/Reel detail pages. Identical on Home and
 * Profile so the post menu interaction UI is consistent everywhere. Debounced
 * actions are supplied by the caller and operate against the real backend
 * (save/bookmark, open profile, report, delete).
 */
export default function FeedPostMoreSheet({ item, mediaTarget, isOwn, close, openProfile, save, remove, share, download, downloadProgress = null, downloading = downloadProgress !== null, follow, followLabel, reel = false, report, dropdown = false }: Props) {
  const links = !reel && !isVideoItem(item) && item.repostKind !== 'reel' && item.type !== 'live' && item.type !== 'community' && item.id
    ? <ActionLinks kind="post" target={String(item.id)}/> : null;
  const saveLabel = item.saved ? 'Remove from saved' : reel ? 'Save reel' : 'Save post';
  const label = downloadProgress === null ? (downloading ? 'Download in progress' : 'Download video')
    : downloadProgress === 0 ? 'Loading video…'
    : downloadProgress >= 1 ? 'Saving video…'
    : `Preparing video · ${Math.floor(downloadProgress * 100)}%`;
  const button = `flex w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-white/[.05] disabled:opacity-50 ${dropdown ? 'min-h-11' : 'min-h-12'}`;
  const role = dropdown ? 'menuitem' : undefined;
  const offset = dropdown ? -5 : 18;
  return <>
    <motion.button initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      onClick={close} aria-label="Close post options"
      className={`fixed inset-0 z-50 ${dropdown ? 'cursor-default bg-transparent' : 'bg-black/70'}`} />
    <motion.section data-vanta-origin-menu role={dropdown ? 'menu' : 'dialog'} aria-modal={dropdown ? undefined : true}
      aria-label={reel ? 'Reel options' : 'Post options'}
      initial={{ opacity: 0, y: offset }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: offset }}
      className={dropdown
        ? 'fixed right-3 top-[calc(env(safe-area-inset-top)+3.25rem)] z-[60] w-64 max-h-[75dvh] overflow-y-auto rounded-xl border border-white/[.1] bg-[#171b21] p-1.5 text-white/85'
        : 'fixed bottom-[var(--vanta-kb,0px)] left-0 right-0 z-50 mx-auto max-h-[calc(var(--vanta-vh,100dvh)-8px)] max-w-md overflow-y-auto overscroll-contain rounded-t-xl border border-white/[.1] bg-[#161616] px-3 pt-3 text-[#d8d8d8] pb-[calc(12px+max(env(safe-area-inset-bottom,0px),var(--vanta-native-safe-bottom,0px),var(--vanta-edge-safe-bottom,0px)))]'}>
      <button type="button" role={role} className={button} onClick={save}><BookmarkIcon size={18} saved={Boolean(item.saved)} />{saveLabel}</button>
      <button type="button" role={role} className={button} onClick={openProfile}><Users size={18}/>{isOwn ? 'Open your profile' : 'View creator profile'}</button>
      {share && <>
        <button type="button" role={role} className={button} onClick={() => share('COPY_LINK')}><Link2 size={18}/>Copy link</button>
        <button type="button" role={role} className={button} onClick={() => share('NATIVE')}><Smartphone size={18}/>Share with…</button>
        <button type="button" role={role} className={button} onClick={() => share('MESSAGE')}><MessageCircle size={18}/>Send in VANTA chat</button>
        {links}
      </>}
      {download && <button type="button" role={role} className={button} disabled={downloading} onClick={download}><Download size={18}/><span role="status">{label}</span></button>}
      {mediaTarget && <MediaActions target={mediaTarget} close={close} button={button}/>}
      {follow && !isOwn && <button type="button" role={role} className={button} onClick={follow}><Users size={18}/>{followLabel}</button>}
      {reel && report && <button type="button" role={role} className={button + ' text-amber-200/90'} onClick={report}><Flag size={18}/>Report reel</button>}
      {isOwn && <button type="button" role={role} className={button + ' text-rose-300'} onClick={remove}><Trash2 size={18}/>Delete</button>}
      {!dropdown && <button type="button" onClick={close} className="mt-2 min-h-12 w-full rounded-lg border border-white/[.08] text-sm text-[#aaa] hover:bg-white/[.05]">Cancel</button>}
    </motion.section>
  </>;
}
