'use client';

import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Search, X, Smile, Sticker, Keyboard, Clock, Heart, Hand, Gamepad2, Leaf, Utensils, Star, Settings2, ChevronLeft, Users, MapPin, Flag, Hash } from 'lucide-react';
import { CHAT_EMOJI_CATEGORIES, CHAT_EMOJIS, searchChatEmojis, matchesChatPanelQuery } from '@/lib/chatEmojiSearch';
import { CHAT_PANEL_MEDIA, CHAT_STICKER_PACKS, chatMediaDataUrl, type ChatPanelMedia } from '@/lib/chatPanelMedia';

import KlipyCatalog from './KlipyCatalog';
import type { RemoteExpression } from '@/lib/klipyExpressions';

type Tab = 'emoji' | 'gif' | 'sticker';
export type ExpressionPreferences = { recentEmoji: string[]; recentMedia: string[]; enabledPacks: string[] };
type Props = {
  preferences: ExpressionPreferences;
  onPreferencesChange: Dispatch<SetStateAction<ExpressionPreferences>>;
  onEmoji: (emoji: string) => void;
  token?: string | null;
  onMedia: (media: ChatPanelMedia | RemoteExpression) => void | Promise<void>;
  onClose: () => void;
  onKeyboard: () => void;
  mediaDisabled?: boolean;
};
const categories = { Faces: Smile, Gestures: Hand, Hearts: Heart, Objects: Gamepad2, Nature: Leaf, Food: Utensils, People: Users, Travel: MapPin, Symbols: Hash, Flags: Flag } as const;
const moods = [{name:'All', symbol:''}, {name:'Happy', symbol:'😄'}, {name:'Love', symbol:'❤️'}, {name:'Wow', symbol:'🤩'}, {name:'Celebration', symbol:'🎉'}, {name:'Sad', symbol:'😢'}, {name:'Hello', symbol:'👋'}, {name:'Sleep', symbol:'😴'}, {name:'Thanks', symbol:'🙏'}];
const stickerPacks = CHAT_STICKER_PACKS;
const stickerById = (id: string) => CHAT_PANEL_MEDIA.find(item => item.id === id);
const recent = (items: string[], id: string) => [id, ...items.filter(item => item !== id)].slice(0, 32);

