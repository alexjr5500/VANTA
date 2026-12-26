'use client';

import { useRef, useState } from 'react';
import { ArrowLeft, Bell, BellOff, Ban, ChevronRight, FileText, Flag, Globe2, Image as ImageIcon, Loader2, Lock, MessageCircle, Music2, Phone, Search, User, Video } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import ChatMediaTile from './ChatMediaTile';
import VerificationBadge from '@/components/ui/VerificationBadge';
import type { VerificationType } from '@/types/verification';
import type { SharedAttachment, SharedLink } from '@/lib/directChatArchive';

type Props = {
  name: string; userId?: string; avatar?: string; username?: string; verified?: boolean; verificationType?: VerificationType | null;
  presence: string; online: boolean; muted: boolean; canBlock: boolean; canCall: boolean;
  media: SharedAttachment[]; files: SharedAttachment[]; links: SharedLink[];
  hasMore: boolean; loading: boolean; failed: boolean; loadingOlder: boolean;
  onBack: () => void; onSearch: () => void; onProfile: () => void; onMute: () => Promise<void>;
  onBlock: () => void; onReport: () => void; onCall: (kind: 'voice' | 'video') => void;
  onMedia: (attachment: SharedAttachment) => void; onLoadMore: () => void; onRetry: () => void;
};
type Tab = 'media' | 'files' | 'links';
const tabs = [{id:'media', label:'Media', Icon:ImageIcon}, {id:'files',label:'Files',Icon:FileText}, {id:'links',label:'Links',Icon:Globe2}] as const;
function formatSize(bytes?: number) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : bytes >= 1024 ? Math.round(bytes / 1024) + ' KB' : bytes + ' B';
}

