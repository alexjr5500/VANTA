'use client';

import { deviceAccountsEligible, openDeviceAccounts } from '@/lib/deviceAccountApi';
import { ReplyFields, ToolButtons, ReplyPoll, replyPayload, type Options, type PollState } from './ReplyTools';
import ReplyMediaStrip from './ReplyMediaStrip';
import KlipyCatalog from '@/components/messages/KlipyCatalog';
import { remoteExpressionFile } from '@/lib/klipyExpressions';
import { extractQuoteRef } from '@/lib/quotePost';
import PostTimestamp from '@/components/social/PostTimestamp';


import { blockSuspendedAction } from '@/lib/suspensionActions';
import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';
import Link from 'next/link';
import { createPortal } from 'react-dom';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowUpDown, Bookmark, ChartNoAxesColumn, Repeat2, Share2, AtSign, Check, ChevronDown, ChevronUp, Copy, Edit3, Image as ImageIcon, Maximize2, Flag, Heart, Loader2, MessageCircle, MoreHorizontal, RefreshCw, Reply, Send, Smile, Trash2, X } from 'lucide-react';
import { apiDelete, apiGet, apiPost, apiPut, apiUpload } from '@/lib/apiClient';
import { createSocket } from '@/lib/socketClient';
import Avatar from '@/components/ui/Avatar';
import VerificationBadge from '@/components/ui/VerificationBadge';
import { useToast } from '@/components/ui/Toast';
import { renderTextWithLinks } from '@/lib/linkify';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import type { VerificationType } from '@/types/verification';
import { MentionSuggestions, useMentionSuggestions } from '@/components/social/MentionSuggestions';
import { MentionTextarea } from '@/components/social/MentionTextarea';

type User = { id: string; username: string; fullName?: string | null; avatar?: string | null; verified?: boolean; verificationType?: VerificationType | null; role?: string };
export type CommentMedia = { fileId: string; url: string; type: 'IMAGE' | 'VIDEO' };
type Engagement = { views: number; reposts: number; saved: boolean; reposted: boolean };
export type CommentItem = { place?: string; pollOptions?: string[]; pollEndsAt?: string; linkedOnly?: boolean; engagement?: Engagement; id: string; userId: string; content: string; media?: CommentMedia[]; createdAt: string; updatedAt?: string; edited?: boolean; liked?: boolean; parentId?: string | null; user: User; _count?: { likes: number; replies: number }; replies?: CommentItem[] };
type Props = Source & { postId: string; initialCount: number; token: string; currentUser?: User | null; onClose?: () => void; onCountChange: (count: number) => void; kind?: 'post' | 'reel'; inline?: boolean; compact?: boolean; hideEmojiPicker?: boolean; enableAttachments?: boolean };

const EMOJIS = ['😀', '😂', '😍', '🥳', '😎', '🙌', '👏', '🔥', '❤️', '💜', '✨', '🎉', '🌹', '💯', '🙏', '😅', '🤔', '😭', '🤣', '🚀', '👑', '💎', '🫶', '😮'];
const cnSort = (active: boolean) => `rounded-full px-3 py-1.5 text-[11px] font-medium transition ${active ? 'bg-theme-accent-classic/15 text-theme-accent-light' : 'text-[#858585] hover:text-white'}`;

type Source = { postAuthor?: User; sourceText?: string; sourceImage?: string };
type Reposter = User & { bio?: string | null; following: boolean; self: boolean };
type Quote = { mediaUrl?: string | null; id: string; author: User; content: string; createdAt?: string };
const screen = 'm-auto h-[100dvh] max-h-none w-full max-w-[680px] overflow-y-auto overscroll-contain bg-[var(--background)] p-0 text-white backdrop:bg-black/60 pt-[var(--vanta-edge-safe-top,env(safe-area-inset-top))] pb-[var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom))]';

function SourcePreview({ postAuthor, sourceText, sourceImage }: Source) {
  if (!postAuthor) return null;
  return <div className="flex gap-2 text-sm">
    <Avatar src={postAuthor.avatar} alt={postAuthor.username} size="xs" />
    <div className="min-w-0 flex-1">
      <div className="truncate"><strong>{postAuthor.fullName || postAuthor.username}</strong> <span className="text-white/60">@{postAuthor.username}</span></div>
      <p className="line-clamp-4 whitespace-pre-wrap break-words">{sourceText}</p>
    </div>
    {sourceImage && <img src={sourceImage} alt="Post attachment" className="h-16 w-16 rounded-lg object-cover" />}
  </div>;
}

