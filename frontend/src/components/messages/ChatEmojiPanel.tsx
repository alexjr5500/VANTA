'use client';

import { useState } from 'react';
import { Search, X, Smile, Sticker, Film, Keyboard } from 'lucide-react';
import { CHAT_EMOJI_CATEGORIES, searchChatEmojis, matchesChatPanelQuery } from '@/lib/chatEmojiSearch';
import { CHAT_PANEL_MEDIA, chatMediaDataUrl, type ChatPanelMedia } from '@/lib/chatPanelMedia';

type Tab = 'emoji' | 'gif' | 'sticker';
type Props = {
  onEmoji: (emoji: string) => void;
  onMedia: (media: ChatPanelMedia) => void;
  onClose: () => void;
  onKeyboard: () => void;
  mediaDisabled?: boolean;
};
const tabs = [{ id:'emoji', label:'Emoji', Icon:Smile }, { id:'gif', label:'GIFs', Icon:Film }, { id:'sticker', label:'Stickers', Icon:Sticker }] as const;

export default function ChatEmojiPanel({ onEmoji, onMedia, onClose, onKeyboard, mediaDisabled }: Props) {
  const [tab, setTab] = useState<Tab>('emoji');
  const [category, setCategory] = useState('Faces');
  const [query, setQuery] = useState('');
  const emojis = tab === 'emoji' ? searchChatEmojis(query, category) : [];
  const media = tab === 'emoji' ? [] : CHAT_PANEL_MEDIA.filter(item => item.mime === (tab === 'gif' ? 'image/gif' : 'image/png') && matchesChatPanelQuery(item.name + ' ' + item.keywords, query));
  const label = tab === 'emoji' ? 'emoji' : tab === 'gif' ? 'GIFs' : 'stickers';
  return (
    <section className="vanta-chat-emoji-panel flex min-w-0 shrink-0 flex-col overflow-hidden border-t" aria-label="Chat expression picker">
      <div className="flex shrink-0 items-center gap-1 px-2 pt-1" role="group" aria-label="Expression type">
        {tabs.map(({id,label: title,Icon}) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => { setTab(id); setQuery(''); }} className="vanta-chat-expression-tab flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold"><Icon size={16}/>{title}</button>)}
        <button type="button" aria-label="Switch to keyboard" onClick={onKeyboard} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl"><Keyboard size={19}/></button>
        <button type="button" aria-label="Close expression picker" onClick={onClose} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl"><X size={18}/></button>
      </div>
      <div className="relative mx-3 my-1 shrink-0">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-65"/>
        <input className="vanta-chat-expression-search w-full rounded-xl min-h-11 py-2 pl-9 pr-11 text-base outline-none" value={query} onChange={event => setQuery(event.target.value)} placeholder={`Search ${label}`} aria-label={`Search ${label}`} autoComplete="off" enterKeyHint="search"/>
        {query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute right-1 top-0 grid h-full w-11 place-items-center"><X size={14}/></button>}
      </div>
      {tab === 'emoji' && !query.trim() && <div className="flex shrink-0 gap-1 overflow-x-auto px-3 pb-1 scrollbar-hide" role="group" aria-label="Emoji categories">{CHAT_EMOJI_CATEGORIES.map(item => <button type="button" key={item} aria-pressed={category === item} onClick={() => setCategory(item)} className="vanta-chat-expression-tab min-h-11 shrink-0 rounded-full px-3 text-xs font-medium">{item}</button>)}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-2" key={tab + ':' + category + ':' + query}>
        {tab === 'emoji' ? (
          emojis.length ? <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-0.5">{emojis.map(entry => <button key={entry.symbol} type="button" title={entry.name} aria-label={entry.name} className="vanta-chat-expression-option grid min-h-11 place-items-center rounded-xl text-[25px]" onPointerDown={event => event.preventDefault()} onClick={() => onEmoji(entry.symbol)}>{entry.symbol}</button>)}</div> : <p className="py-5 text-center text-sm opacity-70" role="status">No matching emojis</p>
        ) : (
          <>
            <p className="mb-2 text-xs opacity-70">VANTA starter pack · tap to attach</p>
            {media.length ? <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">{media.map(item => <button type="button" key={item.id} disabled={mediaDisabled} aria-label={`Attach ${item.name}`} onClick={() => onMedia(item)} className="vanta-chat-expression-option flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl p-2 disabled:opacity-50">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={chatMediaDataUrl(item)} alt="" width={48} height={48} className="h-12 w-12 object-contain"/>
              <span className="text-center text-[11px]">{item.name}</span>
            </button>)}</div> : <p className="py-5 text-center text-sm opacity-70" role="status">No matching {label}</p>}
          </>
        )}
      </div>
    </section>
  );
}