export default function DirectConversationInfo(p: Props) {
  const [tab, setTab] = useState<Tab>('media');
  const [visibleCount, setVisibleCount] = useState(24);
  const [muteBusy, setMuteBusy] = useState(false);
  const muteLock = useRef(false);
  const mute = async () => {
    if (muteLock.current) return;
    muteLock.current = true;
    setMuteBusy(true);
    try { await p.onMute(); } finally { muteLock.current = false; setMuteBusy(false); }
  };
  const count = tab === 'media' ? p.media.length : tab === 'files' ? p.files.length : p.links.length;
  return <div className="vanta-direct-info flex h-full min-h-0 flex-col" aria-label="Conversation information">
    <header className="vanta-direct-info-header flex min-h-14 shrink-0 items-center gap-3 border-b px-3">
      <button type="button" onClick={p.onBack} aria-label="Back to chat" className="vanta-direct-info-icon grid h-11 w-11 shrink-0 place-items-center rounded-full"><ArrowLeft size={21}/></button>
      <h2 className="flex-1 text-base font-semibold">Conversation info</h2>
      {p.username && <button type="button" onClick={p.onProfile} aria-label="View full profile" className="vanta-direct-info-icon grid h-11 w-11 shrink-0 place-items-center rounded-full"><User size={20}/></button>}
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto w-full max-w-xl space-y-3 px-4 pb-6 pt-4">
        <div className="flex flex-col items-center gap-2 text-center">
          <Avatar userId={p.userId} src={p.avatar} alt={p.name} size="xl" wrapperClassName="!h-20 !w-20" className="!h-20 !w-20"/>
          <h3 className="flex max-w-full items-center gap-1.5 break-words text-xl font-bold">{p.name}{p.verified && p.verificationType && <VerificationBadge verified type={p.verificationType} size="sm"/>}</h3>
          {p.username && <p className="vanta-direct-info-muted break-all text-sm">@{p.username}</p>}
          <p className="vanta-direct-info-muted flex items-center gap-1.5 text-xs">{p.online && <span className="h-2 w-2 rounded-full bg-emerald-500"/>}{p.presence}</p>
        </div>
        <div className="grid grid-cols-4 gap-2" aria-label="Conversation shortcuts">
          <button type="button" onClick={p.onBack} className="vanta-direct-info-shortcut"><MessageCircle size={21}/><span>Message</span></button>
          <button type="button" disabled={!p.canCall} onClick={() => p.onCall('voice')} className="vanta-direct-info-shortcut"><Phone size={21}/><span>Call</span></button>
          <button type="button" disabled={!p.canCall} onClick={() => p.onCall('video')} className="vanta-direct-info-shortcut"><Video size={21}/><span>Video</span></button>
          <button type="button" onClick={p.onSearch} className="vanta-direct-info-shortcut"><Search size={21}/><span>Search</span></button>
        </div>
        <section className="vanta-direct-info-card overflow-hidden" aria-label="Shared content">
          <div className="px-4 pt-4"><h3 className="text-sm font-semibold">Shared content</h3><p className="vanta-direct-info-muted mt-1 text-xs">From loaded conversation history.</p></div>
          <div role="group" aria-label="Shared content type" className="mt-3 grid grid-cols-3 border-b">
            {tabs.map(({id,label,Icon}) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => { setTab(id); setVisibleCount(24); }} className="vanta-direct-info-tab flex min-h-12 min-w-0 items-center justify-center gap-1.5 border-b-2 border-transparent text-xs font-semibold"><Icon size={15}/>{label} <span className="vanta-direct-info-muted">{p[id].length}</span></button>)}
          </div>
          <div className="p-3">
            {p.loading ? <p role="status" className="vanta-direct-info-muted flex items-center justify-center gap-2 py-8 text-sm"><Loader2 size={16} className="animate-spin"/>Loading history…</p> : p.failed ? <div role="alert" className="py-5 text-center text-sm"><p>History could not be loaded.</p><button type="button" onClick={p.onRetry} className="vanta-direct-info-load mt-3">Try again</button></div> : <>
              {count === 0 && <div className="vanta-direct-info-muted flex flex-col items-center gap-2 py-7 text-center text-sm"><Lock size={22}/><p>No {tab} in loaded messages.</p></div>}
              {tab === 'media' && <div className="grid grid-cols-3 gap-1.5">{p.media.slice(0, visibleCount).map((item,i) => <button key={item.messageId + ':' + (item.id || i)} type="button" aria-label={'Open ' + (item.fileName || item.fileType.toLowerCase())} onClick={() => p.onMedia(item)} className="vanta-direct-info-thumb relative aspect-square overflow-hidden rounded-xl">
                <ChatMediaTile key={item.url} url={item.url} fileType={item.fileType} fileName={item.fileName}/>
              </button>)}</div>}
              {tab === 'files' && <div className="divide-y">{p.files.slice(0, visibleCount).map((item,i) => <a key={item.messageId + ':' + (item.id || i)} href={item.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="vanta-direct-info-row"><span className="vanta-direct-info-icon grid h-10 w-10 shrink-0 place-items-center rounded-xl">{item.fileType === 'AUDIO' ? <Music2 size={19}/> : <FileText size={19}/>}</span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{item.fileName || 'Shared file'}</span><span className="vanta-direct-info-muted text-xs">{formatSize(item.fileSize) || item.fileType.toLowerCase()}</span></span><ChevronRight size={16}/></a>)}</div>}
              {tab === 'links' && <div className="divide-y">{p.links.slice(0, visibleCount).map(item => <a key={item.href} href={item.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="vanta-direct-info-row"><span className="vanta-direct-info-icon grid h-10 w-10 shrink-0 place-items-center rounded-xl"><Globe2 size={19}/></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{item.host}</span><span className="vanta-direct-info-muted block truncate text-xs">{item.href}</span></span><ChevronRight size={16}/></a>)}</div>}
              {count > visibleCount && <button type="button" onClick={() => setVisibleCount(value => value + 24)} className="vanta-direct-info-load mt-3 w-full">Show more {tab}</button>}
              {p.hasMore && count <= visibleCount && <button type="button" disabled={p.loadingOlder} onClick={p.onLoadMore} className="vanta-direct-info-load mt-3 flex w-full items-center justify-center gap-2">{p.loadingOlder && <Loader2 size={15} className="animate-spin"/>}{p.loadingOlder ? 'Loading earlier messages…' : 'Load earlier messages'}</button>}
            </>}
          </div>
        </section>
        <section className="vanta-direct-info-card p-3" aria-label="Notifications">
          <h3 className="px-2 pb-2 text-sm font-semibold">Notifications</h3>
          <button type="button" role="switch" aria-checked={!p.muted} disabled={muteBusy} onClick={() => void mute()} className="vanta-direct-info-row w-full text-left"><span className="vanta-direct-info-icon grid h-10 w-10 shrink-0 place-items-center rounded-xl">{p.muted ? <BellOff size={19}/> : <Bell size={19}/>}</span><span className="flex-1"><span className="block text-sm font-medium">Message notifications</span><span className="vanta-direct-info-muted text-xs">{p.muted ? 'Muted' : 'Enabled'}</span></span><span className="vanta-direct-info-switch" data-on={!p.muted}><span data-vanta-toggle-thumb/></span></button>
        </section>
        <section className="vanta-direct-info-card p-3" aria-label="Privacy and safety">
          <h3 className="px-2 pb-2 text-sm font-semibold">Privacy &amp; safety</h3>
          {p.username && <button type="button" onClick={p.onProfile} className="vanta-direct-info-row w-full text-left"><User size={19}/><span className="flex-1 text-sm">View profile</span><ChevronRight size={16}/></button>}
          {p.canBlock && <button type="button" onClick={p.onBlock} className="vanta-direct-info-row vanta-direct-info-danger w-full text-left"><Ban size={19}/><span className="flex-1 text-sm">Block account</span><ChevronRight size={16}/></button>}
          <button type="button" onClick={p.onReport} className="vanta-direct-info-row vanta-direct-info-danger w-full text-left"><Flag size={19}/><span className="flex-1 text-sm">Report account</span><ChevronRight size={16}/></button>
        </section>
      </div>
    </div>
  </div>;
}