function PostQuotes({ token, postId, ...source }: Source & { token: string; postId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [people, setPeople] = useState<Reposter[]>([]);
  const [total, setTotal] = useState<number>();
  const [cursor, setCursor] = useState<string>();
  const [tab, setTab] = useState<'quotes' | 'people'>('quotes');
  const [oldest, setOldest] = useState(false);
  const [quoteState, setQuoteState] = useState('loading');
  const [peopleState, setPeopleState] = useState('loading');
  const request = useRef(0);
  const peopleRequest = useRef(0);
  const [busy, setBusy] = useState('');
  const toast = useToast();

  const loadPeople = async (ascending: boolean, after?: string) => {
    const current = ++peopleRequest.current;
    setPeopleState('loading');
    if (!after) { setPeople([]); setCursor(undefined); setTotal(undefined); }
    try {
      const params = new URLSearchParams({ order: ascending ? 'oldest' : 'newest' });
      if (after) params.set('cursor', after);
      const data = await apiGet<{ items: Reposter[]; total: number; nextCursor?: string }>(
        '/api/feed/' + encodeURIComponent(postId) + '/reposters?' + params, token, { skipCache: true });
      if (current !== peopleRequest.current) return;
      setPeople(prev => after ? [...prev, ...data.items] : data.items);
      setTotal(data.total);
      setCursor(data.nextCursor);
      setPeopleState('ready');
    } catch { if (current === peopleRequest.current) setPeopleState('error'); }
  };

  const loadQuotes = async () => {
    const current = ++request.current;
    setQuoteState('loading');
    setQuotes([]);
    try {
      const path = '/post/' + encodeURIComponent(postId);
      const result = await apiGet<{ posts: Quote[] }>(
        '/api/search?type=posts&limit=50&q=' + encodeURIComponent(path), token, { skipCache: true });
      if (current !== request.current) return;
      setQuotes(result.posts.flatMap(item => {
        const quote = extractQuoteRef(item.content, window.location.host);
        if (!quote || quote.ref.kind !== 'post' || quote.ref.id !== postId || item.id === postId || !item.author) return [];
        return [{ ...item, content: quote.rest }];
      }).sort((a,b) => (b.createdAt || '').localeCompare(a.createdAt || '')));
      setQuoteState('ready');
    } catch { if (current === request.current) setQuoteState('error'); }
  };

  const follow = async (person: Reposter) => {
    if (busy || blockSuspendedAction()) return;
    setBusy(person.id);
    try {
      await apiPost('/api/profiles/' + encodeURIComponent(person.username) + '/follow', {}, token);
      setPeople(prev => prev.map(p => p.id === person.id ? { ...p, following: true } : p));
    } catch { toast.error('Follow update failed'); }
    finally { setBusy(''); }
  };

  const state = tab === 'quotes' ? quoteState : peopleState;
  return <>
    <button type="button" className="ml-auto flex min-h-11 items-center gap-1 text-[13px] text-white/65" onClick={() => {
      setTab('quotes'); setOldest(false); dialog.current?.showModal(); dialog.current?.scrollTo(0,0);
      void loadQuotes(); void loadPeople(false);
    }}>View quotes <ChevronDown size={14} className="-rotate-90" /></button>
    <dialog ref={dialog} aria-label="Post Engagements" className={screen}>
      <div className="sticky top-0 z-10 bg-[var(--background)]">
        <header className="flex items-center gap-2 px-1">
          <button type="button" className="grid h-12 w-12 place-items-center" aria-label="Back to post" onClick={() => dialog.current?.close()}><ArrowLeft size={21}/></button>
          <h2 className="flex-1 font-semibold">Post Engagements</h2>
          <button type="button" aria-label={oldest ? 'Show newest first' : 'Show oldest first'} className="grid h-12 w-12 place-items-center" onClick={() => {
            setOldest(!oldest); void loadPeople(!oldest); dialog.current?.scrollTo(0,0);
          }}><ArrowUpDown size={19} className={oldest ? 'text-theme-accent-warm' : ''}/></button>
        </header>
        <div className="flex text-sm font-semibold">
          {(['quotes','people'] as const).map(key => <button key={key} type="button" aria-pressed={tab === key}
            className={'min-h-12 flex-1 border-b-2 ' + (tab === key ? 'border-theme-accent-base text-white' : 'border-transparent text-white/60')}
            onClick={() => { setTab(key); dialog.current?.scrollTo(0,0); }}>
            {key === 'quotes' ? 'Quotes ' + (quoteState === 'ready' ? quotes.length : '') : 'Reposted by ' + (total ?? '')}
          </button>)}
        </div>
      </div>
      {tab === 'quotes' ? (oldest ? [...quotes].reverse() : quotes).map(item =>
        <Link key={item.id} href={'/post/' + encodeURIComponent(item.id)} onClick={() => dialog.current?.close()} className="flex gap-3 border-b border-white/[.07] px-3 py-3 text-sm">
          <Avatar src={item.author.avatar} alt={item.author.username} size="sm" />
          <div className="min-w-0 flex-1"><div className="truncate"><strong>{item.author.fullName || item.author.username}</strong> <span className="text-white/60">@{item.author.username}</span>{item.createdAt && <PostTimestamp value={item.createdAt} prefix=" · " className="text-white/60"/>}</div>
            <p className="whitespace-pre-wrap break-words">{item.content}</p>
            {item.mediaUrl && /\.(png|webp|jpe?g|gif)(?:\?|$)/i.test(item.mediaUrl) && <img loading="lazy" alt="Quote attachment" src={resolveMediaUrl(item.mediaUrl)} className="mt-2 max-h-80 w-full rounded-xl object-contain"/>}
            <div className="mt-2 rounded-xl border border-white/15 p-2"><SourcePreview {...source}/></div>
          </div>
        </Link>) : people.map(person => <div key={person.id} className="flex items-center gap-3 px-3 py-3">
          <Link href={'/profile/' + encodeURIComponent(person.username)} onClick={() => dialog.current?.close()} className="flex min-w-0 flex-1 items-center gap-3">
            <Avatar src={person.avatar} alt={person.username} size="sm" />
            <div className="min-w-0 text-sm"><strong className="block truncate">{person.fullName || person.username}</strong><span className="block truncate text-white/60">@{person.username}</span>{person.bio && <p className="mt-1 line-clamp-2 break-words text-[13px]">{person.bio}</p>}</div>
          </Link>
          {!person.self && <button type="button" disabled={person.following || Boolean(busy)} onClick={() => void follow(person)}
            className="min-h-9 rounded-full bg-theme-accent-base px-4 text-sm font-semibold text-[#171b20] disabled:bg-[var(--surface)] disabled:text-white/70">
            {person.following ? 'Following' : busy === person.id ? 'Following…' : 'Follow'}</button>}
        </div>)}
      {state === 'loading' ? <p role="status" className="py-10 text-center">Loading…</p>
        : state === 'error' ? <button type="button" className="w-full py-8 text-theme-accent-warm" onClick={() => void (tab === 'quotes' ? loadQuotes() : loadPeople(oldest, cursor))}>Couldn’t load. Retry</button>
        : !(tab === 'quotes' ? quotes : people).length ? <p className="py-10 text-center text-sm text-white/65">{tab === 'quotes' ? 'No recent quotes found.' : 'No reposts yet.'}</p>
        : tab === 'people' && cursor ? <button type="button" className="min-h-12 w-full text-theme-accent-warm" onClick={() => void loadPeople(oldest, cursor)}>Show more</button> : null}
    </dialog>
  </>;
}

function mapComment(items: CommentItem[], id: string, update: (item: CommentItem) => CommentItem): CommentItem[] {
  return items.map(item => item.id === id ? update(item)
    : item.replies?.length ? { ...item, replies: mapComment(item.replies, id, update) } : item);
}

// Socket delivery can precede or follow the HTTP response.
function insertComment(items: CommentItem[], entry: CommentItem): CommentItem[] {
  if (!entry.parentId) return items.some(item => item.id === entry.id) ? items : [entry, ...items];
  return mapComment(items, entry.parentId, parent => {
    if (parent.replies?.some(item => item.id === entry.id)) return parent;
    return { ...parent, replies: [...(parent.replies || []), entry],
      _count: { likes: parent._count?.likes || 0, replies: (parent._count?.replies || 0) + 1 } };
  });
}

function findComment(items: CommentItem[], id: string): CommentItem | undefined {
  for (const item of items) {
    if (item.id === id) return item;
    const nested = item.replies && findComment(item.replies, id);
    if (nested) return nested;
  }
}

export default function CommentPanel({ postId, postAuthor, sourceText, sourceImage, token, currentUser, onClose, onCountChange, kind = 'post', inline = false, compact = false, hideEmojiPicker = false, enableAttachments = false }: Props) {
  const toast = useToast();
  const isInline = Boolean(inline);
  // Reels are stored in the prisma.video table and their comments live under
  // /api/reels; Posts live under /api/feed. Routing Reel IDs to /api/feed would
  // look them up in the Post table and fail. Points of divergence between the
  // two comment models (replies, like/update/report) are guarded below.
  const base = kind === 'reel' ? '/api/reels' : '/api/feed';
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const gifDialog = useRef<HTMLDialogElement>(null);
  const [gifQuery, setGifQuery] = useState('');
  const [gifOpen, setGifOpen] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [gifBusy, setGifBusy] = useState(false);
  const gifRequest = useRef(0);
  const gifInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const sortDialog = useRef<HTMLDialogElement>(null);
  const editor = useRef<HTMLDialogElement>(null);
  const options = { newest: 'Most recent', relevant: 'Most relevant', top: 'Most liked' };
  const [sort, setSort] = useState<keyof typeof options>(inline && kind === 'post' ? 'relevant' : 'top');
  const [search, setSearch] = useState('');
  const [typing, setTyping] = useState(false);
  const [composerExpanded, setComposerExpanded] = useState(false);
  useEffect(() => {
    if (!composerExpanded) { editor.current?.close(); return; }
    setTyping(false);
    editor.current?.showModal();
    inputRef.current?.focus();
  }, [composerExpanded]);
  const focused = typing && !composerExpanded;
  const [draft, setDraft] = useState<Options>({});
  const [draftError, setDraftError] = useState('');
  const pollCache = useRef(new Map<string, PollState>());
  const advanced = !!draft.choices || draft.time !== undefined || draft.location !== undefined;
  const changeDraft = (next: Options) => { setDraft(next); setDraftError(''); };
  const [text, setText] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [filePreviews, setFilePreviews] = useState<Array<{ file: File; url: string }>>([]);
  const thread = useRef<HTMLDialogElement>(null);
  const [threadId, setThreadId] = useState('');
  const selected = threadId ? findComment(comments, threadId) : undefined;
  const [replyTo, setReplyTo] = useState<CommentItem | null>(null);
  const [editing, setEditing] = useState<CommentItem | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<CommentItem | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [replyCursors, setReplyCursors] = useState<Record<string, string | undefined>>({});
  const [replyLoading, setReplyLoading] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    if (isInline && !text && inputRef.current) inputRef.current.style.height = 'auto';
  }, [isInline, text]);

  const mentions = useMentionSuggestions({ value: text, onChange: setText, token, inputRef });

  // Create temporary local previews as soon as the user selects media. Revoke
  // every object URL when the selection changes or the panel unmounts.
  useEffect(() => {
    const previews = selectedFiles.map(file => ({ file, url: URL.createObjectURL(file) }));
    setFilePreviews(previews);
    return () => previews.forEach(preview => URL.revokeObjectURL(preview.url));
  }, [selectedFiles]);

  const load = useCallback(async (reset = true) => {
    if (reset) setLoading(true); else setLoadingMore(true);
    setLoadError(false);
    try {
      const query = new URLSearchParams({ limit: '20', sort });
      if (!reset && cursor) query.set('cursor', cursor);
      if (search.trim()) query.set('search', search.trim());
      const result = await apiGet<{ items: CommentItem[]; nextCursor?: string }>(`${base}/${postId}/comments?${query}`, token, { skipCache: true });
      setComments(previous => reset ? result.items : [...previous, ...result.items.filter(item => !previous.some(existing => existing.id === item.id))]);
      setCursor(result.nextCursor);
    } catch (error: any) { setLoadError(true); toast.error('Comments unavailable', error.message); }
    finally { setLoading(false); setLoadingMore(false); }
  }, [base, cursor, postId, search, sort, token, toast]);

  useEffect(() => { void load(true); if (!isInline) inputRef.current?.focus(); }, [sort]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes the sheet (Escape is ignored while a comment is submitting).
  // The inline page variant never steals Escape — the page owns its own keys.
  useEffect(() => {
    if (isInline) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !submittingRef.current) onClose?.(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose, isInline]);

  useEffect(() => {
    const socket = createSocket(token, `comments:${postId}`);
    const created = (event: { postId: string; comment: CommentItem; commentCount: number }) => {
      if (event.postId !== postId) return;
      setComments(items => insertComment(items, event.comment));
      onCountChange(event.commentCount);
    };
    const updated = (event: { postId: string; comment: CommentItem }) => {
      if (event.postId !== postId) return;
      const replace = (items: CommentItem[]): CommentItem[] => items.map(item => item.id === event.comment.id ? { ...item, ...event.comment } : { ...item, replies: item.replies && replace(item.replies) });
      setComments(replace);
    };
    const deleted = (event: { postId: string; commentId: string; commentCount: number }) => {
      if (event.postId !== postId) return;
      const removeItem = (items: CommentItem[]): CommentItem[] => items.filter(item => item.id !== event.commentId).map(item => ({ ...item, replies: item.replies && removeItem(item.replies) }));
      setComments(removeItem); onCountChange(event.commentCount);
    };
    socket.on('social:comment-created', created); socket.on('social:comment-updated', updated); socket.on('social:comment-deleted', deleted); socket.connect();
    return () => { socket.off('social:comment-created', created); socket.off('social:comment-updated', updated); socket.off('social:comment-deleted', deleted); socket.disconnect(); };
  }, [onCountChange, postId, token]);

  const loadReplies = async (comment: CommentItem, reset = true) => {
    // Reel comments have no nested replies; the /api/reels endpoints do not
    // expose a replies resource. Swallow early instead of firing a wrong path.
    if (kind === 'reel') return;
    setExpanded(previous => ({ ...previous, [comment.id]: true })); setReplyLoading(comment.id);
    try {
      const query = new URLSearchParams({ limit: '20' }); const next = replyCursors[comment.id];
      if (!reset && next) query.set('cursor', next);
      const result = await apiGet<{ items: CommentItem[]; nextCursor?: string }>(`${base}/${postId}/comments/${comment.id}/replies?${query}`, token, { skipCache: true });
      setComments(previous => mapComment(previous, comment.id, item => {
        const replies = reset ? [] : item.replies || [];
        return { ...item, replies: [...replies, ...result.items.filter(r => !replies.some(old => old.id === r.id))] };
      }));
      setReplyCursors(previous => ({ ...previous, [comment.id]: result.nextCursor }));
    } catch (error: any) { toast.error('Replies unavailable', error.message); } finally { setReplyLoading(null); }
  };

  const toggleLike = async (comment: CommentItem) => {
    if (blockSuspendedAction()) return;
    const wasLiked = Boolean(comment.liked);
    const previousCount = comment._count?.likes || 0;
    const applyLike = (items: CommentItem[], liked: boolean, likes: number): CommentItem[] =>
      items.map(item => item.id === comment.id
        ? { ...item, liked, _count: { likes, replies: item._count?.replies || 0 }, replies: item.replies && applyLike(item.replies, liked, likes) }
        : { ...item, replies: item.replies && applyLike(item.replies, liked, likes) });
    const optimisticLiked = !wasLiked;
    const optimisticCount = Math.max(0, previousCount + (wasLiked ? -1 : 1));
    setComments(items => applyLike(items, optimisticLiked, optimisticCount));
    setMenu(null);
    try {
      const result = kind === 'reel'
        ? await apiPost<{ liked: boolean; likes: number; likeCount?: number }>(`${base}/${postId}/comments/${comment.id}/like`, {}, token)
        : await apiPost<{ liked?: boolean; likes?: number; likeCount?: number }>(`${base}/${postId}/comments/${comment.id}/like`, {}, token);
      setComments(items => applyLike(items, result.liked ?? optimisticLiked, result.likeCount ?? result.likes ?? optimisticCount));
    } catch (error: any) {
      setComments(items => applyLike(items, wasLiked, previousCount));
      toast.error('Like not saved', error.message);
    }
  };

  const selectCommentFiles = (files: FileList | File[] | null) => {
    if (blockSuspendedAction()) return;
    if (!files?.length) return;
    const incoming = Array.from(files).filter(file => file.type.startsWith('image/') || file.type.startsWith('video/'));
    if (incoming.length !== files.length) toast.error('Unsupported file', 'Select images or videos only.');
    setSelectedFiles(previous => {
      const merged = [...previous];
      for (const file of incoming) {
        if (!merged.some(item => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) merged.push(file);
      }
      if (merged.length > 4) toast.error('Attachment limit', 'You can add up to 4 images or videos.');
      return merged.slice(0, 4);
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (blockSuspendedAction()) return;
    if (advanced && !composerExpanded && !editing) { setComposerExpanded(true); return; }
    const clean = text.trim();
    if ((!clean && selectedFiles.length === 0) || submitting || submittingRef.current || mediaBusy || gifBusy) return;
    submittingRef.current = true; setSubmitting(true);
    try {
      if (kind === 'post' && editing) {
        const updated = await apiPut<CommentItem>(`${base}/${postId}/comments/${editing.id}`, { content: clean }, token);
        setComments(items => mapComment(items, updated.id, item => ({ ...item, ...updated })));
        setEditing(null); setText(''); setComposerExpanded(false); setEmojiOpen(false); return;
      }
      setDraftError('');
      const extras = replyPayload(draft, clean, selectedFiles.length);
      if (extras.sendAt && kind === 'post') {
        await apiPost(base + '/' + postId + '/scheduled-replies', { ...extras, content: clean, parentId: replyTo?.id }, token);
        toast.success('Reply scheduled for ' + new Date(extras.sendAt).toLocaleString());
        changeDraft({}); setReplyTo(null); setText(''); setComposerExpanded(false); setTyping(false);
        return;
      }
      let mediaFileIds: string[] = [];
      if (kind === 'post' && enableAttachments && selectedFiles.length) {
        for (const file of selectedFiles) {
          const form = new FormData();
          form.append('file', file);
          form.append('category', 'comment-media');
          const uploaded = await apiUpload<{ id: string; url: string; type: 'IMAGE' | 'VIDEO' }>('/api/upload', form, token);
          mediaFileIds.push(uploaded.id);
        }
      }
      const result = kind === 'reel'
        ? await apiPost<CommentItem>(`${base}/${postId}/comments`, { content: clean }, token)
        : await apiPost<{ comment: CommentItem; commentCount: number }>(`${base}/${postId}/comments`, { content: clean, parentId: replyTo?.id, mediaFileIds, ...extras }, token);
      if (kind === 'post') {
        const posted = (result as { comment: CommentItem }).comment;
        setComments(items => insertComment(items, posted));
        if (replyTo) setExpanded(previous => ({ ...previous, [replyTo.id]: true }));
      }
      else setComments(items => [result as CommentItem, ...items]);
      onCountChange(kind === 'reel' ? comments.length + 1 : (result as { commentCount: number }).commentCount);
      changeDraft({}); inputRef.current?.blur(); setTyping(false);
      setReplyTo(null); setText(''); setComposerExpanded(false); setSelectedFiles([]); setEmojiOpen(false);
    } catch (error: any) {
      if (composerExpanded) setDraftError(error.message || 'Could not send reply.');
      else toast.error('Comment not saved', error.message);
    }
    finally { setSubmitting(false); submittingRef.current = false; }
  };

  const remove = async (comment: CommentItem) => {
    if (!comment) return;
    setDeleteConfirm(comment);
    setMenu(null);
  };
  const confirmDeleteComment = async () => {
    if (blockSuspendedAction()) return;
    if (!deleteConfirm) return;
    const comment = deleteConfirm;
    setDeleteConfirm(null);
    try { const result = await apiDelete<{ commentCount?: number }>(`${base}/${postId}/comments/${comment.id}`, token); const removeItem = (items: CommentItem[]): CommentItem[] => items.filter(item => item.id !== comment.id).map(item => ({ ...item, replies: item.replies && removeItem(item.replies) })); setComments(removeItem); onCountChange(kind === 'reel' ? comments.length - 1 : Number(result?.commentCount || comments.length - 1)); } catch (error: any) { toast.error('Comment not deleted', error.message); }
  };
  const report = async (comment: CommentItem) => { if (kind === 'reel') return; const reason = window.prompt('Report reason: SPAM, HARASSMENT, HATE, THREATS, MISINFORMATION, or OTHER'); if (!reason) return; try { await apiPost(`${base}/${postId}/comments/${comment.id}/report`, { reason }, token); toast.success('Report submitted'); } catch (error: any) { toast.error('Report failed', error.message); } setMenu(null); };

  const actionPath = (id: string) => '/api/feed/' + encodeURIComponent(postId) + '/comments/' + encodeURIComponent(id);
  const viewsDialog = useRef<HTMLDialogElement>(null);
  const [viewId, setViewId] = useState('');
  const [stats, setStats] = useState<Record<string, Engagement>>({});
  const viewCount = (stats[viewId] ?? findComment(comments, viewId)?.engagement)?.views ?? 0;
  const [busyId, setBusyId] = useState('');
  const mutating = useRef(false);
  const linkedPost = useRef('');
  const updateAction = async (id: string, action: 'view' | 'save' | 'repost', remove = false) => {
    if (action !== 'view' && (mutating.current || blockSuspendedAction())) return;
    if (action !== 'view') { mutating.current = true; setBusyId(id); }
    try {
      const path = actionPath(id) + '/actions/' + action;
      const next = remove ? await apiDelete<Engagement>(path, token) : await apiPut<Engagement>(path, {}, token);
      setStats(prev => {
        const current = prev[id];
        // A late view response must not revert a bookmark or repost.
        return { ...prev, [id]: action === 'view' && current
          ? { ...current, views: Math.max(current.views, next.views) }
          : { ...next, views: Math.max(current?.views || 0, next.views) } };
      });
    } catch {
      if (action !== 'view') toast.error(action === 'save' ? 'Could not update bookmark' : 'Could not update repost');
    } finally {
      if (action !== 'view') { mutating.current = false; setBusyId(''); }
    }
  };

  const shareReply = async (id: string) => {
    const origin = location.protocol === 'https:' && location.hostname !== 'localhost'
      ? location.origin : process.env.NEXT_PUBLIC_APP_URL || 'https://vanta-nu.vercel.app';
    const url = new URL('/post/' + encodeURIComponent(postId), origin);
    url.searchParams.set('reply', id);
    try {
      if (navigator.share) { await navigator.share({ url: url.href }); return; }
    } catch (error) { if ((error as Error).name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url.href); toast.success('Reply link copied'); }
    catch { window.prompt('Copy reply link', url.href); }
  };

  const openThread = (comment: CommentItem) => {
    setMenu(null);
    setThreadId(comment.id);
    thread.current?.showModal();
    void updateAction(comment.id, 'view');
    thread.current?.scrollTo(0, 0);
    if (comment._count?.replies) void loadReplies(comment);
  };

  useEffect(() => {
    if (!isInline || kind !== 'post' || loading || loadError || linkedPost.current === postId) return;
    const id = new URLSearchParams(window.location.search).get('reply');
    if (!id || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return;
    let cancelled = false;
    void apiGet<CommentItem>(actionPath(id), token, { skipCache: true }).then(item => {
      if (cancelled || item.id !== id || thread.current?.open) return;
      linkedPost.current = postId;
      setComments(items => findComment(items, id) ? items : [...items, { ...item, linkedOnly: true }]);
      openThread(item);
    }).catch(() => { if (!cancelled) toast.error('This reply is unavailable'); });
    return () => { cancelled = true; };
  }, [isInline, kind, loading, loadError, postId, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const CommentRow = ({ comment, depth = 0 }: { comment: CommentItem; depth?: number }) => {
    const counts = stats[comment.id] ?? comment.engagement;
    const actions = isInline && compact && kind === 'post';
    return <article onClick={event => {
    if (!isInline || kind !== 'post' || thread.current?.open || (event.target as Element).closest('button,a,video,input') || window.getSelection()?.toString()) return;
    event.stopPropagation(); openThread(comment);
  }} className={`group relative px-1 ${compact ? 'py-2' : 'py-3 first:pt-3'} transition-colors sm:px-2`} style={{ marginLeft: Math.min(depth, 4) * 14 }}><div className="flex gap-2.5"><Link href={`/profile/${encodeURIComponent(comment.user.username)}`} aria-label={`Open @${comment.user.username}'s profile`} className="h-9 w-9 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent-base"><Avatar src={comment.user.avatar} alt={comment.user.username} size="sm" /></Link><div className="min-w-0 flex-1"><div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px]"><strong className="inline-flex min-w-0 items-center gap-1 font-semibold text-white"><Link href={`/profile/${encodeURIComponent(comment.user.username)}`} onClick={() => onClose?.()} className="truncate hover:underline">{comment.user.fullName || comment.user.username}</Link></strong>{comment.user.verified && comment.user.verificationType && <VerificationBadge verified type={comment.user.verificationType} size="xs" className="shrink-0 align-[-1px]" />}{comment.user.role === 'CREATOR' && <span className="rounded bg-fuchsia-500/15 px-1.5 py-0.5 text-[9px] text-fuchsia-200">CREATOR</span>}<span className="truncate text-white/35">@{comment.user.username}</span>{isInline && kind === 'post' && !threadId ? <button type="button" aria-label={'Open thread by @' + comment.user.username} onClick={() => openThread(comment)}><PostTimestamp value={comment.createdAt} prefix="· " className="shrink-0 text-white/60" /></button> : <PostTimestamp value={comment.createdAt} prefix="· " className="shrink-0 text-white/50"/>}{actions && <button onClick={() => setMenu(menu === comment.id ? null : comment.id)} className={compact ? "ml-auto grid h-7 w-8 place-items-center" : undefined} aria-label="More comment actions"><MoreHorizontal size={15} /></button>}{comment.edited && <span className="text-white/30">· edited</span>}</div><p className={`${compact ? 'mt-0.5 text-sm leading-5' : 'mt-1.5 text-[13px] leading-[1.65] sm:text-sm'} whitespace-pre-wrap break-words text-white/80`}>{renderTextWithLinks(comment.content, 'linkify', { mentions: true, hashtags: true })}</p>{comment.place && <p className="my-1 break-words text-xs text-theme-accent-warm">📍 {comment.place}</p>}{comment.pollEndsAt && comment.pollOptions?.length ? <ReplyPoll cache={pollCache.current} path={actionPath(comment.id) + "/poll"} choices={comment.pollOptions} end={comment.pollEndsAt} token={token}/> : null}{comment.media && comment.media.length > 0 && <div className={comment.media.length === 1 ? "mt-2 sm:max-w-md" : "mt-2 grid grid-cols-2 gap-2 sm:max-w-md"}>{comment.media.map(media => media.type === 'VIDEO' ? <video key={media.fileId} src={resolveMediaUrl(media.url)} controls playsInline preload="metadata" className="max-h-64 w-full rounded-xl bg-black object-contain" /> : <img key={media.fileId} src={resolveMediaUrl(media.url)} alt="Comment attachment" loading="lazy" className="max-h-64 w-full rounded-xl bg-black/20 object-cover" />)}</div>}<div className={`mt-2 flex items-center gap-1.5 text-[12px] text-white/50 ${compact ? '!mt-0.5 flex-wrap !gap-0 justify-between' : ''}`}><button data-vanta-toggle onClick={() => toggleLike(comment)} aria-label={comment.liked ? 'Unlike comment' : 'Like comment'} className={`min-h-9 rounded-full px-1 py-1 transition hover:bg-white/[0.06] ${comment.liked ? 'text-theme-accent-light' : 'hover:text-white'}`}><Heart size={compact ? 16 : 13} className="mr-1 inline" fill={comment.liked ? 'currentColor' : 'none'} />{!compact && 'Like '}{comment._count?.likes || (compact ? '' : 0)}</button><button onClick={() => { setReplyTo(comment); if (isInline) setComposerExpanded(true); else inputRef.current?.focus(); }} aria-label="Reply to comment" className={compact ? "order-first flex h-9 min-w-9 items-center gap-1" : "rounded-full px-2.5 py-1 transition hover:bg-white/[0.06] hover:text-white"}>{compact ? <><MessageCircle size={16} />{comment._count?.replies || null}</> : <><Reply size={13} className="mr-1 inline" />Reply</>}</button>{actions && <>
      <button type="button" aria-label={counts?.reposted ? 'Undo reply repost' : 'Repost reply'} aria-pressed={!!counts?.reposted}
        disabled={!!busyId} className="order-[-1] flex min-h-9 min-w-8 items-center justify-center gap-1 aria-pressed:text-theme-accent-warm"
        onClick={() => void updateAction(comment.id, 'repost', counts?.reposted)}>
        <Repeat2 size={16}/>{counts?.reposts || null}
      </button>
      <button type="button" aria-label="Reply views" className="flex min-h-9 min-w-8 items-center justify-center gap-1"
        onClick={() => { setViewId(comment.id); viewsDialog.current?.showModal(); }}>
        <ChartNoAxesColumn size={16}/>{counts?.views ?? 0}
      </button>
      <button type="button" aria-label={counts?.saved ? 'Remove reply bookmark' : 'Bookmark reply'} aria-pressed={!!counts?.saved}
        disabled={!!busyId} className="grid h-9 w-8 place-items-center aria-pressed:text-theme-accent-warm"
        onClick={() => void updateAction(comment.id, 'save', counts?.saved)}>
        <Bookmark size={16} fill={counts?.saved ? 'currentColor' : 'none'}/>
      </button>
      <button type="button" aria-label="Share reply" className="grid h-9 w-8 place-items-center" onClick={() => void shareReply(comment.id)}><Share2 size={16}/></button>
    </>}
    {!actions && <button onClick={() => setMenu(menu === comment.id ? null : comment.id)} className={compact ? "grid h-9 w-9 place-items-center" : undefined} aria-label="More comment actions"><MoreHorizontal size={15} /></button>}</div>{menu === comment.id && <div data-vanta-origin-menu className="mt-2 flex flex-wrap gap-2 rounded-xl border border-white/10 bg-white/[.04] p-2 text-[11px] text-white/70"><button onClick={() => { navigator.clipboard.writeText(comment.content); setMenu(null); toast.success('Comment copied'); }}><Copy size={12} className="mr-1 inline" />Copy</button>{comment.userId === currentUser?.id && <>{!comment.pollEndsAt && <button onClick={() => { thread.current?.close(); setEditing(comment); setText(comment.content); setMenu(null); inputRef.current?.focus(); }}><Edit3 size={12} className="mr-1 inline" />Edit</button>}<button onClick={() => { thread.current?.close(); void remove(comment); }} className="text-rose-300"><Trash2 size={12} className="mr-1 inline" />Delete</button></>}<button onClick={() => void report(comment)} className="text-amber-200"><Flag size={12} className="mr-1 inline" />Report</button></div>}{(comment._count?.replies || 0) > 0 && <div className={compact ? "mt-0" : "mt-3"}>{!expanded[comment.id] ? <button onClick={() => void loadReplies(comment)} className="text-xs font-semibold text-[#c8c8cc]">View {comment._count?.replies} {comment._count?.replies === 1 ? 'reply' : 'replies'} <ChevronDown size={13} className="inline" /></button> : <><button onClick={() => setExpanded(items => ({ ...items, [comment.id]: false }))} className="text-xs font-semibold text-[#c8c8cc]">Hide replies <ChevronUp size={13} className="inline" /></button>{replyLoading === comment.id ? <Loader2 size={14} className="ml-2 inline animate-spin" /> : comment.replies?.map(reply => <CommentRow key={reply.id} comment={reply} depth={depth + 1} />)}{replyCursors[comment.id] && <button onClick={() => void loadReplies(comment, false)} className="mt-2 text-xs text-white/50">Load more replies</button>}</>}</div>}</div></div></article>;
  };

  // Shared delete-confirmation dialog (used by both the sheet and inline modes).
  const deleteConfirmDialog = deleteConfirm && <DeleteConfirmDialog title="Delete this comment?" description="This cannot be undone. The comment will be removed permanently." confirmLabel="Delete comment" onCancel={() => setDeleteConfirm(null)} onConfirm={() => void confirmDeleteComment()} />;

  // Inline mode renders the exact same comment system (same fetch, optimistic
  // submit, replies, likes, edit/delete/report, realtime and counts) as a
  // page-flow conversation instead of a bottom sheet — used on Post / Reel
  // detail pages so comments live directly under the content.
  if (isInline) {
    return (
      <section aria-label="Comments" className="flex min-h-[320px] w-full min-w-0 flex-col pb-24">
        <header className="flex items-center px-3">
          <h2 id="comments-title" className="sr-only">Replies</h2>
          <button type="button" aria-label="Sort replies" disabled={loading || loadingMore} onClick={() => sortDialog.current?.showModal()}
            className="flex min-h-11 items-center gap-1 text-[13px] text-white/70">
            {sort === 'relevant' ? 'Relevant' : sort === 'newest' ? 'Recent' : 'Most liked'} <ChevronDown size={14}/>
          </button>
          <dialog data-vanta-origin-menu ref={sortDialog} aria-label="Sort replies" onClick={e => {
            if (e.target === e.currentTarget && e.clientY < e.currentTarget.getBoundingClientRect().top) sortDialog.current?.close();
          }} className="mx-auto mb-0 mt-auto w-full max-w-[680px] rounded-t-[26px] bg-[var(--surface)] px-5 pb-[max(16px,var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom)))] pt-2 text-white backdrop:bg-black/50">
            <div className="flex items-center justify-between border-b border-white/10">
              <h3 className="font-semibold">Sort replies</h3>
              <button type="button" aria-label="Close sort" className="grid h-12 w-10 place-items-center" onClick={() => sortDialog.current?.close()}><X size={21}/></button>
            </div>
            {(Object.keys(options) as Array<keyof typeof options>).filter(key => kind === 'post' || key !== 'relevant').map(key =>
              <label key={key} className="flex min-h-14 cursor-pointer items-center justify-between text-sm">
                {options[key]}<input type="radio" name="reply-sort" checked={sort === key} onChange={() => setSort(key)}
                  onClick={() => sortDialog.current?.close()} className="h-5 w-5 accent-[var(--active)]"/>
              </label>)}
          </dialog>
          {kind === 'post' && <PostQuotes key={postId} postId={postId} token={token} postAuthor={postAuthor} sourceText={sourceText} sourceImage={sourceImage}/>}
        </header>
        <div className="min-w-0 px-3">
          {loading ? (
            <div className="space-y-4 py-6">{[1, 2, 3].map(item => <div key={item} className="flex animate-pulse gap-3"><div className="h-9 w-9 rounded-full bg-white/10" /><div className="h-14 flex-1 rounded-lg bg-white/[.05]" /></div>)}</div>
          ) : loadError ? (
            <div className="py-10 text-center">
              <div className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-white/[0.04]"><MessageCircle size={18} className="text-white/25" /></div>
              <p className="mt-3 text-sm font-medium text-white/55">Comments could not load</p>
              <p className="mt-1 text-xs text-white/30">Check your connection and try again.</p>
              <button type="button" onClick={() => void load(true)} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.05] px-4 text-xs font-medium text-white transition hover:bg-white/[0.1]"><RefreshCw size={14} /> Retry</button>
            </div>
          ) : comments.length ? (
            <div className="divide-y divide-white/[.07]">{comments.filter(comment => !comment.linkedOnly).map(comment => <CommentRow key={comment.id} comment={comment} />)}</div>
          ) : (
            <div className="py-10 text-center">
              <div className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-white/[0.04]"><MessageCircle size={18} className="text-white/25" /></div>
              <p className="mt-3 text-sm font-medium text-white/55">{search.trim() ? 'No matching comments' : 'No replies yet'}</p>
              <p className="mt-1 text-xs text-white/30">{search.trim() ? 'Try a different search or clear the search to see all comments.' : 'Start the conversation — your thoughts belong here.'}</p>
              {search.trim() && <button type="button" onClick={() => { setSearch(''); void load(true); }} className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-white/10 bg-white/[0.05] px-3.5 text-xs font-medium text-white transition hover:bg-white/[0.1]">Clear search</button>}
            </div>
          )}
          {cursor && !loading && !loadError && !loadingMore && (
            <button type="button" onClick={() => void load(false)} className="min-h-12 w-full text-sm text-theme-accent-warm">
              Show more replies
            </button>
          )}
          {loadingMore && <Loader2 className="mx-auto my-4 animate-spin text-white/50" />}
        </div>
        <dialog ref={viewsDialog} aria-label="Views" className="mx-auto mb-0 mt-auto w-full max-w-[680px] rounded-t-[26px] bg-[var(--surface)] px-5 pb-[max(20px,var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom)))] pt-5 text-white backdrop:bg-black/50">
          <h2 className="text-xl font-bold">Views</h2>
          <p className="my-3 text-sm text-white/75">{viewCount.toLocaleString()} {viewCount === 1 ? 'view' : 'views'} · Each signed-in account counts once when it opens this reply.</p>
          <button type="button" className="min-h-11 w-full rounded-full border border-white/20 font-semibold" onClick={() => viewsDialog.current?.close()}>Dismiss</button>
        </dialog>
        <dialog ref={thread} aria-label="Reply thread" className={screen + " open:flex open:flex-col"} onClose={() => { setThreadId(''); setComments(items => items.filter(item => !item.linkedOnly)); setMenu(null); if (!text && !selectedFiles.length) setReplyTo(null); }}>
          <header className="sticky top-0 z-10 flex items-center gap-2 bg-[var(--background)]">
            <button type="button" aria-label="Back to conversation" className="grid h-12 w-12 place-items-center" onClick={() => thread.current?.close()}><ArrowLeft size={20}/></button>
            <h2 className="font-semibold">Post</h2>
          </header>
          {selected ? <>
            <div className="flex-1 px-3 pt-2">
              <button type="button" className="block w-full text-left" aria-label="View original post" onClick={() => thread.current?.close()}>
                <SourcePreview postAuthor={postAuthor} sourceText={sourceText}/>
                {sourceImage && <div className="ml-3 border-l border-white/20 pl-6 pt-2"><img alt="Original post attachment" src={sourceImage} className="max-h-[40dvh] w-full rounded-xl object-contain"/></div>}
              </button>
              <div className="ml-4 h-6 border-l border-white/20"/>
              <CommentRow comment={selected}/>
            </div>
            <button type="button" onClick={() => { setReplyTo(selected); setComposerExpanded(true); }}
              className="sticky bottom-2 mx-auto my-2 flex min-h-12 shrink-0 w-[95%] items-center gap-3 rounded-full bg-[var(--surface)] px-3 text-sm text-white/65">
              <Avatar src={currentUser?.avatar} alt={currentUser?.username || 'Your avatar'} size="xs"/>Post your reply
              <Maximize2 className="ml-auto" size={16}/>
            </button>
          </> : <p className="p-4 text-sm">Reply unavailable.</p>}
        </dialog>
        <dialog ref={editor} aria-label="Write a reply" className={screen} onCancel={() => setComposerExpanded(false)}/>
        {typeof document !== "undefined" && createPortal(<form onSubmit={submit} className={composerExpanded
          ? "vanta-comment-composer flex h-[calc(100%_-_var(--vanta-kb,0px))] min-h-0 flex-col overflow-y-auto px-3"
          : "vanta-post-composer vanta-comment-composer fixed inset-x-0 bottom-[var(--vanta-kb,0px)] z-[65] mx-auto w-full max-w-[680px] bg-[var(--background)] px-2 py-2"}>
          {composerExpanded && <>
            <header className="sticky top-0 z-10 flex min-h-14 shrink-0 items-center justify-between bg-[var(--background)]">
              <button type="button" aria-label="Collapse reply" className="grid h-11 w-10 place-items-center" onClick={() => setComposerExpanded(false)}><X size={22}/></button>
              <button type="submit" disabled={(!text.trim() && !selectedFiles.length) || submitting || mediaBusy || gifBusy}
                className="rounded-full bg-theme-accent-base px-5 py-2 text-sm font-semibold text-[#171b20] disabled:opacity-40">
                {submitting ? 'Sending…' : editing ? 'Save' : draft.time !== undefined ? 'Schedule' : 'Reply'}</button>
            </header>
            {!editing && <div className="mb-3">
              <SourcePreview postAuthor={replyTo?.user || postAuthor} sourceText={replyTo?.content ?? sourceText}
                sourceImage={replyTo ? (resolveMediaUrl(replyTo.media?.find(m => m.type === 'IMAGE')?.url || '') || undefined) : sourceImage}/>
              <div className="ml-3 border-l border-white/20 pl-6 pt-4 text-xs text-white/60">
                Replying to <span className="text-theme-accent-warm">@{replyTo?.user.username || postAuthor?.username}</span>
                {replyTo && postAuthor && replyTo.user.id !== postAuthor.id && <> and <span className="text-theme-accent-warm">@{postAuthor.username}</span></>}
              </div>
            </div>}
          </>}
          <div className="empty:hidden mb-1 flex items-center gap-2 text-[11px] text-white/50">
            {replyTo && !composerExpanded && <><span>Replying to @{replyTo.user.username}</span><button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><X size={12} /></button></>}
            {editing && <><span>Editing comment</span><button type="button" onClick={() => { setEditing(null); setText(''); }} aria-label="Cancel edit"><X size={12} /></button></>}
          </div>
          {!composerExpanded && !editing && advanced && <button type="button" onClick={() => setComposerExpanded(true)} className="min-h-9 text-sm text-theme-accent-warm">Review reply options</button>}
          <MentionSuggestions mention={mentions} className="mb-1 !max-h-[min(24dvh,140px)] rounded-xl" />
          {filePreviews.length > 0 && <div className="mb-2 flex shrink-0 gap-2 overflow-x-auto pb-1">{filePreviews.map(({ file, url }, index) => <div key={`${file.name}-${file.lastModified}-${index}`} className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-white/[.06]">{file.type.startsWith('video/') ? <video src={url} muted playsInline preload="metadata" className="h-full w-full object-cover" /> : <img src={url} alt={`Selected image ${index + 1}`} className="h-full w-full object-cover" />}<button type="button" disabled={mediaBusy || submitting} onClick={() => setSelectedFiles(items => items.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove attachment ${index + 1}`} className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/75 text-white"><X size={12} /></button></div>)}</div>}
          <div onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setTyping(false);
          }} className={composerExpanded ? "flex flex-1 flex-wrap content-between items-start gap-2" : focused
            ? "grid grid-cols-[auto_1fr_auto] items-center gap-1 rounded-[26px] bg-[var(--surface)] px-2 py-1.5"
            : "flex items-end gap-1 rounded-[26px] bg-[var(--surface)] px-2 py-1.5 focus-within:ring-1 focus-within:ring-theme-accent-base/40"}>
            {deviceAccountsEligible(currentUser ?? null) && !composerExpanded && !text && !selectedFiles.length && !editing && !replyTo
              ? <button type="button" aria-label="Switch account" onClick={openDeviceAccounts} className="grid h-10 w-9 place-items-center"><Avatar src={currentUser?.avatar} alt={currentUser?.username || 'Your avatar'} size="xs"/></button>
              : <div className="mb-1 shrink-0"><Avatar src={currentUser?.avatar} alt={currentUser?.username || 'Your avatar'} size="xs" /></div>}
            <MentionTextarea onFocus={() => { if (!composerExpanded) setTyping(true); }} surfaceClassName={composerExpanded ? "min-w-0 flex-1" : "self-center"} ref={inputRef} onClick={e => mentions.syncCaret(e.currentTarget)} onKeyUp={e => mentions.syncCaret(e.currentTarget)} rows={composerExpanded ? 5 : 1} value={text} onChange={e => { setText(e.target.value); mentions.syncCaret(e.currentTarget); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = `${Math.min(e.currentTarget.scrollHeight, 120)}px`; }} onKeyDown={e => { if (mentions.onKeyDown(e)) return; if (!composerExpanded && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }} placeholder={draft.choices ? "Ask a question" : "Post your reply"} aria-label="Add a comment" maxLength={2000} className="min-h-10 max-h-[min(30dvh,120px)] min-w-0 flex-1 resize-none overflow-y-auto rounded-2xl border-0 bg-transparent px-1 py-2.5 text-sm leading-5 text-white outline-none placeholder:text-white/55" />

            {composerExpanded && advanced && !editing && <ReplyFields postId={postId} token={token} disabled={submitting} change={changeDraft} draft={draft}/>}
            {composerExpanded && draftError && <p className="basis-full text-sm text-rose-300" role="alert">{draftError}</p>}
            {enableAttachments && !editing && <div className={composerExpanded ? "sticky bottom-0 mt-auto flex w-full min-w-0 flex-wrap items-center gap-x-1 bg-[var(--background)] pt-1 text-theme-accent-warm" : focused ? "col-span-2 col-start-1 row-start-2 flex items-center gap-2" : "contents"}>
            {composerExpanded && draft.time === undefined && <ReplyMediaStrip files={selectedFiles} disabled={submitting || gifBusy}
              onBusy={setMediaBusy} browse={() => fileInputRef.current?.click()} add={selectCommentFiles}
              remove={file => setSelectedFiles(previous => previous.filter(entry => entry !== file))}/>}
            <button type="button" disabled={draft.time !== undefined || mediaBusy || submitting || selectedFiles.length >= 4} onClick={() => fileInputRef.current?.click()} aria-label="Select images or videos" title="Select images or videos" className="btn-icon mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full  text-white/70 transition hover:bg-white/[0.08]"><ImageIcon size={19} /></button><input ref={fileInputRef} type="file" accept="image/*,video/*" multiple hidden onChange={event => selectCommentFiles(event.target.files)} />
              {draft.time === undefined && !selectedFiles.length && <button type="button" disabled={mediaBusy || submitting} aria-label="Choose a GIF" onClick={() => {
                setGifOpen(true);
                gifDialog.current?.showModal();
              }}
                className="mb-0.5 grid h-9 w-9 shrink-0 place-items-center text-white/70">
                <span className="rounded border border-current px-0.5 text-[10px] font-bold leading-4">GIF</span>
              </button>}
              <dialog ref={gifDialog} aria-label="Choose a GIF" onClose={() => {
                gifRequest.current++;
                setGifOpen(false);
                setGifBusy(false);
                setGifQuery('');
              }} className={screen + ' px-2 [&_.vanta-expression-gif-grid]:!block [&_.vanta-expression-gif-grid]:columns-2 [&_.vanta-expression-gif-grid]:gap-1 [&_.vanta-expression-media]:mb-1 [&_.vanta-expression-media]:!aspect-auto [&_.vanta-expression-media]:w-full [&_.vanta-expression-media]:break-inside-avoid [&_.vanta-expression-media]:rounded-lg [&_.vanta-expression-media_img]:!h-auto'}>
                <div className="sticky top-0 z-10 flex flex-row-reverse items-center gap-2 bg-[var(--background)] py-2">
                  <input type="search" value={gifQuery} placeholder="Search GIFs" aria-label="Search GIFs"
                    onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
                    onChange={event => setGifQuery(event.target.value)}
                    className="min-w-0 flex-1 rounded-full bg-[var(--surface)] px-4 py-2 text-base text-white" />
                  <button type="button" className="grid h-10 w-10 place-items-center" aria-label="Close GIFs" onClick={() => gifDialog.current?.close()}><ArrowLeft size={21} /></button>
                </div>
                <button type="button" disabled={gifBusy} className="min-h-10 text-sm text-theme-accent-warm" onClick={() => gifInputRef.current?.click()}>Choose from device</button>
                {gifBusy && <p role="status">Adding GIF…</p>}
                {gifOpen && <KlipyCatalog key={gifQuery.trim()} token={token} kind="gif" query={gifQuery} disabled={gifBusy}
                  fallback={<p className="py-3 text-center text-sm text-white/70">GIF search is unavailable. Choose a GIF from your device.</p>}
                  onSelect={async item => {
                    const current = ++gifRequest.current;
                    setGifBusy(true);
                    try {
                      const file = await remoteExpressionFile(token, item);
                      if (current !== gifRequest.current || !gifDialog.current?.open) return;
                      selectCommentFiles([file]);
                      gifDialog.current.close();
                    } catch {
                      if (current === gifRequest.current) {
                        setGifBusy(false);
                        toast.error('Could not add GIF');
                        gifDialog.current?.close();
                      }
                    }
                  }} />}
              </dialog>
              <input ref={gifInputRef} type="file" accept="image/gif" hidden onChange={event => {
                selectCommentFiles(event.target.files);
                gifDialog.current?.close();
                event.target.value = '';
              }} />
              {composerExpanded && kind === 'post' && <ToolButtons disabled={submitting || mediaBusy || gifBusy} change={changeDraft} draft={draft}/>}
              {composerExpanded && <span className="ml-auto text-xs tabular-nums text-white/60">{text.length} / 2000</span>}
            </div>}
            {!hideEmojiPicker && <button type="button" onClick={() => setEmojiOpen(value => !value)} aria-label="Add emoji" className="mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.045] text-white/60 transition hover:bg-white/[.08] hover:text-white"><Smile size={16} /></button>}
            {focused ? <div className="col-start-3 row-start-2 flex items-center justify-end gap-2">
              <span aria-label={text.length + ' of 2000 characters'} className="grid h-5 w-5 place-items-center rounded-full"
                style={{ background: 'conic-gradient(var(--active) ' + text.length / 20 + '%, #ffffff40 0)' }}>
                <span className="h-4 w-4 rounded-full bg-[var(--surface)]"/>
              </span>
              <button type="submit" disabled={(!text.trim() && !selectedFiles.length) || submitting || mediaBusy || gifBusy}
                className="min-h-9 rounded-full bg-theme-accent-base px-4 text-sm font-semibold text-[#171b20] disabled:opacity-40">
                {submitting ? 'Sending…' : editing ? 'Save' : draft.time !== undefined ? 'Schedule' : 'Reply'}
              </button>
            </div> : !composerExpanded && (text.trim() || selectedFiles.length || submitting) ? (
            <button type="submit" aria-label="Send comment" disabled={(!text.trim() && selectedFiles.length === 0) || submitting} className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-theme-accent-base text-[#171b20] transition-colors hover:bg-theme-accent-soft disabled:opacity-30">{submitting ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}</button>
            ) : null}
            {!composerExpanded && <button type="button" aria-label="Expand reply" onClick={() => setComposerExpanded(true)}
              className="col-start-3 row-start-1 mb-0.5 ml-auto grid h-9 w-9 shrink-0 place-items-center text-white/70"><Maximize2 size={17}/></button>}
          </div>
          {!hideEmojiPicker && emojiOpen && <div className="absolute bottom-16 right-4 grid w-64 max-w-[calc(100vw-2rem)] grid-cols-8 gap-1 rounded-lg border border-white/10 bg-[#151517] p-3 shadow-2xl">{EMOJIS.map(emoji => <button type="button" key={emoji} onClick={() => setText(value => value + emoji)} className="rounded-md p-1 text-lg hover:bg-white/10" aria-label={`Add ${emoji}`}>{emoji}</button>)}</div>}
          </form>, composerExpanded && editor.current ? editor.current : document.body)}
        {deleteConfirmDialog}
      </section>
    );
  }

  return typeof document === "undefined" ? null : createPortal(<AnimatePresence><motion.div className="fixed inset-0 z-[79] bg-black/35" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} /><motion.section role="dialog" aria-modal="true" aria-labelledby="comments-title" initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }} transition={{ duration: .22, ease: 'easeOut' }} className={kind === "reel" ? "vanta-reel-comments fixed inset-x-0 z-[80] mx-auto flex w-full max-w-[520px] flex-col overflow-hidden rounded-t-2xl border border-white/[.08] bg-[var(--background)] shadow-2xl" : "fixed inset-x-0 top-[var(--vanta-vh-offset,0px)] z-[80] mx-auto flex h-[var(--vanta-vh,100dvh)] w-full max-w-[760px] flex-col overflow-hidden bg-[var(--background)] sm:left-1/2 sm:top-[calc(var(--vanta-vh-offset,0px)+var(--vanta-vh,100dvh)/2)] sm:h-[min(calc(var(--vanta-vh,100dvh)*.86),820px)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl sm:ring-1 sm:ring-white/[0.06]"}>
    <header className="flex h-14 max-h-14 min-h-14 shrink-0 items-center justify-between gap-3 px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <h2 id="comments-title" className="min-w-0 truncate text-base font-semibold leading-none tracking-[-0.02em] text-theme-accent-bright">Comments</h2>
      </div>
      <button onClick={onClose} aria-label="Close comments" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-theme-accent-bright transition hover:bg-white/[0.06] hover:text-white"><X size={17} /></button>
    </header>
    <div className="flex shrink-0 items-center gap-2.5 border-b border-white/[0.06] bg-white/[0.012] px-4 py-3 sm:px-6">
      <span className="flex items-center gap-1 rounded-full bg-white/[0.045] p-0.5" role="group" aria-label="Comment sorting">
        <button type="button" onClick={() => setSort('top')} aria-pressed={sort === 'top'} className={cnSort(sort === 'top')}>Relevant</button>
        <button type="button" onClick={() => setSort('newest')} aria-pressed={sort === 'newest'} className={cnSort(sort === 'newest')}>Latest</button>
      </span>
      <input value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === 'Enter' && void load(true)} placeholder="Search comments" aria-label="Search comments" className="ml-auto min-w-0 w-36 rounded-xl border border-white/[0.08] bg-white/[0.025] py-2 pl-3 pr-3 text-xs text-white outline-none transition placeholder:text-white/30 focus:border-theme-accent-base/40 focus:bg-white/[0.04] sm:w-48" />
    </div>
    <div className="min-h-0 flex-1 overscroll-contain overflow-y-auto px-4 py-1 sm:px-6" onScroll={e => { const target = e.currentTarget; if (target.scrollHeight - target.scrollTop - target.clientHeight < 160 && cursor && !loadingMore) void load(false); }}>{loading ? <div className="space-y-4 py-6">{[1, 2, 3].map(item => <div key={item} className="flex animate-pulse gap-3"><div className="h-9 w-9 rounded-full bg-white/10" /><div className="h-14 flex-1 rounded-lg bg-white/[.05]" /></div>)}</div> : loadError ? <div className="px-4 py-14 text-center sm:px-5"><div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-white/[0.04]"><MessageCircle size={20} className="text-theme-accent-bright/65" /></div><p className="mt-3 text-sm font-medium text-white/55">Comments could not load</p><p className="mt-1 text-xs text-white/30">Check your connection and try again.</p><button type="button" onClick={() => void load(true)} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.05] px-4 text-xs font-medium text-white transition hover:bg-white/[0.1]"><RefreshCw size={14} /> Retry</button></div> : comments.length ? comments.filter(comment => !comment.linkedOnly).map(comment => <CommentRow key={comment.id} comment={comment} />) : <div className="px-4 py-14 text-center sm:px-5"><div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-white/[0.04]"><MessageCircle size={20} className="text-white/25" /></div><p className="mt-3 text-sm font-medium text-white/55">{search.trim() ? 'No matching comments' : 'No comments yet'}</p><p className="mt-1 text-xs text-white/30">{search.trim() ? 'Try a different search or clear the search to see all comments.' : 'Start the conversation — your thoughts belong here.'}</p>{search.trim() && <button type="button" onClick={() => { setSearch(''); void load(true); }} className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-white/10 bg-white/[0.05] px-3.5 text-xs font-medium text-white transition hover:bg-white/[0.1]">Clear search</button>}</div>}{loadingMore && <Loader2 className="mx-auto my-4 animate-spin text-white/50" />}</div>
    <form onSubmit={submit} className="vanta-comment-composer relative shrink-0 border-t border-white/[.07] bg-[var(--background)] px-3 pt-2"><MentionSuggestions mention={mentions} className="mb-2 rounded-xl" /><div className="mb-2 flex items-center gap-2 text-[11px] text-white/50">{replyTo && <><span>Replying to @{replyTo.user.username}</span><button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><X size={12} /></button></>}{editing && <><span>Editing comment</span><button type="button" onClick={() => { setEditing(null); setText(''); }} aria-label="Cancel edit"><X size={12} /></button></>}</div><div className="flex items-end gap-1.5 bg-transparent"><Avatar src={currentUser?.avatar} alt={currentUser?.username || 'Your avatar'} size="xs" /><MentionTextarea surfaceClassName="rounded-2xl bg-[var(--surface)]" ref={inputRef} onClick={e => mentions.syncCaret(e.currentTarget)} onKeyUp={e => mentions.syncCaret(e.currentTarget)} rows={1} value={text} onChange={e => { setText(e.target.value); mentions.syncCaret(e.currentTarget); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = `${Math.min(e.currentTarget.scrollHeight, 120)}px`; }} onKeyDown={e => { if (mentions.onKeyDown(e)) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); } }} placeholder="Write a comment..." aria-label="Write a comment" maxLength={2000} className="min-h-10 max-h-[120px] min-w-0 flex-1 resize-none overflow-y-auto rounded-[20px] border-0 bg-[var(--surface)] px-3.5 py-2.5 text-sm leading-5 text-white outline-none placeholder:text-white/35 focus:bg-[var(--surface)]" /><button type="button" onClick={() => setEmojiOpen(value => !value)} aria-label="Add emoji" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.045] text-white/60 transition hover:bg-white/[.08] hover:text-white"><Smile size={16} /></button><button type="button" onClick={() => setText(value => `${value}${value ? ' ' : ''}@`)} aria-label="Mention a user" className="hidden h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.045] text-white/60 transition hover:bg-white/[.08] hover:text-white sm:grid"><AtSign size={16} /></button><button type="submit" aria-label="Send comment" disabled={!text.trim() || submitting} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-theme-accent-classic text-[#1f2630] transition-colors hover:bg-theme-accent-bright disabled:opacity-30">{submitting ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}</button></div>{emojiOpen && <div className="absolute bottom-16 right-4 grid w-64 max-w-[calc(100vw-2rem)] grid-cols-8 gap-1 rounded-lg border border-white/10 bg-[#151517] p-3 shadow-2xl">{EMOJIS.map(emoji => <button type="button" key={emoji} onClick={() => setText(value => value + emoji)} className="rounded-md p-1 text-lg hover:bg-white/10" aria-label={`Add ${emoji}`}>{emoji}</button>)}</div>}</form>
  </motion.section>{deleteConfirmDialog}</AnimatePresence>, document.body);
}