export default function ChatEmojiPanel({ token, onEmoji, onMedia, onClose, onKeyboard, mediaDisabled, preferences, onPreferencesChange }: Props) {
  const [source, setSource] = useState<'local'|'klipy'>('local');
  const [tab, setTab] = useState<Tab>('emoji');
  const [category, setCategory] = useState('Faces');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [mood, setMood] = useState('All');
  const [pack, setPack] = useState('all');
  const { recentEmoji, recentMedia, enabledPacks } = preferences;
  const [manage, setManage] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const resetScroll = () => { if (scrollRef.current) scrollRef.current.scrollTop = 0; };
  const switchTab = (next: Tab) => { searchRef.current?.blur(); setTab(next); setSource('local'); setQuery(''); setSearchOpen(false); setManage(false); resetScroll(); };
  const emojis = query.trim() ? searchChatEmojis(query, category) : category === 'Recent' ? recentEmoji.flatMap(symbol => CHAT_EMOJIS.filter(item => item.symbol === symbol)) : searchChatEmojis('', category);
  const stickers = CHAT_PANEL_MEDIA.filter(item => item.mime === 'image/png' && stickerPacks.some(group => enabledPacks.includes(group.id) && group.ids.some(id => id === item.id)));
  const filteredMedia = (tab === 'gif' ? CHAT_PANEL_MEDIA.filter(item => item.mime === 'image/gif') : stickers).filter(item => {
    if (query.trim()) return matchesChatPanelQuery(item.name + ' ' + item.keywords, query);
    if (tab === 'gif') return mood === 'All' || matchesChatPanelQuery(item.name + ' ' + item.keywords, mood);
    return pack === 'all' || (pack === 'recent' ? recentMedia.includes(item.id) : stickerPacks.some(group => group.id === pack && group.ids.some(id => id === item.id)));
  });
  const media = tab === 'sticker' && pack === 'recent' && !query.trim() ? recentMedia.flatMap(id => filteredMedia.filter(item => item.id === id)) : filteredMedia;
  const label = tab === 'emoji' ? 'emoji' : tab === 'gif' ? 'GIFs' : 'stickers';
  return (
    <section className="vanta-chat-emoji-panel flex min-w-0 shrink-0 flex-col overflow-hidden border-t" aria-label="Chat expression picker">
      <div className="vanta-expression-handle" aria-hidden="true"/>
      <div className="vanta-expression-header flex shrink-0 items-center gap-1 px-2">
        <button type="button" aria-label={searchOpen ? 'Close search' : 'Search ' + label} aria-expanded={searchOpen} onClick={() => { setSearchOpen(value => !value); setQuery(''); resetScroll(); }} className="vanta-expression-icon"><Search size={19}/></button>
        <div className="vanta-expression-switch" role="group" aria-label="Expression type">
          <button type="button" aria-label="Emoji" aria-pressed={tab === 'emoji'} onClick={() => switchTab('emoji')}><Smile size={19}/></button>
          <button type="button" aria-label="GIFs" aria-pressed={tab === 'gif'} onClick={() => switchTab('gif')}>GIF</button>
          <button type="button" aria-label="Stickers" aria-pressed={tab === 'sticker'} onClick={() => switchTab('sticker')}><Sticker size={19}/></button>
        </div>
        {tab === 'sticker' ? <button type="button" onClick={() => setManage(value => !value)} aria-label="Manage sticker packs" aria-pressed={manage} className="vanta-expression-icon"><Settings2 size={19}/></button> : <button type="button" onClick={onKeyboard} aria-label="Switch to keyboard" className="vanta-expression-icon"><Keyboard size={19}/></button>}
        <button type="button" onClick={onClose} aria-label="Close expression picker" className="vanta-expression-icon"><X size={17}/></button>
      </div>
      {searchOpen && !manage && <div className="relative mx-3 my-1 shrink-0">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-65"/>
        <input ref={searchRef} className="vanta-chat-expression-search w-full rounded-xl min-h-11 py-2 pl-9 pr-11 text-base outline-none" value={query} onChange={event => { setQuery(event.target.value); resetScroll(); }} placeholder={source === 'klipy' ? 'Search KLIPY' : `Search ${label}`} aria-label={source === 'klipy' ? 'Search KLIPY' : `Search ${label}`} autoComplete="off" enterKeyHint="search"/>
        {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(''); resetScroll(); }} className="absolute right-1 top-0 grid h-full w-11 place-items-center"><X size={14}/></button>}
      </div>}
      {tab !== 'emoji' && token && !manage && <div className="flex gap-2 px-3 py-1 text-xs" role="group" aria-label="Expression source">
        <button type="button" aria-pressed={source==='local'} className="vanta-chat-expression-tab" onClick={()=>{setSource('local');setQuery('');resetScroll();}}>VANTA</button>
        <button type="button" aria-pressed={source==='klipy'} className="vanta-chat-expression-tab" onClick={()=>{setSource('klipy');setQuery('');resetScroll();}}>KLIPY · online</button>
      </div>}
      {source==='klipy' && tab!=='emoji' && !manage && <p className="px-3 text-[10px] opacity-70">Search and media are loaded directly from KLIPY.</p>}
      {tab === 'gif' && !query.trim() && <div className="vanta-expression-moods flex shrink-0 gap-1 overflow-x-auto px-2 scrollbar-hide" role="group" aria-label="GIF categories">{moods.map(item => <button key={item.name} type="button" aria-pressed={mood === item.name} onClick={() => { setMood(item.name); resetScroll(); }} className="vanta-chat-expression-tab shrink-0 rounded-full px-3 text-xs">{item.symbol} {item.name}</button>)}</div>}
      <div ref={scrollRef} className="vanta-expression-results min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {tab === 'emoji' ? (
          emojis.length ? <div className="vanta-expression-emoji-grid">{emojis.map(entry => <button key={entry.symbol} type="button" title={entry.name} aria-label={entry.name} className="vanta-chat-expression-option grid min-h-11 place-items-center rounded-xl text-[26px]" onPointerDown={event => event.preventDefault()} onClick={() => { onEmoji(entry.symbol); onPreferencesChange(previous => ({...previous, recentEmoji: recent(previous.recentEmoji, entry.symbol)})); }}>{entry.symbol}</button>)}</div> : <p className="py-5 text-center text-sm opacity-70" role="status">{category === 'Recent' && !query.trim() ? 'Recently used emojis appear here' : 'No matching emojis'}</p>
        ) : manage && tab === 'sticker' ? (
          <div className="px-3 py-2">
            <button type="button" className="flex min-h-11 items-center gap-1 text-sm font-semibold" onClick={() => setManage(false)}><ChevronLeft size={19}/>Sticker packs</button>
            {stickerPacks.map(group => <label key={group.id} className="flex min-h-12 items-center justify-between gap-2 border-b border-[var(--border)] py-1"><span>{group.name}</span><input type="checkbox" checked={enabledPacks.includes(group.id)} onChange={event => { const checked = event.target.checked; onPreferencesChange(previous => ({...previous, enabledPacks: checked ? [...new Set([...previous.enabledPacks, group.id])] : previous.enabledPacks.filter(id => id !== group.id)})); setPack('all'); }} className="h-5 w-5 accent-[var(--active)]"/></label>)}
          </div>
        ) : token && source==='klipy' ? (
          <KlipyCatalog key={tab + ':' + (query.trim() || (tab === 'gif' && mood !== 'All' ? mood : ''))} token={token} kind={tab} query={query.trim() || (tab === 'gif' && mood !== 'All' ? mood : '')} disabled={mediaDisabled} onSelect={item => { if (!mediaDisabled) void onMedia(item); }} fallback={<p className="py-5 text-center text-sm opacity-70">KLIPY is not available. Switch to VANTA for your existing packs.</p>} />
        ) : media.length ? (
          <div className={tab === 'gif' ? 'vanta-expression-gif-grid' : 'vanta-expression-sticker-grid'}>{media.map(item => <button type="button" key={item.id} disabled={mediaDisabled} aria-label={`Send ${item.name}`} title={item.name} onClick={() => { if (mediaDisabled) return; onPreferencesChange(previous => ({...previous, recentMedia: recent(previous.recentMedia, item.id)})); void onMedia(item); }} className="vanta-chat-expression-option vanta-expression-media disabled:opacity-50">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={chatMediaDataUrl(item)} alt="" loading="lazy" width={48} height={48}/>
          </button>)}</div>
        ) : <p className="py-5 text-center text-sm opacity-70" role="status">{pack === 'recent' && tab === 'sticker' && !query.trim() ? 'Recently used stickers appear here' : 'No matching ' + label}</p>}
      </div>
      {tab === 'emoji' && !query.trim() && <div className="vanta-expression-categories flex shrink-0 items-center overflow-x-auto scrollbar-hide" role="group" aria-label="Emoji categories">
        <button type="button" className="vanta-chat-expression-tab" aria-label="Recent emojis" aria-pressed={category === 'Recent'} onClick={() => { setCategory('Recent'); resetScroll(); }}><Clock size={20}/></button>
        {CHAT_EMOJI_CATEGORIES.map(item => { const Icon = categories[item as keyof typeof categories] || Star; return <button key={item} type="button" aria-label={item} aria-pressed={category === item} onClick={() => { setCategory(item); resetScroll(); }} className="vanta-chat-expression-tab"><Icon size={20}/></button>; })}
      </div>}
      {tab === 'sticker' && source==='local' && !manage && !query.trim() && <div className="vanta-expression-categories flex shrink-0 items-center overflow-x-auto scrollbar-hide" role="group" aria-label="Sticker packs">
        <button type="button" className="vanta-chat-expression-tab" aria-label="Recent stickers" aria-pressed={pack === 'recent'} onClick={() => { setPack('recent'); resetScroll(); }}><Clock size={20}/></button>
        <button type="button" className="vanta-chat-expression-tab" aria-label="All stickers" aria-pressed={pack === 'all'} onClick={() => { setPack('all'); resetScroll(); }}><Sticker size={20}/></button>
        {stickerPacks.filter(group => enabledPacks.includes(group.id)).map(group => { const icon = stickerById(group.icon); return <button key={group.id} type="button" aria-label={group.name} aria-pressed={pack === group.id} className="vanta-chat-expression-tab" onClick={() => { setPack(group.id); resetScroll(); }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {icon && <img alt="" src={chatMediaDataUrl(icon)} width={27} height={27}/>}
        </button>; })}
        <button type="button" aria-label="Manage sticker packs" className="vanta-chat-expression-tab" onClick={() => setManage(true)}><Settings2 size={20}/></button>
      </div>}
    </section>
  );
}
