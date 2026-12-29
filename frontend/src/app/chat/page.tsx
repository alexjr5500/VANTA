'use client';


import { blockSuspendedAction } from '@/lib/suspensionActions';
import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';
import ShareLinkPopup from '@/components/ui/ShareLinkPopup';
import VantaPopup from '@/components/ui/VantaPopup';
import { savePostCollection } from '@/lib/messageShare';
import ChannelPostEngagement from '@/components/messages/ChannelPostEngagement';
import ChannelSelectionBar from '@/components/messages/ChannelSelectionBar';
import ChannelSharingPanel from '@/components/messages/ChannelSharingPanel';
import SavedChatLibrary from '@/components/messages/SavedChatLibrary';
import ChatReactionPicker from '@/components/messages/ChatReactionPicker';
import { ChannelIdentity, ChannelAction, ChannelMediaPreview } from '@/components/messages/ChannelPresentation';
import { ChannelManagementHub, ChannelSubscribers, type ChannelManagementTab } from '@/components/messages/ChannelManagement';
import SubscriberSearch from '@/components/messages/SubscriberSearch';
import ChannelMediaGallery, { type ChannelAlbumItem } from '@/components/messages/ChannelMediaGallery';
import ChatMediaTile from '@/components/messages/ChatMediaTile';

import { useEffect, useLayoutEffect, useState, useCallback, useRef, useMemo } from 'react';
import { captureChatAnchor, restoreChatAnchor, isChatNearBottom, scrollChatMessage, shouldRecordChatScroll } from '@/lib/chatScroll';
import { useChatSystemBars } from '@/lib/nativeSettings';
import { chatCallKind, formatChatMessageTime, sharesChatMessageRun } from '@/lib/chatMessagePresentation';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useAuth } from '@/context/AuthContext';
import { apiDelete, apiGet, apiPost, apiPut, apiUpload, invalidateCache } from '@/lib/apiClient';
import { ChatRefreshGate } from '@/lib/chatRefreshGate';
import { cn } from '@/lib/utils';
import {
  Bell, MessageCircle, Search, Compass, Radio, House, Clapperboard, User, Megaphone,
  Send, Paperclip, Check, CheckCheck,
  Loader2, Users, ArrowLeft, ArrowDown, X, UserPlus, Camera, BellOff, AtSign,
  Pin, Image as ImageIcon, FileText, Info, ChevronRight, Flag, Ban, Pencil, RefreshCw,
  Shield, Trash2, Crown, Globe2, Lock, UserMinus, Copy, Forward, Smile, Keyboard, MoreVertical, MapPin, BarChart3, Music2, Wallet as WalletIcon,
  Mic, Square, Phone, Video, Play, QrCode, ChevronDown, Bookmark, Share2,
} from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import ImageCropEditor from '@/components/ui/ImageCropEditor';
import PullToRefresh from '@/components/ui/PullToRefresh';
import VerificationBadge from '@/components/ui/VerificationBadge';
import { useToast } from '@/components/ui/Toast';
import { createSocket } from '@/lib/socketClient';
import type { Socket } from 'socket.io-client';
import MessageFab from '@/components/messages/MessageFab';
import { useRouter, useSearchParams } from 'next/navigation';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { useCalls } from '@/context/CallContext';
import { useChatUnread } from '@/context/ChatUnreadContext';
import { useNotifications } from '@/context/NotificationContext';
import VideoTrimModal from '@/components/video/VideoTrimModal';
import type { VideoTrimResult } from '@/components/video/VideoTrimEditor';
import { VoiceNotePlayer, VideoFullscreenPlayer } from '@/components/messages/ChatMediaPlayer';
import ChatEmojiPanel, { type ExpressionPreferences } from '@/components/messages/ChatEmojiPanel';
import DirectConversationInfo from '@/components/messages/DirectConversationInfo';
import { buildDirectArchive } from '@/lib/directChatArchive';
import { insertChatEmoji } from '@/lib/chatEmojiSearch';
import { parseKlipyReference, referenceOf, notifyKlipyShare, type RemoteExpression } from '@/lib/klipyExpressions';
import KlipyMessage from '@/components/messages/KlipyMessage';
import { chatMediaFile, isCompactChatExpression, CHAT_STICKER_PACKS, type ChatPanelMedia } from '@/lib/chatPanelMedia';
import { activeReplyFor, createReply, type ReplyState } from '@/lib/replyState';
import { hasVisibleReadReceipt, outgoingReceiptState, shouldRefreshReadReceipts } from '@/lib/messageReceipt';
import { isSecureMediaContext, mapMediaError } from '@/lib/mediaPermissions';
import { addDrafts, hasBusyDraft, readyDraftCount, removeDraft, type AttachmentDraft } from '@/lib/attachmentDrafts';
import ChannelPostEditor from '@/components/messages/ChannelPostEditor';
import ChannelLinkPreviewEditor, { ChannelLinkStrip } from '@/components/messages/ChannelLinkPreviewEditor';
import { Maximize2, Minimize2, Link2 } from 'lucide-react';
import { ChannelCaption, ChannelLinkCard, channelPreviewHref, channelPreviewMode, type ChannelPreviewMode, renderTextWithLinks } from '@/lib/linkify';
import { MentionSuggestions, useMentionSuggestions } from '@/components/social/MentionSuggestions';
import { MentionTextarea } from '@/components/social/MentionTextarea';
import { extractQuoteRef } from '@/lib/quotePost';
import QuoteEmbed from '@/components/social/QuoteEmbed';
import { friendlyError, errorMessage } from '@/lib/errors';
import type { VerificationType } from '@/types/verification';
import { nativeGalleryConnection, parseNativeGallery, type NativeRecentMedia, type NativeGalleryStatus } from '@/lib/nativeStatusGallery';
import { requestNativeLocation } from '@/lib/nativeLocation';
import PrivateCommunityInvites from '@/components/messages/PrivateCommunityInvites';

/** Public-only sharing: the API validates current visibility before returning a
 * canonical link and QR. This component never constructs private invite URLs. */
function PublicCommunityShare({ entityId, name }: { entityId: string; name: string }) {
  const { token } = useAuth();
  const [open, setOpen] = useState(false);
  return <div className="border-t border-white/[0.07]">
    <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-sm text-white/85 hover:bg-white/[0.05]">
      <QrCode size={18} className="shrink-0 text-theme-accent-classic"/><span className="flex-1">Public invite link &amp; QR code</span><ChevronRight size={16} className="text-white/35"/>
    </button>
    {open && token && <ShareLinkPopup title="Share public invite" name={name} endpoint={`/api/communities/discover/${encodeURIComponent(entityId)}?includeQr=1`} token={token} description="People must sign in and choose Join. This link does not bypass membership or privacy settings." onClose={() => setOpen(false)}/>}
  </div>;
}

const COMMUNITY_REACTIONS = ["❤️","😂","🔥","👏","👍","👎","🥰","🎉","😍","🤩","😱","😢","😡","💯","🤔","🙏","⚡","💎","🚀","🏆","👀","💔","🤣","🫶","🤝","💪","😭","😎","🤯","🫡","🕊️","🤗"] as const;
function reactionEnabled(permissions: Record<string, unknown>, index: number): boolean {
  const value = permissions[`reaction_${index}`];
  return typeof value === 'boolean' ? value : index < 5 || !COMMUNITY_REACTIONS.slice(0, 5).some((_, i) => permissions[`reaction_${i}`] === false);
}
function withReactionSelection(permissions: Record<string, unknown>, change: (index: number) => boolean): Record<string, unknown> {
  return { ...permissions, ...Object.fromEntries(COMMUNITY_REACTIONS.map((_, index) => [`reaction_${index}`, change(index)])) };
}
type CommunityChatSettings = { conversationId: string; allowedReactions: string[]; welcome: { text: string; membershipId: string } | null };

function MemberWelcomeNotice({ text, membershipId, userId }: { text: string; membershipId: string; userId: string }) {
  const key = `vanta:welcome:${userId}:${membershipId}`;
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    try { setVisible(localStorage.getItem(key) !== '1'); } catch { setVisible(true); }
  }, [key]);
  if (!visible) return null;
  return <div className="mx-3 mt-2 flex shrink-0 items-start gap-3 rounded-xl border border-theme-accent-classic/25 bg-[#151517] p-3">
    <MessageCircle size={18} className="mt-0.5 shrink-0 text-theme-accent-classic"/>
    <div className="min-w-0 flex-1"><p className="text-xs font-semibold text-theme-accent-light">Welcome from the community</p><p className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-sm text-white/85">{text}</p></div>
    <button type="button" aria-label="Dismiss welcome message" onClick={() => { try { localStorage.setItem(key, '1'); } catch {} setVisible(false); }} className="grid h-9 w-9 shrink-0 place-items-center text-white/50"><X size={17}/></button>
  </div>;
}

type CommunityInsightsData = {
  members: number;
  messagesLast7Days: number | null;
  currentMembersJoinedLast7Days: number | null;
  asOf: string;
  auditEnabled: boolean;
  channelEngagement?: { views: number; comments: number; reactions: number; joins?: { start: string; end: string; count: number }[]; topPosts: { id: string; type: string; createdAt: string; _count: { channelViews: number; channelComments: number; reactions: number } }[] } | null;
  recentActions: { id: string; label: string; actor: string | null; createdAt: string }[];
};

function CommunityInsights({ kind, entityId }: { kind: 'group' | 'channel'; entityId: string }) {
  const { token } = useAuth();
  const [data, setData] = useState<CommunityInsightsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!token) return;
    let current = true;
    setLoading(true);
    setFailed(false);
    setData(null);
    apiGet<CommunityInsightsData>(`/api/communities/manage/${kind}/${encodeURIComponent(entityId)}/insights`, token, { skipCache: true })
      .then(result => { if (current) setData(result); })
      .catch(() => { if (current) setFailed(true); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [kind, entityId, token, refresh]);
  const formatCount = (value: number | null) => value === null ? 'Unavailable' : value.toLocaleString();
  return <div className="space-y-4 pb-5">
    <div className="flex items-center justify-between gap-3"><div><h3 className="text-base font-semibold text-white">Statistics</h3><p className="mt-1 text-xs text-white/50">Current totals and the last 7 days</p></div><button type="button" aria-label="Refresh statistics" disabled={loading} onClick={() => setRefresh(value => value + 1)} className="grid h-11 w-11 place-items-center rounded-xl bg-[#151517] text-theme-accent-light disabled:opacity-50"><RefreshCw size={18} className={loading ? 'animate-spin' : ''}/></button></div>
    {loading && <p role="status" className="py-10 text-center text-sm text-white/50">Loading statistics and recent actions…</p>}
    {failed && <div role="alert" className="rounded-xl bg-[#151517] p-4 text-sm text-white/70">Statistics are unavailable.<button type="button" onClick={() => setRefresh(value => value + 1)} className="mt-3 block min-h-11 w-full rounded-lg border border-theme-accent-classic/30 text-theme-accent-light">Try again</button></div>}
    {data && <>
      <div className="grid grid-cols-2 gap-2">
        {[{ label: kind === 'group' ? 'Total members' : 'Total subscribers', value: data.members }, { label: kind === 'group' ? 'Messages · 7 days' : 'Posts · 7 days', value: data.messagesLast7Days }, { label: 'Current members joined · 7 days', value: data.currentMembersJoinedLast7Days }].map(metric => <div key={metric.label} className="min-w-0 rounded-xl border border-white/[0.08] bg-[#151517] p-4"><p className="break-words text-2xl font-semibold tabular-nums text-theme-accent-light">{formatCount(metric.value)}</p><p className="mt-1 text-xs text-white/55">{metric.label}</p></div>)}
      </div>
      {kind === 'channel' && (data.channelEngagement ? <>
        <div className="vanta-channel-panel rounded-2xl border p-4">
          <h3 className="vanta-channel-accent text-sm font-semibold">Engagement · last 7 days</h3>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">{[{name:'Post views',value:data.channelEngagement.views},{name:'Comments',value:data.channelEngagement.comments},{name:'Reactions',value:data.channelEngagement.reactions}].map(metric=><div key={metric.name} className="min-w-0"><p className="break-words text-xl font-semibold tabular-nums">{metric.value.toLocaleString()}</p><p className="vanta-channel-muted mt-1 text-xs">{metric.name}</p></div>)}</div>
          <p className="vanta-channel-muted mt-3 text-xs">Views count distinct viewer/post pairs, not unique channel reach. Comments and reactions reflect retained records.</p>
        </div>
        {data.channelEngagement.joins?.length ? <div className="vanta-channel-panel rounded-2xl border p-4">
          <h3 className="vanta-channel-accent text-sm font-semibold">Subscriber joins</h3><p className="vanta-channel-muted mt-1 text-xs">Current subscribers who joined in each of the last seven 24-hour windows.</p>
          <div className="mt-4 grid grid-cols-7 gap-1.5">{data.channelEngagement.joins.map(bucket=>{const max=Math.max(1,...(data.channelEngagement?.joins||[]).map(item=>item.count));const label=new Date(bucket.start).toLocaleDateString(undefined,{month:'short',day:'numeric'});return <div key={bucket.start} className="min-w-0 text-center" aria-label={label+': '+bucket.count+' joins'}><p className="text-xs tabular-nums">{bucket.count}</p><div className="mt-1 flex h-24 items-end justify-center rounded-lg bg-theme-accent-classic/5"><div className="w-3/4 rounded-t bg-theme-accent-classic" style={{height:(bucket.count/max*100)+'%'}}/></div><p className="vanta-channel-muted mt-1 truncate text-[10px]">{label}</p></div>;})}</div>
          <p className="vanta-channel-muted mt-3 text-xs">Excludes departed members; this is not historical net subscriber growth.</p>
        </div>:null}
        <div className="vanta-channel-panel rounded-2xl border p-4">
          <h3 className="vanta-channel-accent text-sm font-semibold">Most viewed recent posts</h3><p className="vanta-channel-muted mt-1 text-xs">Posts published in the last 7 days, ranked by recorded views.</p>
          {data.channelEngagement.topPosts.length===0?<p className="vanta-channel-muted mt-4 text-sm">No recent posts.</p>:<div className="mt-3 space-y-4">{data.channelEngagement.topPosts.map((post,index)=>{const max=Math.max(1,...data.channelEngagement!.topPosts.map(item=>item._count.channelViews));return <div key={post.id}><div className="flex items-center justify-between gap-2 text-xs"><span className="min-w-0 break-words">{index+1}. {post.type.toLowerCase()} · {new Date(post.createdAt).toLocaleDateString()}</span><strong className="shrink-0 tabular-nums">{post._count.channelViews.toLocaleString()} views</strong></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-theme-accent-classic/10"><div className="h-full rounded-full bg-theme-accent-classic" style={{width:(post._count.channelViews/max*100)+'%'}}/></div><p className="vanta-channel-muted mt-1 text-xs">{post._count.channelComments} comments · {post._count.reactions} reactions</p></div>;})}</div>}
        </div>
      </> : <p className="vanta-channel-muted text-sm">Engagement details are unavailable.</p>)}
      <p className="text-xs text-white/45">Updated {new Date(data.asOf).toLocaleString()}. Join counts exclude people who have since left.</p>
      <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517]">
        <div className="border-b border-white/[0.08] p-4"><h3 className="text-sm font-semibold text-theme-accent-light">Recent actions</h3><p className="mt-1 text-xs text-white/50">Up to 50 recorded management actions in the last 30 days.</p></div>
        {!data.auditEnabled ? <p className="p-4 text-sm text-white/50">Audit logging is disabled.</p> : !data.recentActions.length ? <p className="p-4 text-sm text-white/50">No recorded actions in this period.</p> : <div className="divide-y divide-white/[0.07]">{data.recentActions.map(action => <div key={action.id} className="flex gap-3 p-4"><Shield size={16} className="mt-0.5 shrink-0 text-theme-accent-classic"/><div className="min-w-0 flex-1"><p className="text-sm text-white/85">{action.label}</p><p className="mt-1 break-words text-xs text-white/50">{action.actor ? `@${action.actor} · ` : ''}{new Date(action.createdAt).toLocaleString()}</p></div></div>)}</div>}
      </div>
    </>}
  </div>;
}

interface Conversation {
  id: string;
  type: 'direct' | 'group' | 'channel';
  name: string;
  avatar?: string;
  lastMessage?: {
    text: string;
    sender: string;
    timestamp: string;
    read: boolean;
    senderId?: string;
    isOwn?: boolean;
    type?: string;
    hasAttachments?: boolean;
  };
  unread: number;
  online: boolean;
  username?: string;
  verified?: boolean;
  verificationType?: VerificationType | null;
  lastSeen?: string;
  partnerId?: string;
  nextCursor?: string | null;
  pinned?: boolean;
  muted?: boolean;
  memberCount?: number;
  onlineMemberCount?: number;
  currentRole?: string;
  channelCanModerateDelete?: boolean;
  channelCanPublish?: boolean;
  visibility?: string;
  channelCommentsEnabled?: boolean;
  entityId?: string;
  description?: string;
  handle?: string;
  participants?: any[];
}

interface Message {
  id: string;
  text: string;
  type?: string;
  channelLinkPreview?: ChannelPreviewMode | null;
  forwarded?: boolean;
  legacyPoll?: { question: string; options: string[]; imageUrl?: string | null } | null;
  pollVotes?: Array<{ userId: string; optionIndex: number }>;
  sender: { id: string; username: string; avatar?: string; verified?: boolean; fullName?: string; };
  timestamp: string;
  read: boolean;
  isOwn: boolean;
  content?: string;
  senderId?: string;
  conversationId?: string;
  createdAt?: string;
  reads?: Array<{ userId: string }>;
  attachments?: Array<{ id?: string; fileId?: string; url: string; fileType: string; fileName?: string; fileSize?: number }>;
  editedAt?: string | null;
  deletedAt?: string | null;
  pending?: boolean;
  uploading?: boolean;
  uploadProgress?: number;
  failed?: boolean;
  pinnedAt?: string | null;
  reactions?: Array<{ id: string; reaction: string; userId: string }>;
  _count?: { channelViews: number; channelComments: number };
  replyTo?: any;
  // Story reply — private message referencing a Story (snapshot fields keep the
  // reference readable after the Story expires).
  storyReplyStoryId?: string | null;
  storyReplyMediaUrl?: string | null;
  storyReplyCaption?: string | null;
  storyReplyAuthor?: string | null;
}

const attachmentTextPattern = /^(?:https?:\/\/|www\.|\/?(?:storage|uploads?)\/|[^\s/]+\.(?:jpe?g|png|gif|webp|avif|mp4|webm|mov)(?:\?.*)?$)/i;
const imagePathPattern = /\.(?:jpe?g|png|gif|webp|avif)(?:\?.*)?$/i;
const videoPathPattern = /\.(?:mp4|webm|mov)(?:\?.*)?$/i;

const normalizeAttachmentType = (value: unknown, url: string): string => {
  const type = typeof value === 'string' ? value.toUpperCase() : '';
  if (type === 'IMAGE' || type.startsWith('IMAGE/')) return 'IMAGE';
  if (type === 'VIDEO' || type.startsWith('VIDEO/')) return 'VIDEO';
  if (type === 'AUDIO' || type.startsWith('AUDIO/')) return 'AUDIO';
  if (imagePathPattern.test(url)) return 'IMAGE';
  if (videoPathPattern.test(url)) return 'VIDEO';
  return type || 'FILE';
};

const normalizeMessageRecord = (msg: any, currentUserId?: string): Message => {
  const content = msg.content ?? msg.text ?? '';
  // Older CONTACT shares were persisted as TEXT in some environments. Recover
  // the structured profile card from its JSON payload instead of rendering the
  // serialized object as a chat bubble. Require multiple profile-specific fields
  // so ordinary JSON messages are not misclassified.
  let legacyContact = false;
  if (typeof content === 'string' && (!msg.type || ['TEXT', 'CONTACT'].includes(String(msg.type).toUpperCase()))) {
    try {
      const parsed = JSON.parse(content);
      legacyContact = Boolean(
        parsed && typeof parsed === 'object' && !Array.isArray(parsed) &&
        typeof parsed.username === 'string' && parsed.username.trim() &&
        (typeof parsed.userId === 'string' || typeof parsed.fullName === 'string' ||
          typeof parsed.avatarUrl === 'string' || typeof parsed.bannerUrl === 'string' ||
          (parsed.counts && typeof parsed.counts === 'object'))
      );
    } catch { /* ordinary text */ }
  }
  let legacyPoll: { question: string; options: string[]; imageUrl?: string | null } | null = null;
  let pollVotes: Array<{ userId: string; optionIndex: number }> = [];
  let pollPayload = false;
  if (typeof content === 'string' && (msg.type == null || ['TEXT', 'POLL'].includes(String(msg.type).toUpperCase()))) {
    try {
      const parsed = JSON.parse(content);
      pollPayload = Boolean(parsed && typeof parsed === 'object' && ('question' in parsed || 'options' in parsed));
      if (parsed && typeof parsed.question === 'string' && parsed.question.trim() && Array.isArray(parsed.options) && parsed.options.length >= 2 && parsed.options.length <= 10 && parsed.options.every((option: unknown) => typeof option === 'string' && option.trim())) {
        legacyPoll = { question: parsed.question.trim(), options: parsed.options.map((option: string) => option.trim()), imageUrl: typeof parsed.imageUrl === 'string' ? resolveMediaUrl(parsed.imageUrl) : null };
        pollVotes = Array.isArray(parsed.votes) ? parsed.votes.filter((vote: any) => vote && typeof vote.userId === 'string' && Number.isInteger(vote.optionIndex) && vote.optionIndex >= 0 && vote.optionIndex < parsed.options.length) : [];
      }
    } catch { /* ordinary text */ }
  }
  const safeLegacyPoll = legacyPoll ?? ((pollPayload || msg.type === 'POLL') ? { question: 'Poll', options: [] as string[] } : null);
  const attachments = (msg.attachments ?? []).map((attachment: any) => {
    const source = attachment.url ?? attachment.mediaUrl ?? attachment.path ?? attachment.fileName;
    return {
      ...attachment,
      url: resolveMediaUrl(source),
      fileType: normalizeAttachmentType(attachment.fileType ?? attachment.mimeType ?? attachment.type, String(source || '')),
    };
  });

  // Before Attachment rows existed, image messages stored the upload filename
  // in Message.content. Keep those messages usable without exposing that name.
  const messageType = typeof msg.type === 'string' ? msg.type.toUpperCase() : '';
  if (!attachments.length && messageType === 'IMAGE' && attachmentTextPattern.test(content)) {
    attachments.push({
      url: resolveMediaUrl(content),
      fileType: 'IMAGE',
      fileName: String(content).split('/').pop(),
    });
  }

  return {
    ...msg,
    ...(safeLegacyPoll ? { type: 'POLL', legacyPoll: safeLegacyPoll, text: '' } : (legacyContact ? { type: 'CONTACT' } : (pollPayload || msg.type === 'POLL' || msg.type === 'WALLET' ? { text: '' } : {}))),
    id: msg.id,
    text: messageType === 'KLIPY' ? 'KLIPY expression' : (safeLegacyPoll || pollPayload || msg.type === 'POLL' || msg.type === 'WALLET') ? '' : content,
    sender: msg.sender ?? { id: msg.senderId, username: 'User' },
    senderId: msg.senderId ?? msg.sender?.id,
    conversationId: msg.conversationId,
    timestamp: msg.createdAt ?? msg.timestamp,
    createdAt: msg.createdAt ?? msg.timestamp,
    read: hasVisibleReadReceipt(msg, currentUserId),
    isOwn: (msg.senderId ?? msg.sender?.id) === currentUserId,
    attachments,
    reactions: msg.reactions ?? [],
    pollVotes,
    replyTo: msg.replyTo,
  };
};

const conversationPreviewText = (value: unknown, type?: string): string => {
  const raw = typeof value === 'string' ? value : '';
  if (type === 'KLIPY') return parseKlipyReference(raw)?.kind === 'sticker' ? 'KLIPY sticker' : 'KLIPY GIF';
  if (String(type || '').toUpperCase() === 'POLL') {
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed?.question === 'string' && parsed.question.trim() ? `Sent a poll: ${parsed.question.trim()}` : 'Sent a poll';
    } catch { return 'Sent a poll'; }
  }
  if (String(type || '').toUpperCase() === 'CONTACT' || (raw.trim().startsWith('{') && raw.includes('"username"'))) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && typeof parsed.username === 'string' && parsed.username.trim()) return 'Contact card · @' + parsed.username.trim();
      return 'Shared a contact';
    } catch { return 'Shared a contact'; }
  }
  return raw;
};

// VANTA post/reel links in a message render as a rich preview card instead of a raw URL.
const chatQuoteOf = (message: Message) => {
  if (message.deletedAt || typeof window === 'undefined') return null;
  return extractQuoteRef(visibleMessageText(message), window.location.host);
};

// Direct links to uploaded images, videos or documents render an inline attachment preview.
const chatMediaLinksOf = (text: string): { url: string; kind: 'image' | 'video' | 'file'; name: string }[] => {
  const out: { url: string; kind: 'image' | 'video' | 'file'; name: string }[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const url = match[0].replace(/[.,)]+$/, '');
    const path = url.split(/[?#]/)[0];
    const filename = path.split('/').pop() || 'File';
    let name = filename;
    try { name = decodeURIComponent(filename); } catch { /* Keep malformed URL text instead of crashing chat rendering. */ }
    const kind = /\.(png|jpe?g|gif|webp|avif)$/i.test(path) ? 'image' : /\.(mp4|webm|mov|m4v)$/i.test(path) ? 'video' : /\.(pdf|docx?|xlsx?|pptx?|txt|zip|csv)$/i.test(path) ? 'file' : null;
    if (kind && !out.some(item => item.url === url)) out.push({ url, kind, name });
  }
  return out.slice(0, 3);
};

const visibleMessageText = (message: Message): string => {
  if (!message.attachments?.some(attachment => attachment.fileType === 'IMAGE')) return message.text;
  const text = message.text.trim();
  if (!text) return '';
  const image = message.attachments.find(attachment => attachment.fileType === 'IMAGE');
  const candidates = [image?.fileName, image?.url].filter(Boolean).map(value => String(value).split('/').pop());
  return candidates.includes(text) || attachmentTextPattern.test(text) ? '' : message.text;
};

// ============================================================================
// RESPONSIVE MEDIA GALLERY GRID
//
// Used by BOTH the composer draft preview and the sent/received message bubbles
// so every place renders a multi-attachment group with the same Instagram-style
// responsive gallery rules:
//   1 attachment → full-size single tile
//   2 attachments → 2 equal columns
//   3 attachments → first large on the left, 2 & 3 stacked on the right
//   4 attachments → 2×2 grid
//   5+ attachments → polished multi-item grid with remaining-count overlay
//
// Only IMAGE / VIDEO tiles go in the grid (they share one object-fit:cover tile).
// FILE / AUDIO attachments keep their dedicated document/audio cards rendered
// adjacent to (not inside) the grid.
// ============================================================================

/** Versatile attachment shape shared by drafts and persisted messages. */
type GridAttachment = {
  id?: string;
  url?: string;
  previewUrl?: string;
  fileType: string;
  fileName?: string;
  fileSize?: number;
};

const GRID_MAX_VISIBLE = 5;

/** Aspect ratio of the whole grid container so `auto-rows-fr` yields even cells. */
function gridAspectClass(count: number): string {
  if (count === 1) return 'aspect-[4/3]';
  if (count === 2) return 'aspect-[2/1]';
  if (count === 3 || count === 4) return 'aspect-square';
  return 'aspect-[3/2]';
}

/** Grid template columns/rows per count; every row shares height via auto-rows-fr. */
function gridColumnsClass(count: number): string {
  if (count === 1) return 'grid-cols-1';
  if (count === 2) return 'grid-cols-2 grid-rows-1 auto-rows-fr';
  if (count === 3) return 'grid-cols-2 grid-rows-2 auto-rows-fr';
  if (count === 4) return 'grid-cols-2 grid-rows-2 auto-rows-fr';
  return 'grid-cols-3 grid-rows-2 auto-rows-fr';
}

/** Per-tile placement classes (the 3-item "featured left" layout is custom). */
function gridTileClass(count: number, index: number): string {
  if (count === 3) return index === 0 ? 'col-span-1 row-span-2' : 'col-span-1 row-span-1';
  return '';
}

/** Compact relative timestamp used in chat list and message metadata. */
const formatRelativeChatTime = (value?: string | Date | null): string => {
  if (!value) return '';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return seconds <= 5 ? 'now' : `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.floor(days / 365)}y`;
};

const formatVoiceTime = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const safe = Math.floor(seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

/** Human-readable presence timestamps that remain unambiguous after several days. */
const formatRelativePresenceTime = (value?: string | Date | null): string => {
  if (!value) return 'recently';
  const date = new Date(value);
  const timestamp = date.getTime();
  if (!Number.isFinite(timestamp)) return 'recently';
  const elapsed = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
};

export default function MessagesPage() {
  const reduceMotion = useReducedMotion();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { token, user } = useAuth();
  const { showToast } = useToast();
  const { setChatUnread } = useChatUnread();
  const { unreadCount: notificationUnread } = useNotifications();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversation, setActiveConversation] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [channelViewCounts,setChannelViewCounts]=useState<Record<string,number>>({});
  const viewedPosts=useRef(new Set<string>());
  const [messageLoad, setMessageLoad] = useState<{id: string; state: 'loading' | 'ready' | 'error'} | null>(null);
  const messageLoadRequest = useRef(0);
  const historyAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { historyAbortRef.current?.abort(); }, [token]);
  const [messageInput, setMessageInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showMobileList, setShowMobileList] = useState(true);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newMessageOpen, setNewMessageOpen] = useState(false);
  const [createStep, setCreateStep] = useState<'details' | 'settings' | 'people'>('details');
  const createBackRef = useRef<() => void>(() => undefined);
  const [photoCrop, setPhotoCrop] = useState<{ kind: 'create' | 'edit'; file: File; entityId?: string; conversationId?: string } | null>(null);
  const [creatorFollowers, setCreatorFollowers] = useState<any[]>([]);
  const [followersLoading, setFollowersLoading] = useState(false);
  const [autoDeleteSeconds, setAutoDeleteSeconds] = useState(0);
  const [customDeleteDays, setCustomDeleteDays] = useState('2');
  const [autoDeleteMenuOpen, setAutoDeleteMenuOpen] = useState(false);
  const autoDeleteAnchorRef = useRef<HTMLDivElement>(null);
  const autoDeleteTriggerRef = useRef<HTMLButtonElement>(null);
  const autoDeleteMenuRef = useRef<HTMLDivElement>(null);
  const [autoDeleteMenuPosition, setAutoDeleteMenuPosition] = useState({ above: false, maxHeight: 240 });
  const autoDeleteOptions = [
    { value: '0', label: 'Off' },
    { value: '86400', label: '1 day' },
    { value: '604800', label: '1 week' },
    { value: '2592000', label: '1 month' },
    { value: 'custom', label: 'Custom time' },
  ];
  const autoDeleteValue = [0, 86400, 604800, 2592000].includes(autoDeleteSeconds) ? String(autoDeleteSeconds) : 'custom';

  useLayoutEffect(() => {
    if (!autoDeleteMenuOpen) return;
    const anchor = autoDeleteAnchorRef.current;
    if (!anchor) return;
    const scrollArea = anchor.closest('.vanta-chat-create-surface > div.flex-1');
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const bounds = scrollArea?.getBoundingClientRect();
      const viewportTop = window.visualViewport?.offsetTop ?? 0;
      const viewportBottom = viewportTop + (window.visualViewport?.height ?? window.innerHeight);
      const top = Math.max(bounds?.top ?? 0, viewportTop);
      const bottom = Math.min(bounds?.bottom ?? window.innerHeight, viewportBottom);
      const below = bottom - rect.bottom - 8;
      const above = rect.top - top - 8;
      const placeAbove = below < 224 && above > below;
      setAutoDeleteMenuPosition({ above: placeAbove, maxHeight: Math.max(0, Math.min(240, placeAbove ? above : below)) });
    };
    position();
    const onOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.contains(event.target)) setAutoDeleteMenuOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    scrollArea?.addEventListener('scroll', position, { passive: true });
    window.addEventListener('resize', position);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      scrollArea?.removeEventListener('scroll', position);
      window.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
    };
  }, [autoDeleteMenuOpen]);

  useEffect(() => {
    if (autoDeleteMenuOpen) autoDeleteMenuRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }, [autoDeleteMenuOpen]);

  useEffect(() => {
    if (!createModalOpen || createStep !== 'details') setAutoDeleteMenuOpen(false);
  }, [createModalOpen, createStep]);
  const [createType, setCreateType] = useState<'group' | 'channel' | null>(null);
  // Polls are stored as typed chat messages with server-validated vote payloads.
  const [pollDraft, setPollDraft] = useState<{ question: string; options: string[]; allowMultiple: boolean; imageFile?: File | null } | null>(null);
  const [pollImagePreviewUrl, setPollImagePreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!pollDraft?.imageFile) { setPollImagePreviewUrl(null); return; }
    const previewUrl = URL.createObjectURL(pollDraft.imageFile);
    setPollImagePreviewUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [pollDraft?.imageFile]);
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [contactResults, setContactResults] = useState<any[]>([]);
  const [contactSearching, setContactSearching] = useState(false);
  const [contactSearchError, setContactSearchError] = useState<string | null>(null);
  const contactSearchSequenceRef = useRef(0);
  const contactSendInFlightRef = useRef(false);
  const [specialSending, setSpecialSending] = useState(false);
  const specialSendLockRef = useRef(false);
  const pollSubmitLockRef = useRef(false);
  const [pollSubmitting, setPollSubmitting] = useState(false);
  const musicInputRef = useRef<HTMLInputElement>(null);
  const [createName, setCreateName] = useState('');
  const [createDescription, setCreateDescription] = useState('');
  const [createHandle, setCreateHandle] = useState('');
  const [createVisibility, setCreateVisibility] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC');
  const [createAvatar, setCreateAvatar] = useState<string | null>(null);
  const [createAvatarFileId, setCreateAvatarFileId] = useState<string | null>(null);
  const [createAvatarError, setCreateAvatarError] = useState<string | null>(null);
  const [createValidationError, setCreateValidationError] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberSearchResults, setMemberSearchResults] = useState<any[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<any[]>([]);
  const [isCreatingEntity, setIsCreatingEntity] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesViewportRef = useRef<HTMLDivElement>(null);
  const messagesContentRef = useRef<HTMLDivElement>(null);
  const prependAnchorRef = useRef<{ conversationId: string; anchor: NonNullable<ReturnType<typeof captureChatAnchor>> } | null>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const mentions = useMentionSuggestions({ value: messageInput, onChange: setMessageInput, token, inputRef: messageInputRef });
  const previousLastMessageIdRef = useRef<string | null>(null);
// Separates the one-time "open at latest unread / bottom" anchor from the
// live "only auto-scroll when already near the bottom" behaviour.
const initialScrollDoneRef = useRef(false);
const wasNearBottomRef = useRef(true);
const [firstUnreadId, setFirstUnreadId] = useState<string | null>(null);
const [pendingNewMessage, setPendingNewMessage] = useState(false);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const directScrollGeometryRef = useRef<{ viewport: HTMLElement; height: number; content: number; top: number; anchor: ReturnType<typeof captureChatAnchor> } | null>(null);
  const directConversation = conversations.some(c => c.id === activeConversation && c.type === 'direct');

  const avatarInputRef = useRef<HTMLInputElement>(null);
  // Source of truth for the temporary create-modal image so cleanup (cancel /
  // create success / failure) always targets the correct server file.
  const createAvatarFileIdRef = useRef<string | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  // Native document/file picker — multi-select documents for the composer.
  const fileInputRef = useRef<HTMLInputElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const activeConversationRef = useRef<string | null>(null);
  const entityInfoRequestRef = useRef(0);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingActiveRef = useRef(false);
  const typingRenewRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const typingExpiryRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingBlobRef = useRef<Blob | null>(null);
  const recordingStartedAtRef = useRef(0);
  const recordingDurationRef = useRef(0);
  const recordingTickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingGenerationRef = useRef(0);
  const recordingOwnerRef = useRef<string | null>(null);
  const recordingStartingRef = useRef(false);
  const recordingSendingRef = useRef(false);
  const swipeStartRef = useRef<{ id: string; x: number; y: number; offset: number } | null>(null);
  const swipeOffsetRef = useRef(0);
  const [newChatSearch, setNewChatSearch] = useState('');
  const [newChatResults, setNewChatResults] = useState<any[]>([]);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const [attachmentDrafts, setAttachmentDrafts] = useState<AttachmentDraft[]>([]);
  // An unsent attachment belongs to the conversation where it was picked.
  // Never let expression media (or another draft) carry over to a new recipient.
  const draftConversationRef = useRef(activeConversation);
  useLayoutEffect(() => {
    if (draftConversationRef.current === activeConversation) return;
    draftConversationRef.current = activeConversation;
    if (!attachmentDrafts.length) return;
    attachmentDrafts.forEach(draft => URL.revokeObjectURL(draft.previewUrl));
    setAttachmentDrafts([]);
  }, [activeConversation, attachmentDrafts]);
  // Gallery-first chat attachment sheet. Native Android MediaStore is read-only;
  // the OS picker remains the fallback outside the VANTA Android app.
  const [showAttachmentSheet, setShowAttachmentSheet] = useState(false);
  const [channelEditorOpen, setChannelEditorOpen] = useState(false);
  const [channelPreviewEditorOpen, setChannelPreviewEditorOpen] = useState(false);
  const [channelGalleryExpanded, setChannelGalleryExpanded] = useState(false);
  const [channelPreview, setChannelPreview] = useState<ChannelPreviewMode>('below-large');
  const [channelSelectedMedia, setChannelSelectedMedia] = useState<Record<string, string>>({});
  const channelPickLock = useRef(false);
  useEffect(() => { setChannelEditorOpen(false); setChannelPreviewEditorOpen(false); setChannelGalleryExpanded(false); setChannelPreview('below-large'); setChannelSelectedMedia({}); }, [activeConversation, user?.id]);
  useEffect(() => { if (!showAttachmentSheet) setChannelGalleryExpanded(false); }, [showAttachmentSheet]);
  const [recentChatMedia, setRecentChatMedia] = useState<NativeRecentMedia[]>([]);
  const [chatGalleryStatus, setChatGalleryStatus] = useState<NativeGalleryStatus>('unavailable');
  const [chatPickingMediaId, setChatPickingMediaId] = useState<string | null>(null);
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const expressionSendingRef = useRef(false);
  const [expressionSending, setExpressionSending] = useState(false);
  const [expressionPreferences, setExpressionPreferences] = useState<ExpressionPreferences>({ recentEmoji: [], recentMedia: [], enabledPacks: CHAT_STICKER_PACKS.map(pack => pack.id) });
  const emojiCaretRef = useRef<{ start: number; end: number } | null>(null);
  useLayoutEffect(() => {
    if (!composerEmojiOpen || !messageInputRef.current) return;
    const input = messageInputRef.current;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 100)}px`;
    const caret = emojiCaretRef.current;
    if (caret) input.setSelectionRange(caret.start, caret.end);
  }, [composerEmojiOpen, messageInput]);
  useEffect(() => {
    if (!showAttachmentSheet) return;
    const refresh = () => {
      const connection = nativeGalleryConnection();
      if (!connection) { setChatGalleryStatus('unavailable'); setRecentChatMedia([]); return; }
      try {
        const result = parseNativeGallery(connection.bridge.listRecent(connection.nonce), window.location.origin, connection.nonce);
        setChatGalleryStatus(result.status);
        setRecentChatMedia(result.items);
      } catch {
        setChatGalleryStatus('error');
        setRecentChatMedia([]);
      }
    };
    refresh();
    window.addEventListener('vanta-native-gallery-ready', refresh);
    window.addEventListener('vanta-native-gallery-changed', refresh);
    return () => {
      window.removeEventListener('vanta-native-gallery-ready', refresh);
      window.removeEventListener('vanta-native-gallery-changed', refresh);
    };
  }, [showAttachmentSheet]);

  const uploadAbortRef = useRef<AbortController | null>(null);
  // Retains local files + preview URLs for in-chat media messages that are
  // still uploading (or failed), so a retry can re-upload the same files.
  const pendingMediaRef = useRef<Record<string, { file: File; fileType: 'IMAGE' | 'VIDEO' | 'FILE'; fileName: string; previewUrl: string }[]>>({});
  const [trimVideoFile, setTrimVideoFile] = useState<File | null>(null);
  const [editEntityOpen, setEditEntityOpen] = useState(false);
  const [communityChatSettings, setCommunityChatSettings] = useState<CommunityChatSettings | null>(null);
  const [reactionPickerMessageId, setReactionPickerMessageId] = useState<string | null>(null);
  const [permissionDraft, setPermissionDraft] = useState<Record<string, unknown>>({});
  const [editEntityId, setEditEntityId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editAvatar, setEditAvatar] = useState<string | null>(null);
  const [editVisibility, setEditVisibility] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC');
  const [editHandle, setEditHandle] = useState('');
  const [managedEntity, setManagedEntity] = useState<any>(null);
  const [channelSubscriberDetailOpen, setChannelSubscriberDetailOpen] = useState(false);
  const [managementSearch, setManagementSearch] = useState('');
  const [managementResults, setManagementResults] = useState<any[]>([]);
  const managementSearchRequestRef = useRef(0);
  const [managementBusy, setManagementBusy] = useState<string | null>(null);
  const [memberAction, setMemberAction] = useState<{userId: string; username: string; conversationId: string; requestId: number; role: 'REMOVE' | 'MEMBER' | 'ADMIN' | 'MODERATOR'} | null>(null);
  const [ownershipConfirm, setOwnershipConfirm] = useState<any | null>(null);
  const [ownershipAcknowledged, setOwnershipAcknowledged] = useState(false);
  const [isSavingEntity, setIsSavingEntity] = useState(false);
  const entitySaveInFlightRef = useRef(false);
  const editAvatarInputRef = useRef<HTMLInputElement>(null);
  const [typingUserId, setTypingUserId] = useState<string | null>(null);
  const [typingByConversation, setTypingByConversation] = useState<Record<string, boolean>>({});
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'ready' | 'uploading'>('idle');
  const [recordingDuration, setRecordingDuration] = useState(0);
  const recordingPreviewUrlRef = useRef<string | null>(null);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [swipeOffset, setSwipeOffset] = useState<{ id: string; offset: number } | null>(null);
  const [messageCursor, setMessageCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [conversationCursor, setConversationCursor] = useState<string | null>(null);
  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(() => new Set());
  const [sharePanelIds, setSharePanelIds] = useState<string[]>([]);
  const [sharePanelMode, setSharePanelMode] = useState<'share' | 'forward' | 'summary' | 'ask'>('forward');
  const collectionBusyRef = useRef(false);
  const [sharePanelBusy, setSharePanelBusy] = useState(false);
  const [savedChatOpen, setSavedChatOpen] = useState(false);
  useEffect(() => { setSharePanelIds([]); setSharePanelBusy(false); setSavedChatOpen(false); }, [token, user?.id]);
  const [selectedConversationIds, setSelectedConversationIds] = useState<Set<string>>(() => new Set());
  const [deleteConfirmMessage, setDeleteConfirmMessage] = useState<Message | null>(null);
  const [deleteSelectedConfirmOpen, setDeleteSelectedConfirmOpen] = useState(false);
  const [deleteForEveryone, setDeleteForEveryone] = useState(false);
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const [replyingTo, setReplyingTo] = useState<ReplyState<Message> | null>(null);
  // Only a reply bound to the currently-open conversation may be shown/submitted.
  // If the stored conversation does not match the active one, treat it as absent.
  const activeReply: Message | null = activeReplyFor(replyingTo, activeConversation);
  const [filter, setFilter] = useState<'all' | 'direct' | 'group' | 'channel' | 'unread'>('all');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [directMenuOpen, setDirectMenuOpen] = useState(false);
  const [blockConfirmOpen, setBlockConfirmOpen] = useState(false);
  const [memberBrowserOpen, setMemberBrowserOpen] = useState(false);
  const [entityProfileTab, setEntityProfileTab] = useState<'people' | 'media' | 'files' | 'links'>('people');
  const [entitySettingsTab, setEntitySettingsTab] = useState<ChannelManagementTab | 'hub'>('info');
  const [managementMemberFilter, setManagementMemberFilter] = useState<'all' | 'admins'>('all');
  const [memberBrowserQuery, setMemberBrowserQuery] = useState('');
  const [memberBrowserLimit, setMemberBrowserLimit] = useState(50);
  const [profileMediaLimit, setProfileMediaLimit] = useState(24);
  const [isLoadingEntityInfo, setIsLoadingEntityInfo] = useState(false);
  // Unified Call button: opens the Voice/Video call-type menu. The menu closes
  // on selection, when the user taps outside, on back navigation, and the
  // moment a call starts (the in-call overlay takes over).
  const [callMenuOpen, setCallMenuOpen] = useState(false);
  const directHeaderActionsRef = useRef<HTMLDivElement>(null);
  const callMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const directMenuTriggerRef = useRef<HTMLButtonElement>(null);
  // Anchored disclosures close without a dimming or click-capturing overlay.
  useEffect(() => {
    if (!callMenuOpen && !directMenuOpen) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && directHeaderActionsRef.current?.contains(event.target)) return;
      setCallMenuOpen(false);
      setDirectMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      (callMenuOpen ? callMenuTriggerRef : directMenuTriggerRef).current?.focus({ preventScroll: true });
      setCallMenuOpen(false);
      setDirectMenuOpen(false);
    };
    const focusOutside = (event: FocusEvent) => {
      if (event.target instanceof Node && directHeaderActionsRef.current?.contains(event.target)) return;
      setCallMenuOpen(false);
      setDirectMenuOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', focusOutside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', focusOutside);
      document.removeEventListener('keydown', escape);
    };
  }, [callMenuOpen, directMenuOpen]);
  const [messageSearchResults, setMessageSearchResults] = useState<Message[]>([]);
  const [searchingMessages, setSearchingMessages] = useState(false);
  const [messageSearchOpen, setMessageSearchOpen] = useState(false);
  const [messageSearchQuery, setMessageSearchQuery] = useState('');
  const [messageSearchOutcome, setMessageSearchOutcome] = useState<'idle' | 'done' | 'error'>('idle');
  const messageSearchAbortRef = useRef<AbortController | null>(null);
  const clearMessageSearch = useCallback(() => {
    messageSearchAbortRef.current?.abort();
    messageSearchAbortRef.current = null;
    setSearchingMessages(false);
    setMessageSearchResults([]);
    setMessageSearchOutcome('idle');
  }, []);
  const closeMessageSearch = useCallback(() => {
    clearMessageSearch();
    setMessageSearchQuery('');
    setMessageSearchOpen(false);
  }, [clearMessageSearch]);
  const openMessageSearch = () => {
    clearMessageSearch();
    setMessageSearchQuery('');
    setComposerEmojiOpen(false);
    setMessageSearchOpen(true);
  };
  useEffect(() => () => { messageSearchAbortRef.current?.abort(); }, [token]);
  const [mediaViewer, setMediaViewer] = useState<(ChannelAlbumItem & { album?: ChannelAlbumItem[]; initialIndex?: number; caption?: string }) | null>(null);
  const [leaveDialog, setLeaveDialog] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);

  const newChatSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const newChatSearchRequestRef = useRef(0);
  const [newChatSearching, setNewChatSearching] = useState(false);
  useEffect(() => () => { newChatSearchRequestRef.current++; if (newChatSearchTimerRef.current) clearTimeout(newChatSearchTimerRef.current); }, [token]);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressedMessageRef = useRef<string | null>(null);
  const selectionHistoryRef = useRef(false);
  const conversationLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressedConversationRef = useRef<string | null>(null);
  const conversationLongPressStartRef = useRef<{ x: number; y: number } | null>(null);

  // Store the reader's last intentional position, not a keyboard-induced clamp.
  const rememberDirectScroll = useCallback((viewport: HTMLElement, preservedAnchor?: NonNullable<ReturnType<typeof captureChatAnchor>>) => {
    directScrollGeometryRef.current = {
      viewport, height: viewport.clientHeight, content: viewport.scrollHeight,
      top: viewport.scrollTop,
      anchor: wasNearBottomRef.current ? null : preservedAnchor ?? captureChatAnchor(viewport),
    };
  }, []);

  const jumpToChatMessage = (row: HTMLElement | null) => {
    const viewport = messagesViewportRef.current;
    if (!viewport || !scrollChatMessage(viewport, row, 'center')) return;
    if (directConversation) {
      wasNearBottomRef.current = isChatNearBottom(viewport);
      rememberDirectScroll(viewport);
      setAwayFromLatest(!wasNearBottomRef.current);
      if (wasNearBottomRef.current) setPendingNewMessage(false);
    }
  };

  // Live auto-scroll: only follow the newest message when the user is already
  // at (or near) the bottom. When they are reading older messages, keep their
  // position and surface the "New messages" jump indicator instead.
  useLayoutEffect(() => {
    const viewport = messagesViewportRef.current;
    if (!viewport) return;
    const lastMessageId = messages.at(-1)?.id ?? null;
    const previousLastMessageId = previousLastMessageIdRef.current;
    previousLastMessageIdRef.current = lastMessageId;
    if (!lastMessageId || lastMessageId === previousLastMessageId) return;
    // Initial open is owned by the dedicated one-time anchor effect below
    // (which jumps instantly to the unread area / bottom). Only follow live
    // appends once the reader already has an established position in the thread.
    if (!previousLastMessageId || !initialScrollDoneRef.current) return;

    const near = wasNearBottomRef.current && (directConversation || isChatNearBottom(viewport));
    const newest = messages[messages.length - 1];
    const isIncoming = newest?.id !== previousLastMessageId && Boolean(newest) &&
      (newest.sender?.id !== user?.id) && !newest.isOwn;

    if (near) {
      // Already reading the latest region → follow the new message.
      setPendingNewMessage(false);
      wasNearBottomRef.current = true;
      if (directConversation) {
        viewport.scrollTop = viewport.scrollHeight;
        rememberDirectScroll(viewport);
        setAwayFromLatest(false);
      } else {
        const frame = window.requestAnimationFrame(() => viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' }));
        return () => window.cancelAnimationFrame(frame);
      }
    } else if (isIncoming) {
      // Reading older messages → never yank the user back down; show pill.
      setPendingNewMessage(true);
    }
  }, [messages, user?.id, directConversation, rememberDirectScroll]);

  // Track proximity to the bottom so live auto-scroll knows when to engage and
  // so the "New messages" pill clears once the user scrolls back down.
  useEffect(() => {
    const viewport = messagesViewportRef.current;
    if (!viewport) return;
    const onScroll = () => {
      // IME resizing can clamp scrollTop before ResizeObserver runs. Do not
      // mistake that layout-generated scroll for the reader changing intent.
      const geometry = directScrollGeometryRef.current;
      if (directConversation && geometry?.viewport === viewport && (geometry.height !== viewport.clientHeight || geometry.content !== viewport.scrollHeight)) return;
      if (directConversation && geometry?.viewport === viewport && !shouldRecordChatScroll(geometry, viewport)) return;
      const near = isChatNearBottom(viewport);
      wasNearBottomRef.current = near;
      if (directConversation) {
        rememberDirectScroll(viewport);
        setAwayFromLatest(!near);
      }
      if (near) setPendingNewMessage(false);
    };
    viewport.addEventListener('scroll', onScroll, { passive: true });
    return () => viewport.removeEventListener('scroll', onScroll);
  }, [activeConversation, directConversation, showMobileList, loading, rememberDirectScroll]);

  // One-time anchor when a conversation opens: land on the latest unread area
  // (with a subtle "New messages" divider) or the bottom when everything is read.
  useLayoutEffect(() => {
    if (!activeConversation || messages.length === 0 || initialScrollDoneRef.current || !messagesViewportRef.current) return;
    // Wait until fetched messages belong to the conversation we just opened.
    if (!messages.some(item => item.conversationId === activeConversation)) return;
    const unreadList = messages.filter(mg => !mg.isOwn && !(mg.reads || []).some(r => r.userId === user?.id));
    const firstUnread = unreadList[0] || null;
    setFirstUnreadId(firstUnread ? firstUnread.id : null);
    if (!firstUnread) setPendingNewMessage(false);

    const viewport = messagesViewportRef.current;
    if (!viewport) return;
    if (!firstUnread || !scrollChatMessage(viewport, document.getElementById(`message-${firstUnread.id}`), 'start')) viewport.scrollTop = viewport.scrollHeight;
    initialScrollDoneRef.current = true;
    wasNearBottomRef.current = isChatNearBottom(viewport);
    if (directConversation) {
      rememberDirectScroll(viewport);
      setAwayFromLatest(!wasNearBottomRef.current);
    }
  }, [activeConversation, messages, user?.id, directConversation, showMobileList, loading, rememberDirectScroll]);

  useLayoutEffect(() => {
    const pending = prependAnchorRef.current;
    if (!pending || pending.conversationId !== activeConversation) return;
    prependAnchorRef.current = null;
    const viewport = messagesViewportRef.current;
    if (viewport) {
      restoreChatAnchor(viewport, pending.anchor);
      if (directConversation) rememberDirectScroll(viewport);
    }
  }, [messages, activeConversation, directConversation, rememberDirectScroll]);

  useLayoutEffect(() => {
    // Chat owns the viewport. Lock the document even on the list screen so
    // the browser cannot scroll the app shell behind the independent panes.
    const root = document.documentElement;
    const body = document.body;
    const previousRootOverflow = root.style.overflow;
    const previousBodyOverflow = body.style.overflow;
    let followFrame: number | null = null;
    const syncVisualViewport = () => {
      // Chat uses the same CSS geometry as the shell, including first paint.
      root.style.setProperty('--chat-viewport-height', 'var(--vanta-vh, 100dvh)');
      root.style.setProperty('--chat-viewport-offset', 'var(--vanta-vh-offset, 0px)');

      if (!messagesViewportRef.current?.classList.contains('vanta-direct-wallpaper') && document.activeElement === messageInputRef.current) {
        // Only follow to the newest message when the reader was already near the
        // bottom. If they are browsing older messages, the keyboard resize must
        // not yank them back down — keep their position (the composer stays put).
        if (wasNearBottomRef.current) {
          if (followFrame !== null) window.cancelAnimationFrame(followFrame);
          followFrame = window.requestAnimationFrame(() => {
            followFrame = null;
            const messagesViewport = messagesViewportRef.current;
            if (wasNearBottomRef.current) messagesViewport?.scrollTo({ top: messagesViewport.scrollHeight, behavior: 'auto' });
          });
        }
      }
    };

    root.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    syncVisualViewport();
    window.addEventListener('vanta:viewport', syncVisualViewport);

    return () => {
      window.removeEventListener('vanta:viewport', syncVisualViewport);
      if (followFrame !== null) window.cancelAnimationFrame(followFrame);
      root.style.removeProperty('--chat-viewport-height');
      root.style.removeProperty('--chat-viewport-offset');
      root.style.overflow = previousRootOverflow;
      body.style.overflow = previousBodyOverflow;
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => { document.title = 'Chat | VANTA'; }, []);

  // Chat subviews participate in the URL history without becoming separate
  // app pages. This gives browser/system back the same contextual hierarchy
  // as the visible Chat headers: settings -> info -> conversation -> list.
  useEffect(() => {
    const view = searchParams.get('view');
    if (view !== 'info' && view !== 'settings' && view !== 'media') setDetailsOpen(false);
    if (view !== 'settings') setEditEntityOpen(false);
    if (view !== 'media') setMediaViewer(null);
    // Back navigation closes transient chat overlays.
    setCallMenuOpen(false);
    setDirectMenuOpen(false);
  }, [searchParams]);

  const pushChatView = useCallback((view: 'info' | 'settings' | 'media') => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('view', view);
    router.push(`/chat?${params.toString()}`, { scroll: false });
  }, [router, searchParams]);

  const closeChatSubview = useCallback((fallback: () => void) => {
    if (searchParams.get('view')) router.back();
    else fallback();
  }, [router, searchParams]);

  const openConversationInfo = useCallback(async () => {
    const requestId = ++entityInfoRequestRef.current;
    setDetailsOpen(true);
    setComposerEmojiOpen(false);
    messageInputRef.current?.blur();
    setEntityProfileTab('people');
    setProfileMediaLimit(24);
    setMemberBrowserLimit(50);
    setMemberBrowserOpen(false);
    setMemberBrowserQuery('');
    pushChatView('info');
    setManagedEntity(null);
    const conversation = conversations.find(item => item.id === activeConversation);
    if (!conversation) return;
    if (conversation.type === 'direct' || !token) return;
    setIsLoadingEntityInfo(true);
    try {
      const entityId = conversation.entityId || conversation.id;
      const entity = await apiGet<any>(`/api/${conversation.type === 'group' ? 'groups' : 'channels'}/${entityId}`, token);
      if (entityInfoRequestRef.current === requestId && activeConversationRef.current === conversation.id) setManagedEntity(entity);
    } catch {
      // The overview remains usable from conversation data if extra info is unavailable.
    } finally {
      if (entityInfoRequestRef.current === requestId) setIsLoadingEntityInfo(false);
    }
  }, [activeConversation, conversations, pushChatView, token]);

  const handleOpenConversationActions = useCallback(() => {
    const selectedConversation = conversations.find(item => item.id === activeConversation);
    if (selectedConversation?.type === 'direct') {
      setDirectMenuOpen(value => !value);
      setCallMenuOpen(false);
      return;
    }
    void openConversationInfo();
  }, [activeConversation, conversations, openConversationInfo]);

  const openMediaViewer = useCallback((attachment: ChannelAlbumItem & { album?: ChannelAlbumItem[]; initialIndex?: number; caption?: string }) => {
    setMediaViewer(attachment);
    pushChatView('media');
  }, [pushChatView]);

  const requestedConversationId = searchParams.get('conversation');
  const requestedPostId = searchParams.get('post');
  const openedPostRef = useRef('');
  useEffect(() => {
    if (!requestedPostId || !requestedConversationId || activeConversation !== requestedConversationId) return;
    const key = requestedConversationId + ':' + requestedPostId;
    if (openedPostRef.current === key || !messages.some(message => message.id === requestedPostId && !message.deletedAt)) return;
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById('message-' + requestedPostId);
      if (row) { jumpToChatMessage(row); openedPostRef.current = key; }
    });
    return () => cancelAnimationFrame(frame);
  }, [requestedPostId, requestedConversationId, activeConversation, messages]);
  const requestedConversationRef = useRef(requestedConversationId);
  requestedConversationRef.current = requestedConversationId;
  const [deepLinkIssue, setDeepLinkIssue] = useState<string | null>(null);
  const conversationListRequestRef = useRef(0);
  const loadedConversationSession = useRef<string | null>(null);
  const conversationRefreshGate = useRef(new ChatRefreshGate());
  const conversationSessionRef = useRef(token);
  conversationSessionRef.current = token;
  const fetchConversations = useCallback(async (refresh?: unknown) => {
    // Pull-to-refresh passes an explicit `true`; legacy callers (e.g. the
    // error screen's onClick handler) pass other values and keep the default
    // full-page flow.
    const background = refresh === true;
    if (!token || conversationSessionRef.current !== token) return;
    const requested = requestedConversationRef.current;
    try {
      await conversationRefreshGate.current.run(token, requested ?? '', async () => {
      if (conversationSessionRef.current !== token) return;
      const request = ++conversationListRequestRef.current;
      const current = () => conversationSessionRef.current === token && conversationListRequestRef.current === request;
      try {
        const data = await apiGet<any>('/api/messages', token, { cacheTTL: 0 });
        if (!current()) return;
        const convList = [...(Array.isArray(data) ? data : data?.conversations ?? data?.data ?? [])];
        const cursor = data?.nextCursor ?? null;
        // Resolve deep links by exact ID, without making chat-list success depend on lookup success.
        if (requested && !convList.some((conv: any) => conv.id === requested) && conversationRefreshGate.current.retryDelay(token) === 0) {
          try {
            const target = await apiGet<any>(`/api/messages?conversationId=${encodeURIComponent(requested)}`, token, { skipCache: true });
            const match = target?.conversations?.find((conv: any) => conv.id === requested);
            if (match) convList.push(match);
          } catch (err: any) {
            // The list itself succeeded; preserve it even if the deep link was rate limited.
            conversationRefreshGate.current.observeFailure(token, err);
          }
        }
        if (!current()) return;
        setDeepLinkIssue(requested && !convList.some((conv: any) => conv.id === requested) ? requested : null);
        const normalizedConversations = convList.map((conv: any) => ({
          id: conv.id,
        type: (conv.type || (conv.isGroup ? 'GROUP' : 'DIRECT')).toLowerCase(),
          name: conv.name || conv.partner?.fullName || conv.partner?.username || 'Conversation',
          avatar: conv.partner?.avatar || conv.avatar,
          updatedAt: conv.updatedAt,
          lastMessage: conv.lastMessage ? {
            text: conversationPreviewText(conv.lastMessage.content ?? conv.lastMessage.text ?? '', conv.lastMessage.type),
            sender: conv.lastMessage.sender?.username ?? 'Unknown',
            senderId: conv.lastMessage.senderId ?? conv.lastMessage.sender?.id,
            isOwn: (conv.lastMessage.senderId ?? conv.lastMessage.sender?.id) === user?.id,
            timestamp: conv.lastMessage.createdAt ?? conv.lastMessage.timestamp,
            read: conv.lastMessage.read ?? false,
            type: conv.lastMessage.type ?? 'TEXT',
            hasAttachments: Array.isArray(conv.lastMessage.attachments) && conv.lastMessage.attachments.length > 0,
          } : undefined,
          unread: conv.unreadCount ?? conv.unread ?? 0,
          online: (conv.type || (conv.isGroup ? 'GROUP' : 'DIRECT')).toUpperCase() === 'DIRECT'
            ? Boolean(conv.partner?.userPresence?.isOnline ?? conv.partner?.isOnline ?? conv.online)
            : false,
          onlineMemberCount: typeof conv.onlineMemberCount === 'number' ? conv.onlineMemberCount : undefined,
          username: conv.partner?.username,
          verified: Boolean(conv.partner?.verified),
          verificationType: conv.partner?.verificationType || undefined,
          lastSeen: conv.partner?.userPresence?.lastActive,
          partnerId: conv.partner?.id,
          memberCount: conv.memberCount,
          currentRole: conv.currentRole,
          channelCanModerateDelete: conv.channelCanModerateDelete,
          channelCanPublish: conv.channelCanPublish,
          visibility: conv.visibility,
          channelCommentsEnabled: conv.channelCommentsEnabled,
          entityId: conv.entityId ?? conv.group?.id ?? conv.channel?.id,
          muted: Boolean(conv.mutedAt),
          description: conv.description,
          handle: conv.handle,
          participants: conv.participants ?? conv.members?.map((member: any) => ({ ...member, user: member.user || member })) ?? [],
        }));
        normalizedConversations.sort((a: any, b: any) => {
          const aTime = new Date(a.lastMessage?.timestamp || a.updatedAt || 0).getTime();
          const bTime = new Date(b.lastMessage?.timestamp || b.updatedAt || 0).getTime();
          return bTime - aTime;
        });
        loadedConversationSession.current = token;
        setConversations(normalizedConversations);
        setError(null);
        setConversationCursor(cursor);
      } catch (err: any) {
        if (current()) setError(err?.message || 'Failed to load conversations');
        throw err;
      } finally {
        if (current()) setLoading(false);
      }
      });
    } catch (err) {
      // Gesture callers need the failure; automatic callers retain the existing list.
      if (background) throw err;
    }
  }, [token, user?.id]);

  const loadMoreConversations = async () => {
    if (!token || !conversationCursor) return;
    try {
      const data = await apiGet<any>(`/api/messages?limit=25&cursor=${encodeURIComponent(conversationCursor)}`, token);
      const next = (data?.conversations ?? []).map((conv: any) => ({
        id: conv.id, type: (conv.type || (conv.isGroup ? 'GROUP' : 'DIRECT')).toLowerCase(), name: conv.name || conv.partner?.fullName || conv.partner?.username || 'Conversation', avatar: conv.partner?.avatar || conv.avatar,
        lastMessage: conv.lastMessage ? { text: conversationPreviewText(conv.lastMessage.content ?? conv.lastMessage.text ?? '', conv.lastMessage.type), sender: conv.lastMessage.sender?.username ?? 'Unknown', senderId: conv.lastMessage.senderId ?? conv.lastMessage.sender?.id, isOwn: (conv.lastMessage.senderId ?? conv.lastMessage.sender?.id) === user?.id, timestamp: conv.lastMessage.createdAt ?? conv.lastMessage.timestamp, read: Boolean(conv.lastMessage.read), type: conv.lastMessage.type ?? 'TEXT', hasAttachments: Array.isArray(conv.lastMessage.attachments) && conv.lastMessage.attachments.length > 0 } : undefined,
        unread: conv.unreadCount ?? 0, description: conv.description, handle: conv.handle, participants: conv.participants ?? [], online: (conv.type || (conv.isGroup ? 'GROUP' : 'DIRECT')).toUpperCase() === 'DIRECT' ? Boolean(conv.partner?.userPresence?.isOnline ?? conv.partner?.isOnline ?? conv.online) : false, onlineMemberCount: typeof conv.onlineMemberCount === 'number' ? conv.onlineMemberCount : undefined, username: conv.partner?.username, verified: Boolean(conv.partner?.verified), verificationType: conv.partner?.verificationType || undefined, lastSeen: conv.partner?.userPresence?.lastActive, partnerId: conv.partner?.id, memberCount: conv.memberCount, currentRole: conv.currentRole, channelCanModerateDelete: conv.channelCanModerateDelete, channelCanPublish: conv.channelCanPublish, visibility: conv.visibility, channelCommentsEnabled: conv.channelCommentsEnabled, entityId: conv.entityId,
      }));
      setConversations(previous => [...previous, ...next.filter((item: Conversation) => !previous.some(existing => existing.id === item.id))]);
      setConversationCursor(data?.nextCursor ?? null);
    } catch (err: any) { showToast?.({ type: 'error', title: 'Could not load more conversations', message: errorMessage(err, { action: 'load more conversations', fallback: 'Please try again.' }) }); }
  };

  const fetchMessages = useCallback(async (conversationId: string) => {
    if (!token) return;
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;
    const request = ++messageLoadRequest.current;
    const current = () => !controller.signal.aborted && activeConversationRef.current === conversationId && messageLoadRequest.current === request;
    setMessageLoad({id: conversationId, state: 'loading'});
    try {
      const data = await apiGet<any>(`/api/messages/${conversationId}?limit=50`, token, { skipCache: true, signal: controller.signal });
      if (!current()) return;
      setCommunityChatSettings({ conversationId, allowedReactions: Array.isArray(data?.allowedReactions) ? data.allowedReactions.filter((reaction: unknown) => COMMUNITY_REACTIONS.some(item => item === reaction)) : [...COMMUNITY_REACTIONS], welcome: data?.welcome || null });
      const msgList = Array.isArray(data) ? data : data?.messages ?? data?.data ?? [];
      setMessages(msgList.map((msg: any) => normalizeMessageRecord(msg, user?.id)).filter((msg: Message) => !msg.deletedAt));
      setMessageCursor(data?.nextCursor ?? null);
      setMessageLoad({id: conversationId, state: 'ready'});
      if (document.visibilityState !== 'visible') return;
      const markedRead = await apiPut<any>(`/api/messages/${conversationId}/read`, {}, token).then(() => true).catch(() => false);
      if (current() && markedRead) {
        setConversations(previous => previous.map(conversation => conversation.id === conversationId ? { ...conversation, unread: 0 } : conversation));
      }
    } catch (err: any) {
      if (current()) {
        setMessageLoad({id: conversationId, state: 'error'});
        showToast?.({ type: 'error', title: 'Chat unavailable', message: errorMessage(err, { action: 'load this conversation', context: 'conversation', fallback: 'Could not load this conversation.' }) });
      }
    }
  }, [token, user?.id, showToast]);

  useEffect(() => {
    if (!requestedConversationId) { void fetchConversations(); return; }
    if (activeConversationRef.current !== requestedConversationId) void fetchConversations(true).catch(() => setDeepLinkIssue(requestedConversationId));
  }, [requestedConversationId, fetchConversations]);

  // Keep the global header Chat badge in sync with this page's per-conversation
  // unread state (no page refresh needed). The backend also pushes the same
  // authoritative total via `chat_unread_count`; both converge on the same number.

  useEffect(() => {
    const total = conversations.reduce((sum, conv) => sum + (conv.unread || 0), 0);
    setChatUnread(total);
  }, [conversations, setChatUnread]);

  const normalizeMessage = useCallback((msg: any) => normalizeMessageRecord(msg, user?.id), [user?.id]);

  const loadOlderMessages = async () => {
    if (!token || !activeConversation || !messageCursor || loadingOlder) return;
    const conversationId = activeConversation;
    const viewport = messagesViewportRef.current;
    const prevScrollHeight = viewport?.scrollHeight ?? 0;
    const prevScrollTop = viewport?.scrollTop ?? 0;
    setLoadingOlder(true);
    try {
      const data = await apiGet<any>(`/api/messages/${conversationId}?limit=50&cursor=${encodeURIComponent(messageCursor)}`, token);
      if (activeConversationRef.current !== conversationId) return;
      const older = (data?.messages ?? [])
        .map((msg: any) => normalizeMessageRecord(msg, user?.id))
        .filter((msg: Message) => !msg.deletedAt);
      const currentViewport = messagesViewportRef.current;
      const directHistory = currentViewport?.classList.contains('vanta-direct-wallpaper');
      // Capture after the fetch because the reader may have scrolled meanwhile.
      if (directHistory && currentViewport) {
        const anchor = captureChatAnchor(currentViewport);
        if (anchor) prependAnchorRef.current = { conversationId, anchor };
      }
      setMessages(previous => {
        const existing = new Set(previous.map(message => message.id));
        return [...older.filter((message: Message) => !existing.has(message.id)), ...previous];
      });
      setMessageCursor(data?.nextCursor ?? null);
      // Preserve the reader's scroll position after prepending older messages.
      if (!directHistory) window.requestAnimationFrame(() => {
        if (activeConversationRef.current !== conversationId) return;
        const target = messagesViewportRef.current;
        if (target) target.scrollTop = (target.scrollHeight - prevScrollHeight) + prevScrollTop;
      });
    } catch (err: any) {
      if (activeConversationRef.current === conversationId) showToast?.({ type: 'error', title: 'Could not load older messages', message: errorMessage(err, { action: 'load older messages', fallback: 'Please try again.' }) });
    } finally {
      setLoadingOlder(false);
    }
  };

  // Follow only the authenticated history cursor, with a bounded automatic search.
  const postLinkSearchRef = useRef<{ key: string; cursors: Set<string> }>({ key: '', cursors: new Set() });
  useEffect(() => {
    if (!requestedPostId || !requestedConversationId || activeConversation !== requestedConversationId || messageLoad?.id !== activeConversation || messageLoad.state !== 'ready' || loadingOlder) return;
    const key = requestedConversationId + ':' + requestedPostId;
    if (postLinkSearchRef.current.key !== key) postLinkSearchRef.current = { key, cursors: new Set() };
    const visited = postLinkSearchRef.current.cursors;
    if (messages.some(message => message.id === requestedPostId && !message.deletedAt)) return;
    if (!messageCursor || visited.has(messageCursor) || visited.size >= 10) return;
    visited.add(messageCursor);
    void loadOlderMessages();
  }, [requestedPostId, requestedConversationId, activeConversation, messageLoad, loadingOlder, messageCursor, messages]);

  const clearTypingFor = (conversationId: string) => {
    setTypingByConversation(previous => {
      if (!previous[conversationId]) return previous;
      const next = { ...previous };
      delete next[conversationId];
      return next;
    });
    if (activeConversationRef.current === conversationId) setTypingUserId(null);
  };

  const stopOutgoingTyping = () => {
    if (typingActiveRef.current) {
      typingActiveRef.current = false;
      socketRef.current?.emit('typing:stop', { conversationId: activeConversationRef.current });
    }
    if (typingRenewRef.current) { clearInterval(typingRenewRef.current); typingRenewRef.current = null; }
    if (typingTimerRef.current) { clearTimeout(typingTimerRef.current); typingTimerRef.current = null; }
  };

  const startVoiceRecording = async () => {
    if (blockSuspendedAction()) return;
    if (recordingState !== 'idle' || !activeConversation || recordingStartingRef.current || recordingOwnerRef.current) return;
    setRecordingError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setRecordingError('Voice messages are not supported in this browser.');
      showToast?.({ type: 'error', title: 'Recording unavailable', message: 'Your browser does not support voice messages.' });
      return;
    }
    // Microphone access (getUserMedia) requires a secure context (HTTPS or
    // localhost). On a plain-HTTP LAN address navigator.mediaDevices is
    // undefined, and on insecure origins the request would fail anyway.
    if (!isSecureMediaContext()) {
      setRecordingError('Voice messages require a secure connection. Please open VANTA using HTTPS (or on localhost).');
      showToast?.({ type: 'error', title: 'Secure connection required', message: 'Open VANTA over HTTPS to record voice notes.' });
      return;
    }
    const owner = activeConversation;
    const generation = ++recordingGenerationRef.current;
    recordingOwnerRef.current = owner;
    recordingStartingRef.current = true;
    const current = () => recordingGenerationRef.current === generation && activeConversationRef.current === owner;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      if (!current()) return;
      recordingStartingRef.current = false;
      recordingOwnerRef.current = null;
      // Map the raw browser error into a consistent VANTA message. This keeps
      // raw errors (e.g. NotAllowedError) out of the UI while giving the user a
      // precise, actionable explanation for camera/mic denial, missing hardware,
      // contention, unsupported browsers, and insecure contexts.
      const issue = mapMediaError(error, 'microphone');
      setRecordingError(issue.message);
      // technical detail is logged for developers by mapMediaError consumers.
      showToast?.({
        type: 'error',
        title: issue.title,
        message: issue.message,
      });
      return;
    }
    if (!current()) { stream.getTracks().forEach(track => track.stop()); return; }
    recordingStartingRef.current = false;
    recordingStreamRef.current = stream;
    const failRecording = () => {
      if (!current()) return;
      cancelRecording();
      setRecordingError('Could not record voice note. Please try again.');
      showToast?.({ type: 'error', title: 'Recording unavailable', message: 'Could not record voice note. Please try again.' });
    };
    try {
      const supportedTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/mpeg'];
      const mimeType = supportedTypes.find(type => MediaRecorder.isTypeSupported(type)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recordingChunksRef.current = [];
      recordingDurationRef.current = 0;
      recorder.addEventListener('dataavailable', (event: BlobEvent) => {
        if (current() && event.data && event.data.size > 0) recordingChunksRef.current.push(event.data);
      });
      recorder.addEventListener('error', failRecording);
      recorder.addEventListener('stop', () => {
        stream.getTracks().forEach(track => track.stop());
        if (!current()) return;
        mediaRecorderRef.current = null;
        recordingStreamRef.current = null;
        if (recordingTickRef.current) { clearInterval(recordingTickRef.current); recordingTickRef.current = null; }
        const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || recordingChunksRef.current[0]?.type || 'audio/webm' });
        if (blob.size === 0) { failRecording(); return; }
        recordingBlobRef.current = blob;
        recordingChunksRef.current = [];
        recordingPreviewUrlRef.current = URL.createObjectURL(blob);
        setRecordingDuration(recordingDurationRef.current);
        setRecordingState('ready');
      });
      recordingStartedAtRef.current = Date.now();
      recorder.start();
      setRecordingState('recording');
      recordingTickRef.current = setInterval(() => {
        if (!current()) return;
        const elapsed = Math.floor((Date.now() - recordingStartedAtRef.current) / 1000);
        recordingDurationRef.current = elapsed;
        setRecordingDuration(elapsed);
        if (elapsed >= 120) stopRecordingPhase();
      }, 500);
    } catch { failRecording(); }
  };

  const stopRecordingPhase = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    if (recordingTickRef.current) clearInterval(recordingTickRef.current);
    recordingDurationRef.current = Math.min(120, Math.max(0, (Date.now() - recordingStartedAtRef.current) / 1000));
    try { recorder.stop(); } catch { cancelRecording(); setRecordingError('Could not finish recording. Please try again.'); }
  };

  const clearVoiceState = () => {
    recordingGenerationRef.current += 1;
    recordingOwnerRef.current = null;
    recordingStartingRef.current = false;
    recordingSendingRef.current = false;
    recordingChunksRef.current = [];
    if (recordingTickRef.current) clearInterval(recordingTickRef.current);
    recordingBlobRef.current = null;
    if (recordingPreviewUrlRef.current) { URL.revokeObjectURL(recordingPreviewUrlRef.current); recordingPreviewUrlRef.current = null; }
    setRecordingDuration(0);
    recordingDurationRef.current = 0;
    setRecordingError(null);
    setRecordingState('idle');
  };

  const cancelRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recordingTickRef.current) clearInterval(recordingTickRef.current);
    recordingGenerationRef.current += 1;
    mediaRecorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch { /* release tracks below */ } }
    if (recordingStreamRef.current) { recordingStreamRef.current.getTracks().forEach(track => track.stop()); recordingStreamRef.current = null; }
    clearVoiceState();
  };

  const sendVoiceNote = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !user || !activeConversation || recordingState !== 'ready' ||
        recordingSendingRef.current || recordingOwnerRef.current !== activeConversation) return;
    const generation = recordingGenerationRef.current;
    const current = () => recordingGenerationRef.current === generation && activeConversationRef.current === activeConversation;
    const blob = recordingBlobRef.current;
    if (!blob) return;
    const mimeType = blob.type || 'audio/webm';
    const ext = mimeType.includes('mpeg') ? 'mp3' : mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : mimeType.includes('wav') ? 'wav' : 'webm';
    const file = new File([blob], `voice-note-${Date.now()}.${ext}`, { type: mimeType });
    recordingSendingRef.current = true;
    setRecordingState('uploading');
    let messageAttempted = false;
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('conversationId', activeConversation);
      const uploaded = await apiUpload<any>('/api/upload/message', form, token);
      const url = uploaded.url ?? uploaded.data?.url;
      const fileId = uploaded.fileId ?? uploaded.id ?? uploaded.data?.fileId;
      if (!url || !fileId) throw new Error('Upload did not return a usable attachment');
      if (!current()) return;
      messageAttempted = true;
      await sendCurrentMessage('', [{ fileId, url, fileType: 'AUDIO', fileName: file.name, fileSize: file.size }]);
    } catch (err: any) {
      if (!current()) return;
      // The existing failed-message bubble owns retries after a send attempt.
      if (messageAttempted || err?.statusCode === 499) { clearVoiceState(); return; }
      recordingSendingRef.current = false;
      setRecordingState('ready');
      showToast?.({ type: 'error', title: 'Voice note not sent', message: errorMessage(err, { action: 'send the voice note', fallback: 'The recording could not be uploaded. Try again.' }) });
      return;
    }
    if (current()) clearVoiceState();
  };

  useLayoutEffect(() => {
    if (recordingOwnerRef.current && (!token || recordingOwnerRef.current !== activeConversation)) cancelRecording();
  }, [activeConversation, token]);

  const trackMessageSwipe = (event: React.PointerEvent, message: Message) => {
    const start = swipeStartRef.current;
    if (!start || start.id !== message.id || message.pending) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    // Vertical intent -> hand the gesture back to the scroll container.
    if (Math.abs(dy) > Math.abs(dx)) { swipeStartRef.current = null; setSwipeOffset(null); return; }
    if (dx < 0) { setSwipeOffset(null); return; }
    const offset = Math.min(76, Math.max(0, dx * 0.55));
    start.offset = offset;
    if (offset <= 0) { swipeOffsetRef.current = 0; setSwipeOffset(null); }
    else if (Math.abs(offset - swipeOffsetRef.current) >= 1.25) { swipeOffsetRef.current = offset; setSwipeOffset({ id: message.id, offset }); }
  };

  const finishMessageSwipe = () => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    swipeOffsetRef.current = 0;
    if (!start) { setSwipeOffset(null); return; }
    setSwipeOffset(null);
    if (start.offset < 56) return;
    const target = messages.find(message => message.id === start.id);
    if (!target || target.pending || !canPublish) return;
    setReplyingTo(createReply(activeConversation as string, target));
    if ('vibrate' in navigator) navigator.vibrate(14);
  };

  useEffect(() => {
    if (!token || !user?.id || user.status === 'SUSPENDED') { socketRef.current = null; return; }
    const socket = createSocket(token, `messages-page-${user.id}`);
    socketRef.current = socket;
    // Realtime bursts (message, receipt and conversation refresh) share one
    // bounded trailing refresh. Keep direct message updates synchronous.
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let refreshing = false;
    let refreshPending = false;
    let disposed = false;
    const scheduleConversationRefresh = () => {
      if (disposed) return;
      refreshPending = true;
      if (refreshTimer !== null || refreshing) return;
      const delay = Math.max(1500, conversationRefreshGate.current.retryDelay(token));
      refreshTimer = setTimeout(async () => {
        refreshTimer = null;
        if (disposed) return;
        refreshing = true;
        refreshPending = false;
        try { await fetchConversations(); }
        finally {
          refreshing = false;
          if (!disposed && (refreshPending || conversationRefreshGate.current.retryDelay(token) > 0)) scheduleConversationRefresh();
        }
      }, delay);
    };
    let readTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRead = (conversationId: string) => {
      if (readTimer !== null) clearTimeout(readTimer);
      readTimer = setTimeout(() => {
        readTimer = null;
        if (!disposed && activeConversationRef.current === conversationId && document.visibilityState === 'visible') {
          void apiPut<any>(`/api/messages/${conversationId}/read`, {}, token).catch(() => undefined);
        }
      }, 350);
    };
    const onMessage = (raw: any) => {
      const message = normalizeMessage(raw);
      // A message that arrives already deleted never enters the visible list.
      if (message.deletedAt) return;
      if (message.conversationId === activeConversationRef.current) {
        setMessages(previous => previous.some(item => item.id === message.id) ? previous.map(item => item.id === message.id ? { ...message, _count: message._count ?? item._count } : item) : [...previous, message]);
        if (message.senderId !== user.id && document.visibilityState === 'visible') scheduleRead(message.conversationId);
      }
      scheduleConversationRefresh();
    };
    // `message:updated` and `message:deleted` share one handler: an updated/deleted
    // message must finish its lifecycle in the same place. Deleted messages are
    // removed entirely (no placeholder) — the conversation behaves as if they
    // never existed. On refresh / other devices the backend omits them too.
    const onUpdated = (raw: any) => {
      const message = normalizeMessage(raw);
      if (message.conversationId !== activeConversationRef.current) { scheduleConversationRefresh(); return; }
      if (message.deletedAt) {
        setMessages(previous => previous.filter(item => item.id !== message.id));
      } else {
        setMessages(previous => previous.map(item => item.id === message.id ? message : item));
      }
      scheduleConversationRefresh();
    };
    let receiptTimer: ReturnType<typeof setTimeout> | null = null;
    let receiptInFlight = false;
    let receiptPending: string | null = null;
    const scheduleReceiptRefresh = (conversationId: string) => {
      receiptPending = conversationId;
      if (disposed || receiptTimer !== null || receiptInFlight) return;
      receiptTimer = setTimeout(async () => {
        receiptTimer = null;
        const target = receiptPending;
        receiptPending = null;
        if (!target || disposed || activeConversationRef.current !== target) return;
        receiptInFlight = true;
        try {
          const response = await apiGet<any>(`/api/messages/${encodeURIComponent(target)}?limit=100`, token, { skipCache: true });
          if (disposed || activeConversationRef.current !== target) return;
          const confirmed = new Map<string, boolean>((response?.messages ?? []).map((raw: any) => [
            String(raw.id), hasVisibleReadReceipt(raw, user.id),
          ]));
          setMessages(previous => previous.map(message => message.isOwn && confirmed.has(message.id)
            ? { ...message, read: confirmed.get(message.id) === true } : message));
        } catch { /* preserve current privacy-filtered receipts */ }
        finally {
          receiptInFlight = false;
          if (receiptPending && !disposed) scheduleReceiptRefresh(receiptPending);
        }
      }, 750);
    };
    const onRead = (data: any) => {
      if (!shouldRefreshReadReceipts(data, activeConversationRef.current, user.id)) return;
      scheduleReceiptRefresh(data.conversationId as string);
      scheduleConversationRefresh();
    };
    const onPresence = (data: any) => setConversations(previous => previous.map(conversation => {
      if (conversation.type === 'direct') {
        return conversation.partnerId === data.userId ? {
          ...conversation,
          ...(typeof data.isOnline === 'boolean' ? { online: data.isOnline } : {}),
          ...(data.lastActive !== undefined ? { lastSeen: data.lastActive } : {}),
        } : conversation;
      }
      if (conversation.type === 'group' && conversation.participants?.some((p: any) => (p.id ?? p.userId) === data.userId)) {
        const participants = (conversation.participants || []).map((p: any) =>
          (p.id ?? p.userId) === data.userId ? {
            ...p,
            userPresence: {
              ...(p.userPresence || {}),
              ...(typeof data.isOnline === 'boolean' ? { isOnline: data.isOnline } : {}),
              ...(data.lastActive !== undefined ? { lastActive: data.lastActive } : {}),
            },
          } : p
        );
        return {
          ...conversation,
          participants,
          ...(typeof data.isOnline === 'boolean' ? { onlineMemberCount: participants.filter((p: any) => p.userPresence?.isOnline).length } : {}),
        };
      }
      return conversation;
    }));
    const onTyping = (data: any) => {
      if (data.conversationId === activeConversationRef.current) setTypingUserId(data.typing ? data.userId : null);
      setTypingByConversation(previous => {
        const next = { ...previous };
        if (data.typing) next[data.conversationId] = true;
        else delete next[data.conversationId];
        return next;
      });
      // Auto-expire typing state so it never sticks after a dropped connection.
      if (typingExpiryRef.current[data.conversationId]) clearTimeout(typingExpiryRef.current[data.conversationId]);
      if (data.typing) {
        typingExpiryRef.current[data.conversationId] = setTimeout(() => clearTypingFor(data.conversationId), 5000);
      }
    };
    socket.on('message:new', onMessage); socket.on('message:updated', onUpdated); socket.on('message:deleted', onUpdated); socket.on('messages:read', onRead); socket.on('presence:changed', onPresence); socket.on('typing:changed', onTyping); socket.on('conversations:refresh', scheduleConversationRefresh);
    let connectedOnce = false;
    const onConnect = () => {
      if (connectedOnce) {
        scheduleConversationRefresh();
        const conversationId = activeConversationRef.current;
        if (conversationId) void fetchMessages(conversationId);
      }
      connectedOnce = true;
    };
    socket.on('connect', onConnect);
    socket.connect();
    return () => { disposed = true; socket.off('connect', onConnect); if (readTimer !== null) clearTimeout(readTimer); if (receiptTimer !== null) clearTimeout(receiptTimer); if (refreshTimer !== null) clearTimeout(refreshTimer); socket.off('message:new', onMessage); socket.off('message:updated', onUpdated); socket.off('message:deleted', onUpdated); socket.off('messages:read', onRead); socket.off('presence:changed', onPresence); socket.off('typing:changed', onTyping); socket.off('conversations:refresh', scheduleConversationRefresh); socket.disconnect(); stopOutgoingTyping(); };
  }, [token, user?.id, user?.status, fetchConversations, fetchMessages, normalizeMessage]);

  // Global cleanups when the chat screen unmounts.
  useEffect(() => () => {
    Object.values(typingExpiryRef.current).forEach(timer => clearTimeout(timer));
    recordingGenerationRef.current += 1;
    recordingOwnerRef.current = null;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch { /* cleanup */ } }
    if (recordingStreamRef.current) recordingStreamRef.current.getTracks().forEach(track => track.stop());
    if (recordingTickRef.current) clearInterval(recordingTickRef.current);
    if (recordingPreviewUrlRef.current) URL.revokeObjectURL(recordingPreviewUrlRef.current);
  }, []);

  const clearConversationLongPress = () => {
    if (conversationLongPressTimerRef.current) clearTimeout(conversationLongPressTimerRef.current);
    conversationLongPressTimerRef.current = null;
    conversationLongPressStartRef.current = null;
  };

  const beginConversationLongPress = (id: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (selectedConversationIds.size > 0 || (event.pointerType === 'mouse' && event.button !== 0)) return;
    clearConversationLongPress();
    conversationLongPressStartRef.current = { x: event.clientX, y: event.clientY };
    conversationLongPressTimerRef.current = setTimeout(() => {
      longPressedConversationRef.current = id;
      setSelectedConversationIds(new Set([id]));
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(18);
    }, 480);
  };

  const trackConversationLongPress = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = conversationLongPressStartRef.current;
    if (!start) return;
    // Ignore tiny touch jitter, but cancel when the finger is clearly scrolling.
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) {
      clearConversationLongPress();
      conversationLongPressStartRef.current = null;
    }
  };

  const toggleConversationSelection = (id: string) => {
    setSelectedConversationIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConversationRowClick = (id: string) => {
    if (longPressedConversationRef.current === id) {
      longPressedConversationRef.current = null;
      return;
    }
    if (selectedConversationIds.size > 0) {
      toggleConversationSelection(id);
      return;
    }
    handleSelectConversation(id);
  };

  const handleSelectConversation = (id: string) => {
    if (activeConversationRef.current === id) { setShowMobileList(false); return; }
    setCallMenuOpen(false);
    setDirectMenuOpen(false);
    closeMessageSearch();
    historyAbortRef.current?.abort();
    setPollDraft(null);
    stopOutgoingTyping();
    closeMessageSelection();
    // Leaving a conversation cancels any unsent reply/edits — a reply belongs to
    // the exact conversation it was created in, never to the whole messaging app.
    setReplyingTo(null);
    setEditingMessage(null);
    setMessageInput('');
    setComposerEmojiOpen(false);
    emojiCaretRef.current = null;
    if (activeConversationRef.current) socketRef.current?.emit('leave_conversation', activeConversationRef.current);
    entityInfoRequestRef.current += 1;
    managementSearchRequestRef.current += 1;
    activeConversationRef.current = id;
    previousLastMessageIdRef.current = null;
    initialScrollDoneRef.current = false;
    wasNearBottomRef.current = true;
    prependAnchorRef.current = null;
    setAwayFromLatest(false);
    setFirstUnreadId(null);
    setPendingNewMessage(false);
    setActiveConversation(id);
    setMessageLoad({id, state: 'loading'});
    setCommunityChatSettings(null);
    setChannelViewCounts({}); viewedPosts.current.clear();
    setReactionPickerMessageId(null);
    setMediaViewer(null);
    setMessages([]);
    setMessageCursor(null);
    setManagedEntity(null);
    setShowMobileList(false);
    setDetailsOpen(false);
    setEditEntityOpen(false);
    setMemberBrowserOpen(false);
    setOwnershipConfirm(null);
    setManagementResults([]);
    fetchMessages(id);
    socketRef.current?.emit('conversation:join', id);
    if (searchParams.get('conversation') !== id) {
      router.push(`/chat?conversation=${encodeURIComponent(id)}`, { scroll: false });
    }
  };

  const handleCloseConversation = useCallback(() => {
    closeMessageSearch();
    historyAbortRef.current?.abort();
    setPollDraft(null);
    if (typingActiveRef.current) { typingActiveRef.current = false; socketRef.current?.emit('typing:stop', { conversationId: activeConversationRef.current }); }
    if (typingRenewRef.current) { clearInterval(typingRenewRef.current); typingRenewRef.current = null; }
    if (typingTimerRef.current) { clearTimeout(typingTimerRef.current); typingTimerRef.current = null; }
    if (activeConversationRef.current) {
      socketRef.current?.emit('leave_conversation', activeConversationRef.current);
    }
    entityInfoRequestRef.current += 1;
    managementSearchRequestRef.current += 1;
    activeConversationRef.current = null;
    previousLastMessageIdRef.current = null;
    initialScrollDoneRef.current = false;
    wasNearBottomRef.current = true;
    prependAnchorRef.current = null;
    setAwayFromLatest(false);
    setFirstUnreadId(null);
    setPendingNewMessage(false);
    setReplyingTo(null);
    setEditingMessage(null);
    closeMessageSelection();
    setMessageInput('');
    setComposerEmojiOpen(false);
    emojiCaretRef.current = null;
    setActiveConversation(null);
    setMessages([]);
    setShowMobileList(true);
    setDetailsOpen(false);
    setEditEntityOpen(false);
    setMemberBrowserOpen(false);
    setOwnershipConfirm(null);
    setManagementResults([]);
    setDirectMenuOpen(false);
    setCallMenuOpen(false);
    router.replace('/chat', { scroll: false });
  }, [router, closeMessageSearch]);

  // Hardware Back must dismiss the visible chat sheet/subscreen rather than
  // navigating the underlying WebView history while it remains on screen.
  useEffect(() => {
    const onNativeBack = (event: Event) => {
      if (event.defaultPrevented || document.querySelector('[data-vanta-popup]')) return;
      const handled = (close: () => void) => { event.preventDefault(); close(); };
      if (sharePanelIds.length) return handled(() => { if (!sharePanelBusy) setSharePanelIds([]); });
      if (savedChatOpen) return handled(() => setSavedChatOpen(false));
      if (channelPreviewEditorOpen) return handled(() => setChannelPreviewEditorOpen(false));
      if (showAttachmentSheet) return handled(() => setShowAttachmentSheet(false));
      if (channelEditorOpen) return handled(() => setChannelEditorOpen(false));
      if (composerEmojiOpen) return handled(() => setComposerEmojiOpen(false));
      if (callMenuOpen) return handled(() => setCallMenuOpen(false));
      if (directMenuOpen) return handled(() => setDirectMenuOpen(false));
      if (messageSearchOpen) return handled(closeMessageSearch);
      if (contactPickerOpen) return handled(() => setContactPickerOpen(false));
      if (deleteConfirmMessage) return handled(() => setDeleteConfirmMessage(null));
      if (deleteSelectedConfirmOpen) return handled(() => setDeleteSelectedConfirmOpen(false));
      if (leaveDialog) return handled(() => setLeaveDialog(false));
      if (photoCrop) return handled(() => setPhotoCrop(null));
      if (createModalOpen) return handled(() => createBackRef.current());
      if (newMessageOpen) return handled(() => setNewMessageOpen(false));
      if (pollDraft) return handled(() => { if (!pollSubmitLockRef.current) setPollDraft(null); });
      if (selectedMessageIds.size > 0) return handled(() => closeMessageSelection());
      if (memberBrowserOpen && !mediaViewer && !editEntityOpen) return handled(() => setMemberBrowserOpen(false));
      if (mediaViewer || detailsOpen || editEntityOpen || searchParams.get('view')) {
        return handled(() => closeChatSubview(() => {
          setMediaViewer(null); setDetailsOpen(false); setEditEntityOpen(false);
        }));
      }
      if (activeConversation) return handled(handleCloseConversation);
    };
    window.addEventListener('vanta-native-back', onNativeBack, true);
    return () => window.removeEventListener('vanta-native-back', onNativeBack, true);
    // closeMessageSelection is intentionally called via the latest render;
    // the effect re-registers when transient chat state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharePanelIds.length, sharePanelBusy, savedChatOpen, channelPreviewEditorOpen, channelEditorOpen, showAttachmentSheet, composerEmojiOpen, callMenuOpen, directMenuOpen,
      messageSearchOpen, closeMessageSearch, contactPickerOpen, deleteConfirmMessage, deleteSelectedConfirmOpen,
      leaveDialog, createModalOpen, newMessageOpen, createStep, createType, photoCrop, pollDraft, selectedMessageIds.size, mediaViewer,
      detailsOpen, editEntityOpen, memberBrowserOpen, activeConversation, searchParams, closeChatSubview, handleCloseConversation]);

  const handleLeaveActiveConversation = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !activeConv || activeConv.type === 'direct') return;
    const entityId = activeConv.entityId || activeConv.id;
    setIsLeaving(true);
    try {
      if (activeConv.type === 'channel') {
        await apiPost<any>(`/api/channels/${entityId}/leave`, {}, token);
      } else {
        await apiDelete<any>(`/api/groups/${entityId}/members/${encodeURIComponent(user?.id || '')}`, token);
      }
      showToast?.({ type: 'success', title: activeConv.type === 'group' ? 'Left group' : 'Left channel', message: `You left ${activeConv.name}.` });
      setLeaveDialog(false);
      invalidateCache('api/messages');
      handleCloseConversation();
      fetchConversations();
    } catch (err: any) {
      showToast?.({ type: 'error', title: 'Could not leave', message: errorMessage(err, { action: 'leave', context: activeConv?.type === 'channel' ? 'channel' : 'group', fallback: 'Please try again.' }) });
    } finally {
      setIsLeaving(false);
    }
  };


  useEffect(() => {
    const requestedConversation = searchParams.get('conversation');
    if (!requestedConversation) {
      if (activeConversationRef.current) {
        setCallMenuOpen(false);
        setDirectMenuOpen(false);
        closeMessageSearch();
        historyAbortRef.current?.abort();
        setPollDraft(null);
        entityInfoRequestRef.current += 1;
        managementSearchRequestRef.current += 1;
        socketRef.current?.emit('leave_conversation', activeConversationRef.current);
        activeConversationRef.current = null;
        previousLastMessageIdRef.current = null;
        initialScrollDoneRef.current = false;
        wasNearBottomRef.current = true;
        prependAnchorRef.current = null;
        setAwayFromLatest(false);
        setPendingNewMessage(false);
        setFirstUnreadId(null);
        setActiveConversation(null);
        setMessages([]);
        setReplyingTo(null);
        setEditingMessage(null);
        setMessageInput('');
        setComposerEmojiOpen(false);
        emojiCaretRef.current = null;
        setShowMobileList(true);
        setDetailsOpen(false);
        setEditEntityOpen(false);
        setMemberBrowserOpen(false);
        setOwnershipConfirm(null);
        setManagementResults([]);
      }
      return;
    }
    if (!conversations.some(conversation => conversation.id === requestedConversation)) return;
    if (activeConversationRef.current !== requestedConversation) handleSelectConversation(requestedConversation);
  // handleSelectConversation intentionally reads current refs and API state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations, searchParams]);

  const sendCurrentMessage = async (content = messageInput.trim(), attachments: any[] = [], preview = activeConv?.type === 'channel' ? channelPreview : undefined) => {
    if (blockSuspendedAction()) return;
    if (!token || !user || !activeConversation || (!content && !attachments.length)) return;
    stopOutgoingTyping();
    clearTypingFor(activeConversation);
    const pendingId = `pending-${Date.now()}`;
    const pending = normalizeMessage({ id: pendingId, conversationId: activeConversation, senderId: user.id, sender: user, content, attachments, channelLinkPreview: attachments.length ? 'off' : preview, createdAt: new Date().toISOString(), pending: true, replyTo: activeReply ? { id: activeReply.id, content: activeReply.text, sender: activeReply.sender } : undefined });
    setMessages(previous => [...previous, pending]); setMessageInput('');
    if (activeConv?.type === 'channel') setChannelPreview('below-large');
    try {
      const result = await apiPost<any>('/api/messages/send', { conversationId: activeConversation, content, type: attachments[0]?.fileType || 'TEXT', attachments, replyToId: activeReply?.id, channelLinkPreview: attachments.length ? 'off' : preview }, token);
      const saved = normalizeMessage(result.data ?? result.message ?? result);
      if (activeConversationRef.current === activeConversation) {
        setMessages(previous => [...previous.filter(item => item.id !== pendingId && item.id !== saved.id), saved]);
        setReplyingTo(null);
      }
      fetchConversations();
    } catch (err: any) {
      setMessages(previous => previous.map(item => item.id === pendingId ? { ...item, pending: false, failed: true } : item));
      showToast?.({ type: 'error', title: 'Message not sent', message: errorMessage(err, { action: 'send the message', context: 'message', fallback: 'Tap retry to send again.' }) });
      throw err;
    }
  };

  const reactToMessage = async (message: Message, reaction: string): Promise<boolean> => {
    if (blockSuspendedAction()) return false;
    if (!token || message.pending || message.deletedAt) return false;
    try {
      const result = await apiPut<any>(`/api/messages/message/${message.id}/reaction`, { reaction }, token);
      const updated = normalizeMessage(result.data ?? result);
      setMessages(previous => previous.map(item => item.id === updated.id ? { ...updated, _count: updated._count ?? item._count } : item));
      return true;
    } catch (err: any) { showToast?.({ type: 'error', title: 'Reaction failed', message: errorMessage(err, { action: 'add the reaction', fallback: 'Please try again.' }) }); return false; }
  };

  // Telegram-style rich messages (location / poll / contact / wallet) travel as
  // typed messages with a JSON payload in `content`. Rendering is client-side.
  const sendSpecialMessage = async (type: string, payload: any, pendingLabel: string, attachments: any[] = []): Promise<boolean> => {
    if (blockSuspendedAction()) return false;
    if (!token || !user || !activeConversation || specialSendLockRef.current) return false;
    specialSendLockRef.current = true;
    setSpecialSending(true);
    const pendingId = `pending-${Date.now()}`;
    const pending = normalizeMessage({ id: pendingId, conversationId: activeConversation, senderId: user.id, sender: user, content: JSON.stringify(payload), type, attachments, createdAt: new Date().toISOString(), pending: true, pendingLabel });
    setMessages(previous => [...previous, pending]);
    try {
      const result = await apiPost<any>('/api/messages/send', { conversationId: activeConversation, content: JSON.stringify(payload), type, attachments }, token);
      const saved = normalizeMessage(result.data ?? result.message ?? result);
      if (activeConversationRef.current === activeConversation) setMessages(previous => [...previous.filter(item => item.id !== pendingId && item.id !== saved.id), saved]);
      fetchConversations();
      setSpecialSending(false);
      specialSendLockRef.current = false;
      return true;
    } catch (err: any) {
      setMessages(previous => previous.map(item => item.id === pendingId ? { ...item, pending: false, failed: true } : item));
      showToast?.({ type: 'error', title: 'Message not sent', message: errorMessage(err, { action: 'send it', fallback: 'Try again.' }) });
      setSpecialSending(false);
      specialSendLockRef.current = false;
      return false;
    }
  };

  const sendLocationMessage = async () => {
    if (blockSuspendedAction()) return;
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      showToast?.({ type: 'error', title: 'Location unavailable', message: 'Location sharing requires a secure connection.' });
      return;
    }
    showToast?.({ type: 'info', title: 'Getting location', message: 'Sharing your current location...' });

    // The signed APK can prompt for Android location permission even after
    // WebView's site-level geolocation permission was previously denied.
    // This request happens only after the user taps Share Location.
    const nativeRequest = requestNativeLocation(30000);
    if (nativeRequest) {
      try {
        const coords = await nativeRequest;
        void sendSpecialMessage('LOCATION', { lat: coords.lat, lng: coords.lng }, 'Location');
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Location unavailable';
        const message = detail === 'permission-denied'
          ? 'Allow Location in Android Settings → Apps → VANTA → Permissions, then retry.'
          : detail === 'location-disabled'
            ? 'Turn on Location in your phone settings and retry.'
            : detail === 'location-unavailable'
              ? 'Location is allowed but no position was found. Enable Google Location Accuracy and Wi-Fi or mobile data, then try again outdoors.'
              : detail;
        showToast?.({ type: 'error', title: 'Location unavailable', message });
      }
      return;
    }

    if (!navigator.geolocation) {
      showToast?.({ type: 'error', title: 'Location unavailable', message: 'This device or browser cannot share a location.' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      position => void sendSpecialMessage('LOCATION', { lat: position.coords.latitude, lng: position.coords.longitude }, 'Location'),
      error => {
        const androidApp = navigator.userAgent.includes('VANTAAndroid');
        const message = error.code === error.PERMISSION_DENIED
          ? androidApp
            ? 'Allow Location for VANTA in Android Settings → Apps → VANTA → Permissions. If it is already allowed, install the latest production APK and restart VANTA.'
            : 'Location permission was denied. Allow location access in your browser settings.'
          : error.code === error.TIMEOUT
            ? 'Location lookup timed out. Turn on device Location and try again.'
            : 'Could not read your location. Turn on device Location and check VANTA location access.';
        showToast?.({ type: 'error', title: 'Location unavailable', message });
      },
      { enableHighAccuracy: false, timeout: 20000, maximumAge: 30000 }
    );
  };

  const openWallet = () => {
    if (blockSuspendedAction()) return;
    setShowAttachmentSheet(false);
    router.push('/balance');
  };

  const submitPoll = async () => {
    if (blockSuspendedAction()) return;
    if (!pollDraft || !token || !activeConversation || pollSubmitLockRef.current || specialSendLockRef.current) return;
    const draft = pollDraft;
    const conversationId = activeConversation;
    const question = draft.question.trim();
    const options = draft.options.map(option => option.trim()).filter(Boolean);
    if (!question) { showToast?.({ type: 'error', title: 'Add a question', message: 'Enter a question before creating the poll.' }); return; }
    if (options.length < 2) { showToast?.({ type: 'error', title: 'Add more options', message: 'A poll needs at least two non-empty options.' }); return; }
    pollSubmitLockRef.current = true;
    setPollSubmitting(true);
    try {
      let imageUrl: string | undefined;
      let imageAttachment: any[] = [];
      if (draft.imageFile) {
        const form = new FormData();
        form.append('file', draft.imageFile);
        form.append('conversationId', conversationId);
        const uploaded = await apiUpload<any>('/api/upload/message', form, token);
        imageUrl = uploaded.url ?? uploaded.data?.url;
        const fileId = uploaded.fileId ?? uploaded.id ?? uploaded.data?.fileId;
        if (!imageUrl || !fileId) throw new Error('Upload did not return a usable image attachment');
        imageAttachment = [{ fileId, url: imageUrl, fileType: 'IMAGE', fileName: draft.imageFile.name, fileSize: draft.imageFile.size }];
      }
      if (activeConversationRef.current !== conversationId) return;
      const sent = await sendSpecialMessage('POLL', { question, options, allowMultiple: draft.allowMultiple, ...(imageUrl ? { imageUrl } : {}), votes: [] }, 'Poll', imageAttachment);
      if (sent && activeConversationRef.current === conversationId) { setPollDraft(null); setShowAttachmentSheet(false); }
    } catch (err: any) {
      if (activeConversationRef.current === conversationId) showToast?.({ type: 'error', title: 'Poll image upload failed', message: errorMessage(err, { action: 'upload the poll image', context: 'photo', fallback: 'Please choose another image.' }) });
    } finally {
      pollSubmitLockRef.current = false;
      setPollSubmitting(false);
    }
  };

  const voteOnPoll = async (message: Message, optionIndex: number) => {
    if (blockSuspendedAction()) return;
    if (!token || !message.id || message.pending || message.failed) return;
    try {
      const result = await apiPost<any>(`/api/messages/poll/${encodeURIComponent(message.id)}/vote`, { optionIndex }, token);
      const saved = normalizeMessage(result.data ?? result.message ?? result);
      setMessages(previous => previous.map(item => item.id === message.id ? saved : item));
    } catch (err: any) {
      showToast?.({ type: 'error', title: 'Vote not saved', message: errorMessage(err, { action: 'save your vote', fallback: 'Please try again.' }) });
    }
  };

  const searchContacts = async (query: string) => {
    setContactSearch(query);
    const sequence = ++contactSearchSequenceRef.current;
    const prefix = query.trim().replace(/^@/, '');
    if (!prefix) { setContactResults([]); setContactSearching(false); setContactSearchError(null); return; }
    if (!token) { setContactSearchError('Sign in again to search VANTA members.'); return; }
    setContactSearching(true);
    setContactSearchError(null);
    try {
      const result = await apiGet<any>(`/api/search?q=${encodeURIComponent(prefix)}&type=users&limit=30`, token);
      if (sequence !== contactSearchSequenceRef.current) return;
      const users = Array.isArray(result?.users) ? result.users : [];
      setContactResults(users
        .filter((person: any) => String(person.username || '').toLowerCase().startsWith(prefix.toLowerCase()))
        .sort((a: any, b: any) => String(a.username || '').localeCompare(String(b.username || '')))
        .slice(0, 20));
    } catch {
      if (sequence === contactSearchSequenceRef.current) {
        setContactResults([]);
        setContactSearchError('Could not search VANTA right now. Check your connection and try again.');
      }
    } finally {
      if (sequence === contactSearchSequenceRef.current) setContactSearching(false);
    }
  };

  const sendContactMessage = async (person: any) => {
    if (blockSuspendedAction()) return;
    if (!token || !person?.username || contactSendInFlightRef.current) return;
    contactSendInFlightRef.current = true;
    setContactSearching(true);
    try {
      const profile = await apiGet<any>(`/api/profiles/public/${encodeURIComponent(person.username)}`, token);
      const profileCard = {
        userId: profile.id || person.id,
        username: profile.username || person.username,
        fullName: profile.fullName || person.fullName || person.username,
        avatarUrl: resolveMediaUrl(profile.avatarUrl || person.avatar || null) || null,
        bannerUrl: resolveMediaUrl(profile.bannerUrl || null) || null,
        bio: profile.bio || person.bio || '',
        verified: Boolean(profile.verified ?? person.verified),
        verificationType: profile.verificationType || person.verificationType || null,
        counts: {
          followers: Number.isFinite(Number(profile.counts?.followers ?? person._count?.followers)) && (profile.counts?.followers ?? person._count?.followers) != null ? Number(profile.counts?.followers ?? person._count?.followers) : null,
          following: Number.isFinite(Number(profile.counts?.following)) && profile.counts?.following != null ? Number(profile.counts.following) : null,
          posts: Number.isFinite(Number(profile.counts?.posts ?? profile.stats?.totalPosts)) && (profile.counts?.posts ?? profile.stats?.totalPosts) != null ? Number(profile.counts?.posts ?? profile.stats?.totalPosts) : null,
        },
        totalLikes: Number.isFinite(Number(profile.stats?.totalLikes)) && profile.stats?.totalLikes != null ? Number(profile.stats.totalLikes) : null,
        joinedAt: profile.joinedAt || profile.createdAt || null,
        online: typeof profile.online === 'boolean' ? profile.online : typeof person.online === 'boolean' ? person.online : null,
      };
      const sent = await sendSpecialMessage('CONTACT', profileCard, profileCard.fullName || profileCard.username);
      if (!sent) return;
      setContactPickerOpen(false);
      setShowAttachmentSheet(false);
      setContactSearch('');
      setContactResults([]);
      setContactSearchError(null);
    } catch (error: any) {
      showToast?.({ type: 'error', title: 'Profile not shared', message: errorMessage(error, { action: 'share this profile', fallback: 'This profile may be private or unavailable.' }) });
    } finally {
      contactSendInFlightRef.current = false;
      setContactSearching(false);
    }
  };

  const handleMusicAttachment = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (blockSuspendedAction()) return;
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !token || !activeConversation) return;
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(file.name)) {
      showToast?.({ type: 'error', title: 'Unsupported file', message: 'Choose an audio file (mp3, wav, ogg, m4a, flac).' });
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      showToast?.({ type: 'error', title: 'File too large', message: 'Audio must be 30 MB or smaller.' });
      return;
    }
    setShowAttachmentSheet(false);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('conversationId', activeConversation);
      const uploaded = await apiUpload<any>('/api/upload/message', form, token);
      const url = uploaded.url ?? uploaded.data?.url;
      const fileId = uploaded.fileId ?? uploaded.id ?? uploaded.data?.fileId;
      if (!url || !fileId) throw new Error('Upload did not return a usable attachment');
      await sendCurrentMessage('', [{ fileId, url, fileType: 'AUDIO', fileName: file.name, fileSize: file.size }]);
    } catch (err: any) {
      showToast?.({ type: 'error', title: 'Music not sent', message: errorMessage(err, { action: 'send the audio', fallback: 'The file could not be uploaded. Try again.' }) });
    }
  };

  const toggleMessagePin = async (message: Message) => {
    if (blockSuspendedAction()) return;
    if (!token) return;
    try {
      const result = await apiPut<any>(`/api/messages/message/${message.id}/pin`, { pinned: !message.pinnedAt }, token);
      const updated = normalizeMessage(result.data ?? result);
      setMessages(previous => previous.map(item => item.id === updated.id ? { ...updated, _count: updated._count ?? item._count } : item));
    } catch (err: any) { showToast?.({ type: 'error', title: 'Pin failed', message: errorMessage(err, { action: 'pin the message', fallback: 'Please try again.' }) }); }
  };

  const toggleMute = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !activeConv) return;
    try {
      await apiPut(`/api/messages/${activeConv.id}/mute`, { muted: !activeConv.muted }, token);
      setConversations(previous => previous.map(item => item.id === activeConv.id ? { ...item, muted: !item.muted } : item));
    } catch (err: any) { showToast?.({ type: 'error', title: 'Mute failed', message: err?.message || 'Please try again.' }); }
  };

  const searchWithinChat = async () => {
    if (!token || !activeConversation) return;
    const query = messageSearchQuery.trim();
    if (!query) return;
    clearMessageSearch();
    const conversationId = activeConversation;
    const controller = new AbortController();
    messageSearchAbortRef.current = controller;
    const current = () => !controller.signal.aborted &&
      messageSearchAbortRef.current === controller && activeConversationRef.current === conversationId;
    setSearchingMessages(true);
    try {
      const result = await apiGet<any>(`/api/messages/${conversationId}/search?query=${encodeURIComponent(query)}`, token, { skipCache: true, signal: controller.signal });
      if (!current()) return;
      setMessageSearchResults((Array.isArray(result) ? result : result?.data ?? []).map((item: any) => normalizeMessageRecord(item, user?.id)));
      setMessageSearchOutcome('done');
    } catch {
      if (current()) setMessageSearchOutcome('error');
    } finally {
      if (current()) {
        messageSearchAbortRef.current = null;
        setSearchingMessages(false);
      }
    }
  };

  const blockActiveUser = () => {
    if (!token || !activeConv?.partnerId) return;
    setBlockConfirmOpen(true);
  };

  const confirmBlockActiveUser = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !activeConv?.partnerId) return;
    const conversationId = activeConv.id;
    setBlockConfirmOpen(false);
    try {
      await apiPost('/api/settings/blocked', { targetId: activeConv.partnerId }, token);
      showToast?.({ type: 'success', title: 'Account blocked', message: `@${activeConv.username || activeConv.name} can no longer message you.` });
      if (activeConversationRef.current === conversationId) handleCloseConversation();
    } catch (err: any) {
      showToast?.({ type: 'error', title: 'Could not block account', message: err?.message || 'Please try again.' });
    }
  };

  const reportActiveConversation = async () => {
    if (!token || !activeConv || (activeConv.type === 'direct' && !activeConv.partnerId)) return;
    const description = window.prompt(`Tell us what is wrong with this ${activeConv.type === 'direct' ? 'account' : activeConv.type}.`);
    if (!description?.trim()) return;
    try {
      await apiPost('/api/compliance/reports', { targetType: activeConv.type === 'direct' ? 'USER' : activeConv.type.toUpperCase(), targetId: activeConv.partnerId || activeConv.id, targetUserId: activeConv.partnerId, category: 'OTHER', description: description.trim() }, token);
      showToast?.({ type: 'success', title: 'Report received', message: 'VANTA will review this report.' });
    } catch (err: any) { showToast?.({ type: 'error', title: 'Report failed', message: err?.message || 'Please try again.' }); }
  };

  const handleAttachment = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (blockSuspendedAction()) return;
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;

    const imageInputs: { file: File; fileType: 'IMAGE' }[] = [];
    const documentInputs: { file: File; fileType: 'FILE' }[] = [];
    const videosToTrim: File[] = [];
    const channelMedia: { file: File; fileType: 'IMAGE' | 'VIDEO' }[] = [];
    const documentTypes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
    ];

    for (const file of files) {
      const isImage = file.type.startsWith('image/');
      const isVideo = file.type.startsWith('video/');
      const isDocument = documentTypes.includes(file.type) || /\\.(pdf|doc|docx|txt)$/i.test(file.name);
      if (!isImage && !isVideo && !isDocument) {
        showToast?.({ type: 'error', title: 'Unsupported attachment', message: 'Choose an image, video, PDF, DOC, DOCX or TXT file.' });
        continue;
      }
      const limit = isVideo ? 100 * 1024 * 1024 : isDocument ? 10 * 1024 * 1024 : 15 * 1024 * 1024;
      if (file.size > limit) {
        const kind = isVideo ? 'Videos' : isDocument ? 'Documents' : 'Images';
        showToast?.({ type: 'error', title: 'File too large', message: `${kind} must be ${limit / 1024 / 1024} MB or smaller.` });
        continue;
      }
      if (activeConv?.type === 'channel' && (isImage || isVideo)) channelMedia.push({ file, fileType: isVideo ? 'VIDEO' : 'IMAGE' });
      else if (isVideo) videosToTrim.push(file);
      else if (isImage) imageInputs.push({ file, fileType: 'IMAGE' });
      else documentInputs.push({ file, fileType: 'FILE' });
    }
    if (channelMedia.length) {
      setAttachmentDrafts(previous => addDrafts(previous, channelMedia.slice(0, Math.max(0, 10 - previous.length)), file => URL.createObjectURL(file)));
    }
    if (imageInputs.length) {
      setAttachmentDrafts(previous => addDrafts(previous, imageInputs, file => URL.createObjectURL(file)));
    }
    if (documentInputs.length) {
      setAttachmentDrafts(previous => addDrafts(previous, documentInputs, file => URL.createObjectURL(file)));
    }
    // Videos pass through the shared trimmer one at a time.
    if (videosToTrim.length) setTrimVideoFile(videosToTrim[0]);
  };

  /**
   * Native multi-select documents/files for the chat composer. Documents are
   * added as FILE drafts (no video-trim pass) and are uploaded + sent through
   * the same single-send pipeline as images and videos.
   */
  const handleDocumentAttachment = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (blockSuspendedAction()) return;
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;

    const documentTypes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
    ];
    const documentInputs: { file: File; fileType: 'FILE' }[] = [];
    for (const file of files) {
      if (!documentTypes.includes(file.type)) {
        showToast?.({ type: 'error', title: 'Unsupported file type', message: 'Choose PDF, DOC, DOCX or TXT files.' });
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        showToast?.({ type: 'error', title: 'File too large', message: 'Documents must be 10 MB or smaller.' });
        continue;
      }
      documentInputs.push({ file, fileType: 'FILE' });
    }
    if (documentInputs.length) {
      setAttachmentDrafts(previous => addDrafts(previous, documentInputs, file => URL.createObjectURL(file)));
    }
  };

  const pickChatRecentMedia = async (item: NativeRecentMedia) => {
    if (activeConv?.type === 'channel') {
      if (blockSuspendedAction() || channelPickLock.current || isUploadingAttachment || hasBusyDraft(attachmentDrafts)) return;
      const selected = channelSelectedMedia[item.id];
      if (selected && attachmentDrafts.some(d => d.id === selected)) {
        cancelAttachment(selected);
        setChannelSelectedMedia(old => { const next = {...old}; delete next[item.id]; return next; });
        return;
      }
      if (attachmentDrafts.length >= 10) { showToast?.({ type:'error', title:'Attachment limit', message:'Select up to 10 attachments per post.' }); return; }
      channelPickLock.current = true;
      setChatPickingMediaId(item.id);
      const owner = activeConversationRef.current;
      try {
        const response = await fetch(item.mediaUrl);
        if (!response.ok) throw new Error('Media unavailable');
        const blob = await response.blob();
        if (activeConversationRef.current !== owner) return;
        const video = item.mimeType.startsWith('video/');
        const limit = (video ? 100 : 15) * 1024 * 1024;
        if (blob.size > limit) { showToast?.({type:'error',title:'File too large',message: 'Choose a smaller media file.'}); return; }
        const file = new File([blob], item.name, {type:item.mimeType});
        const [draft] = addDrafts([], [{file, fileType:video?'VIDEO':'IMAGE'}], f=>URL.createObjectURL(f));
        setAttachmentDrafts(old => [...old, draft]);
        setChannelSelectedMedia(old => ({...old,[item.id]:draft.id}));
        setChannelGalleryExpanded(true);
      } catch { showToast?.({type:'error',title:'Could not open media',message:'Choose another photo or video.'}); }
      finally { channelPickLock.current = false; setChatPickingMediaId(null); }
      return;
    }
    if (chatPickingMediaId || isUploadingAttachment || hasBusyDraft(attachmentDrafts)) return;
    setChatPickingMediaId(item.id);
    try {
      // The native bridge only serves files through a trusted, nonce-scoped URL.
      const response = await fetch(item.mediaUrl);
      if (!response.ok) throw new Error('Media could not be opened');
      const blob = await response.blob();
      const file = new File([blob], item.name, { type: item.mimeType });
      const limit = item.mimeType.startsWith('video/') ? 100 * 1024 * 1024 : 15 * 1024 * 1024;
      if (file.size > limit) {
        showToast?.({ type: 'error', title: 'File too large', message: `Choose a file smaller than ${limit / 1024 / 1024} MB.` });
        return;
      }
      if (item.mimeType.startsWith('video/')) setTrimVideoFile(file);
      else setAttachmentDrafts(previous => addDrafts(previous, [{ file, fileType: 'IMAGE' }], selected => URL.createObjectURL(selected)));
      setShowAttachmentSheet(false);
    } catch {
      showToast?.({ type: 'error', title: 'Could not open media', message: 'Select the photo or video using Gallery instead.' });
    } finally {
      setChatPickingMediaId(null);
    }
  };

  const requestChatGalleryAccess = () => {
    const connection = nativeGalleryConnection();
    if (connection) {
      setChatGalleryStatus('loading');
      connection.bridge.requestAccess(connection.nonce);
    } else {
      setShowAttachmentSheet(false);
      window.requestAnimationFrame(() => attachmentInputRef.current?.click());
    }
  };

  /** Open the native device camera for a photo or video. */
  const openCamera = () => {
    if (blockSuspendedAction()) return;
    setShowAttachmentSheet(false);
    // A hidden `<input type="file" capture>` opens the OS camera app and requests
    // camera permission at the OS level — no custom/photo-picker fallback.
    window.requestAnimationFrame(() => cameraInputRef.current?.click());
  };

  const handleTrimVideoConfirm = (result: VideoTrimResult) => {
    setTrimVideoFile(null);
    setAttachmentDrafts(previous => [...previous, {
      file: result.file,
      previewUrl: URL.createObjectURL(result.file),
      fileType: 'VIDEO',
      progress: 0,
      status: 'ready',
      id: typeof crypto !== 'undefined' && crypto?.randomUUID ? crypto.randomUUID() : `draft-legacy-${Date.now()}-${Math.random()}`,
    }]);
  };

  const revokeDraftUrls = (drafts: AttachmentDraft[]) => {
    drafts.forEach(draft => { try { URL.revokeObjectURL(draft.previewUrl); } catch { /* ignore */ } });
  };

  const cancelAttachment = (id?: string) => {
    if (id) {
      // Remove a single attachment without disturbing the typed caption or the
      // remaining attachments.
      const removed = attachmentDrafts.filter(draft => draft.id === id);
      setAttachmentDrafts(previous => removeDraft(previous, id));
      removed.forEach(draft => { try { URL.revokeObjectURL(draft.previewUrl); } catch { /* ignore */ } });
      return;
    }
    uploadAbortRef.current?.abort();
    const current = attachmentDrafts;
    setAttachmentDrafts([]);
    revokeDraftUrls(current);
    setIsUploadingAttachment(false);
  };

  /**
   * Upload every pending draft and send them as ONE in-chat message. A pending
   * message appears in the conversation immediately (with live upload progress)
   * and the composer/media-selection UI closes at once, so the user can keep
   * chatting while large files upload. When the uploads finish the same message
   * is swapped for the saved server message.
   */
  const uploadAndSendMedia = async (drafts: AttachmentDraft[], content: string, replyToId?: string, preserveComposer = false, preview = activeConv?.type === 'channel' ? channelPreview : undefined): Promise<void> => {
    if (blockSuspendedAction()) return;
    if (!token || !user || !activeConversation || !drafts.length) return;
    const sendConv = activeConversation;
    const pendingId = `pending-media-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`}`;
    const previewAttachments = drafts.map(draft => ({ url: draft.previewUrl, fileType: draft.fileType, fileName: draft.file.name, fileSize: draft.file.size }));
    const pending = normalizeMessage({
      id: pendingId, conversationId: sendConv, senderId: user.id, sender: user,
      content, attachments: previewAttachments, channelLinkPreview: 'off', createdAt: new Date().toISOString(),
      pending: true, uploading: true, uploadProgress: 0,
      replyTo: !preserveComposer && activeReply ? { id: activeReply.id, content: activeReply.text, sender: activeReply.sender } : undefined,
    });
    setMessages(previous => [...previous, pending]);
    // Retain local files + preview URLs so a failed upload can be retried.
    pendingMediaRef.current[pendingId] = drafts.map(draft => ({ file: draft.file, fileType: draft.fileType, fileName: draft.file.name, previewUrl: draft.previewUrl }));
    // Release the composer + media-selection UI immediately.
    if (!preserveComposer) {
      setReplyingTo(null);
      setMessageInput('');
      setAttachmentDrafts([]);
      setChannelSelectedMedia({});
      setChannelPreview('below-large');
      resetComposerHeight();
      stopOutgoingTyping();
      clearTypingFor(activeConversation);
    }

    const updateProgress = (value: number) => {
      if (activeConversationRef.current !== sendConv) return;
      setMessages(previous => previous.map(item => item.id === pendingId ? { ...item, uploadProgress: value } : item));
    };
    const total = drafts.length;
    let completed = 0;
    let firstError: any = null;
    const metas: any[] = [];

    for (const draft of drafts) {
      const controller = new AbortController();
      if (!preserveComposer) uploadAbortRef.current = controller;
      try {
        const form = new FormData();
        form.append('file', draft.file);
        form.append('conversationId', sendConv);
        const uploaded = await apiUpload<any>('/api/upload/message', form, token, 'POST', progress => {
          const overall = Math.min(100, Math.round(((completed + progress / 100) / total) * 100));
          updateProgress(overall);
        }, controller.signal);
        const url = uploaded.url ?? uploaded.data?.url;
        const fileId = uploaded.fileId ?? uploaded.id ?? uploaded.data?.fileId;
        if (!url || !fileId) throw new Error('Upload did not return a usable attachment');
        metas.push({ fileId, url, fileType: draft.fileType, fileName: draft.file.name, fileSize: draft.file.size });
        completed += 1;
        updateProgress(Math.round((completed / total) * 100));
      } catch (err: any) {
        firstError = firstError ?? err;
        break;
      } finally {
        if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
      }
    }

    if (firstError || metas.length !== drafts.length) {
      setMessages(previous => previous.map(item => item.id === pendingId ? { ...item, pending: false, uploading: false, failed: true } : item));
      showToast?.({ type: 'error', title: 'Upload failed', message: errorMessage(firstError, { action: 'upload the attachment', context: 'file', fallback: 'Tap retry to upload again.' }) });
      return;
    }

    try {
      const result = await apiPost<any>('/api/messages/send', { conversationId: sendConv, content, type: metas[0]?.fileType || 'TEXT', attachments: metas, replyToId, channelLinkPreview: 'off' }, token);
      const saved = normalizeMessage(result.data ?? result.message ?? result);
      if (activeConversationRef.current === sendConv) {
        setMessages(previous => [...previous.filter(item => item.id !== pendingId && item.id !== saved.id), saved]);
      } else {
        setMessages(previous => previous.filter(item => item.id !== pendingId));
      }
      fetchConversations();
      // Free local object URLs now that the saved message uses server URLs.
      (pendingMediaRef.current[pendingId] || []).forEach(ref => { try { URL.revokeObjectURL(ref.previewUrl); } catch { /* ignore */ } });
      delete pendingMediaRef.current[pendingId];
    } catch (err: any) {
      setMessages(previous => previous.map(item => item.id === pendingId ? { ...item, pending: false, uploading: false, failed: true } : item));
      showToast?.({ type: 'error', title: 'Message not sent', message: err?.message || 'Tap retry to send again.' });
    }
  };

  /**
   * Upload every pending draft then send them as ONE message with the caption so
   * multiple media + caption produce a single logical Message row (the backend
   * Message model carries many Attachment children).
   */
  const uploadAllAndSend = async (): Promise<void> => {
    if (blockSuspendedAction()) return;
    if (!token || !activeConversation || !attachmentDrafts.length) return;
    const draftsToSend = attachmentDrafts.filter(item => item.status === 'ready' || item.status === 'failed');
    if (!draftsToSend.length) return;
    await uploadAndSendMedia(draftsToSend, messageInput.trim(), activeReply?.id);
    setIsUploadingAttachment(false);
  };

  /** Re-send a failed message. Media messages re-upload their retained files. */
  const retryFailedMessage = async (message: Message): Promise<void> => {
    if (!token || !activeConversation) return;
    if (message.type === 'KLIPY') {
      const ref = parseKlipyReference(message.content);
      if (!ref) return;
      setMessages(previous => previous.filter(item => item.id !== message.id));
      await sendSpecialMessage('KLIPY', ref, 'Sending expression');
      return;
    }
    const stored = pendingMediaRef.current[message.id];
    if (stored && stored.length) {
      const drafts: AttachmentDraft[] = stored.map(item => ({
        file: item.file,
        previewUrl: item.previewUrl,
        fileType: item.fileType,
        progress: 0,
        status: 'ready' as const,
        id: typeof crypto !== 'undefined' && crypto?.randomUUID ? crypto.randomUUID() : `draft-retry-${Date.now()}-${Math.random()}`,
      }));
      delete pendingMediaRef.current[message.id];
      setMessages(previous => previous.filter(item => item.id !== message.id));
      await uploadAndSendMedia(drafts, message.text || '', undefined, drafts.length === 1 && isCompactChatExpression({ fileType: drafts[0].fileType, fileName: drafts[0].file.name, fileSize: drafts[0].file.size }), activeConv?.type === 'channel' ? channelPreviewMode(message.channelLinkPreview) : undefined);
    } else {
      // Remove the old failed bubble when its replacement retry is initiated.
      setMessages(previous => previous.filter(item => item.id !== message.id));
      try { await sendCurrentMessage(message.text, message.attachments || [], activeConv?.type === 'channel' ? channelPreviewMode(message.channelLinkPreview) : undefined); }
      catch { /* sendCurrentMessage preserves the replacement failed bubble */ }
    }
  };

  const toggleComposerEmoji = () => {
    if (recordingState !== 'idle') return;
    if (messageSearchOpen) closeMessageSearch();
    if (composerEmojiOpen) { setComposerEmojiOpen(false); messageInputRef.current?.focus({ preventScroll: true }); return; }
    const input = messageInputRef.current;
    emojiCaretRef.current = { start: input?.selectionStart ?? messageInput.length, end: input?.selectionEnd ?? messageInput.length };
    input?.blur();
    setShowAttachmentSheet(false);
    setComposerEmojiOpen(true);
  };

  const insertComposerEmoji = (emoji: string) => {
    const caret = emojiCaretRef.current ?? { start: messageInput.length, end: messageInput.length };
    const result = insertChatEmoji(messageInput, emoji, caret.start, caret.end);
    emojiCaretRef.current = { start: result.caret, end: result.caret };
    setMessageInput(result.text);
  };

  const sendChatPanelMedia = async (media: ChatPanelMedia | RemoteExpression) => {
    if (blockSuspendedAction()) return;
    if (!token || !user || !activeConversation || !activeConv || activeConv.type === 'channel' || editingMessage ||
      recordingState !== 'idle' || isUploadingAttachment || uploadAbortRef.current ||
      expressionSendingRef.current || hasBusyDraft(attachmentDrafts)) return;
    expressionSendingRef.current = true;
    setExpressionSending(true);
    try {
      if ('slug' in media) {
        if (await sendSpecialMessage('KLIPY', referenceOf(media), 'Sending expression')) void notifyKlipyShare(token, media).catch(() => undefined);
        return;
      }
      const file = chatMediaFile(media);
      if (activeConversationRef.current !== activeConversation) return;
      const drafts = addDrafts([], [{ file, fileType: 'IMAGE' }], selected => URL.createObjectURL(selected));
      // Expressions are standalone messages, never drafts or image-editor inputs.
      // Preserve typed text, pending attachments and the open picker.
      await uploadAndSendMedia(drafts, '', undefined, true);
    } catch {
      if (activeConversationRef.current === activeConversation) showToast?.({type:'error', title:'Could not send expression', message:'Please try again.'});
    } finally {
      expressionSendingRef.current = false;
      setExpressionSending(false);
    }
  };

  const sendComposer = () => {
    if (blockSuspendedAction()) return;
    if (!activeConversation || (!messageInput.trim() && !attachmentDrafts.length)) return;
    if (activeConv?.type === 'channel') {
      if (channelPickLock.current || isUploadingAttachment || hasBusyDraft(attachmentDrafts) || (editingMessage && attachmentDrafts.length)) return;
      setShowAttachmentSheet(false); setChannelEditorOpen(false); setChannelPreviewEditorOpen(false);
    }
    const hasReadyOrFailed = attachmentDrafts.some(item => item.status === 'ready' || item.status === 'failed');
    if (hasReadyOrFailed) {
      if (editingMessage) return;
      // ONE Send action: upload all selected attachments, then send them as a
      // single message with the caption. No second send button is introduced.
      void uploadAllAndSend();
    } else {
      if (editingMessage) { void saveEditedMessage(); return; }
      void sendCurrentMessage();
    }
    // Collapse the auto-expanding composer back to a single line after sending.
    setComposerEmojiOpen(false);
    emojiCaretRef.current = null;
    resetComposerHeight();
  };

  const resetComposerHeight = () => {
    if (messageInputRef.current) {
      messageInputRef.current.style.height = 'auto';
    }
  };

  const editExistingMessage = (message: Message) => {
    if (message.type === 'KLIPY') return;
    if (blockSuspendedAction()) return;
    if (!token || !message.isOwn || message.deletedAt) return;
    setEditingMessage(message); setMessageInput(message.text); setChannelPreview(channelPreviewMode(message.channelLinkPreview));
  };

  const saveEditedMessage = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !editingMessage) return;
    const content = messageInput.trim();
    if (!content || (content === editingMessage.text && (activeConv?.type !== 'channel' || channelPreview === channelPreviewMode(editingMessage.channelLinkPreview)))) { setEditingMessage(null); setMessageInput(''); return; }
    try {
      const result = await apiPut<any>(`/api/messages/message/${editingMessage.id}`, { content, channelLinkPreview: activeConv?.type === 'channel' ? (editingMessage.attachments?.length ? 'off' : channelPreview) : undefined }, token);
      const updated = normalizeMessage(result.data ?? result);
      setMessages(previous => previous.map(item => item.id === updated.id ? { ...updated, _count: updated._count ?? item._count } : item));
    } catch (err: any) { showToast?.({ type: 'error', title: 'Edit failed', message: err?.message || 'Could not edit this message.' }); }
    finally { setEditingMessage(null); setMessageInput(''); setChannelPreview('below-large'); resetComposerHeight(); }
  };

  const deleteExistingMessage = (message: Message) => {
    if (blockSuspendedAction()) return;
    if (!token || !canDeleteMessage(message)) return;
    setDeleteForEveryone(false);
    setDeleteConfirmMessage(message);
  };

  const confirmDeleteMessage = async () => {
    if (blockSuspendedAction()) return;
    const message = deleteConfirmMessage;
    if (!token || !message || !canDeleteMessage(message)) return;
    setDeleteConfirmMessage(null);
    setDeleteForEveryone(false);
    try {
      const result = await apiDelete<any>(`/api/messages/message/${message.id}?forEveryone=${activeConv?.type === 'channel' || (deleteForEveryone && message.isOwn)}`, token);
      const deleted = normalizeMessage(result.data ?? result);
      // A deleted message is wiped from the conversation — never shown as a
      // placeholder or tombstone. Removing it from local state immediately
      // keeps the UI consistent until the authoritative `message:deleted`
      // socket event (or a re-fetch) confirms it.
      setMessages(previous => previous.filter(item => item.id !== deleted.id));
      fetchConversations();
    } catch (err: any) { showToast?.({ type: 'error', title: 'Delete failed', message: err?.message || 'Could not delete this message.' }); }
  };

  const requestDeleteSelectedMessages = () => {
    const selected = messages.filter(message => selectedMessageIds.has(message.id));
    if (!selected.length || !selected.every(canDeleteMessage)) return;
    setDeleteForEveryone(false);
    setDeleteSelectedConfirmOpen(true);
  };

  const confirmDeleteSelectedMessages = async () => {
    if (blockSuspendedAction()) return;
    if (!token) return;
    const selected = messages.filter(message => selectedMessageIds.has(message.id));
    const deletable = selected.every(canDeleteMessage) ? selected : [];
    if (!deletable.length) {
      setDeleteSelectedConfirmOpen(false);
      closeMessageSelection();
      return;
    }
    setDeleteSelectedConfirmOpen(false);
    const results: Array<PromiseSettledResult<any>> = [];
    for (let index = 0; index < deletable.length; index += 10) {
      const batch = await Promise.allSettled(deletable.slice(index, index + 10).map(message =>
        apiDelete<any>(`/api/messages/message/${message.id}?forEveryone=${activeConv?.type === 'channel' || (deleteForEveryone && message.isOwn)}`, token)
      ));
      results.push(...batch);
    }
    const deletedIds = deletable.filter((_, index) => results[index].status === 'fulfilled').map(message => message.id);
    const failedIds = deletable.filter((_, index) => results[index].status === 'rejected').map(message => message.id);
    if (deletedIds.length) {
      const deleted = new Set(deletedIds);
      setMessages(previous => previous.filter(message => !deleted.has(message.id)));
      void fetchConversations();
    }
    setSelectedMessageIds(new Set(failedIds));
    setDeleteForEveryone(false);
    if (failedIds.length) {
      showToast?.({ type: 'error', title: 'Some messages were not deleted', message: `${deletedIds.length} deleted; ${failedIds.length} could not be deleted. The remaining messages are still selected.` });
    } else {
      showToast?.({ type: 'success', title: 'Messages deleted', message: `${deletedIds.length} messages deleted.` });
    }
  };

  const startMessageLongPress = (message: Message, event?: React.PointerEvent) => {
    if (message.pending || message.deletedAt || (event?.pointerType === 'mouse' && event.button !== 0)) return;
    if (event) {
      swipeStartRef.current = { id: message.id, x: event.clientX, y: event.clientY, offset: 0 };
    }
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      swipeStartRef.current = null;
      longPressedMessageRef.current = message.id;
      if (directConversation) { messageInputRef.current?.blur(); setComposerEmojiOpen(false); }
      setSelectedMessageIds(current => current.size ? new Set([...current, message.id]) : new Set([message.id]));
      if ('vibrate' in navigator) navigator.vibrate(18);
    }, 420);
  };

  const toggleMessageSelection = (id: string) => {
    if (messages.some(message => message.id === id && (message.pending || message.deletedAt))) return;
    setSelectedMessageIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const closeMessageSelection = () => {
    setSharePanelIds([]);
    setSharePanelBusy(false);
    if (selectionHistoryRef.current) {
      selectionHistoryRef.current = false;
      window.history.back();
    }
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = null;
    longPressedMessageRef.current = null;
    swipeStartRef.current = null;
    swipeOffsetRef.current = 0;
    setSwipeOffset(null);
    setDeleteSelectedConfirmOpen(false);
    setReactionPickerMessageId(null);
    setSelectedMessageIds(new Set());
  };

  // Give message selection its own history entry. Android/system Back closes
  // selection first instead of unexpectedly navigating away from the chat.
  useEffect(() => {
    if (selectedMessageIds.size > 0 && !selectionHistoryRef.current) {
      window.history.pushState(
        { ...(window.history.state && typeof window.history.state === 'object' ? window.history.state : {}), vantaMessageSelection: true },
        '',
        window.location.href,
      );
      selectionHistoryRef.current = true;
    }
    if (selectedMessageIds.size === 0) {
      if (selectionHistoryRef.current) {
        selectionHistoryRef.current = false;
        window.history.back();
      }
      return;
    }
    const closeOnBack = () => {
      selectionHistoryRef.current = false;
      closeMessageSelection();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (sharePanelIds.length) { if (!sharePanelBusy) setSharePanelIds([]); return; }
        closeMessageSelection();
      }
    };
    window.addEventListener('popstate', closeOnBack);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('popstate', closeOnBack);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [selectedMessageIds.size, sharePanelIds.length, sharePanelBusy]);

  // Never allow the selection toolbar to leak into the conversation list.
  useEffect(() => {
    if (showMobileList || !activeConversation) {
      setDeleteSelectedConfirmOpen(false);
      closeMessageSelection();
    }
  }, [showMobileList, activeConversation]);

  const copySelectedMessages = async () => {
    const selected = messages.filter(message => selectedMessageIds.has(message.id));
    const content = selected.map(message => message.text || (message.attachments?.length ? '[Attachment]' : '')).filter(Boolean).join('\n');
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      showToast?.({ type: 'success', title: 'Copied', message: selected.length === 1 ? 'Message copied to clipboard.' : 'Messages copied to clipboard.' });
      closeMessageSelection();
    } catch {
      showToast?.({ type: 'error', title: 'Copy failed', message: 'VANTA could not access the clipboard. Please try again.' });
    }
  };

  const channelSelectedText = messages.filter(message => selectedMessageIds.has(message.id) && !message.pending && !message.deletedAt).map(message => message.text).filter(text => text?.trim()).join('\n\n');

  const shareSelectedChannelText = async () => {
    if (blockSuspendedAction() || !channelSelectedText) return;
    try {
      if (navigator.share) await navigator.share({ title: 'VANTA post text', text: channelSelectedText });
      else {
        await navigator.clipboard.writeText(channelSelectedText);
        showToast?.({ type: 'success', title: 'Text copied', message: 'Paste the post text where you want to share it.' });
      }
      closeMessageSelection();
    } catch (error: any) {
      if (error?.name !== 'AbortError') showToast?.({ type: 'error', title: 'Share failed', message: error?.message || 'Please try again.' });
    }
  };

  const copySelectedChannelText = async () => {
    if (!channelSelectedText) return;
    try {
      await navigator.clipboard.writeText(channelSelectedText);
      showToast?.({ type: 'success', title: 'Text copied', message: 'Selected post text copied to clipboard.' });
      closeMessageSelection();
    } catch {
      showToast?.({ type: 'error', title: 'Copy failed', message: 'VANTA could not access the clipboard. Please try again.' });
    }
  };

  const bookmarkChannelPost = async (message: Message) => {
    if (blockSuspendedAction() || !token || message.pending || message.deletedAt) return;
    try {
      await savePostCollection(token, [message.id], 'BOOKMARK');
      showToast?.({ type: 'success', title: 'Bookmarked' });
    } catch (error) {
      showToast?.({ type: 'error', title: 'Bookmark failed', message: error instanceof Error ? error.message : 'Please try again.' });
    }
  };

  const saveSelectedChannelPosts = async (kind: 'BOOKMARK' | 'SAVED') => {
    if (blockSuspendedAction() || !token || collectionBusyRef.current) return;
    const ids = messages.filter(message => selectedMessageIds.has(message.id) && !message.pending && !message.deletedAt).map(message => message.id);
    if (!ids.length || ids.length > 10) {
      showToast?.({ type: 'error', title: 'Select between 1 and 10 posts' });
      return;
    }
    collectionBusyRef.current = true;
    try {
      await savePostCollection(token, ids, kind);
      showToast?.({ type: 'success', title: kind === 'BOOKMARK' ? 'Bookmarked' : 'Added to Saved Messages' });
      closeMessageSelection();
    } catch (error) {
      showToast?.({ type: 'error', title: 'Could not save posts', message: error instanceof Error ? error.message : 'Please try again.' });
    } finally { collectionBusyRef.current = false; }
  };

  const openSelectedChannelAI = (mode: 'summary' | 'ask') => {
    if (blockSuspendedAction() || !token || activeConv?.type !== 'channel' || activeConv.visibility !== 'PUBLIC' || !channelSelectedText) return;
    const ids = messages.filter(message => selectedMessageIds.has(message.id) && !message.pending && !message.deletedAt).map(message => message.id);
    if (!ids.length || ids.length > 10) {
      showToast?.({ type: 'error', title: 'Select between 1 and 10 posts' });
      return;
    }
    setSharePanelMode(mode);
    setSharePanelIds(ids);
  };

  const forwardSelectedMessages = () => {
    if (blockSuspendedAction() || !token) return;
    const selected = messages.filter(message => selectedMessageIds.has(message.id) && !message.pending && !message.deletedAt);
    if (!selected.length || selected.length > 10) {
      showToast?.({ type: 'error', title: 'Choose posts to share', message: 'Select between 1 and 10 messages.' });
      return;
    }
    setSharePanelMode('forward');
    setSharePanelIds(selected.map(message => message.id));
  };

  const cancelMessageLongPress = () => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = null;
  };

  const resetCreateModal = (options?: { discardImage?: boolean }) => {
    if (!options && (isCreatingEntity || isUploadingAvatar)) return;
    const discardImage = options?.discardImage ?? true;
    const pendingFileId = createAvatarFileIdRef.current;

    // Cancel/back must discard the temporary uploaded image so it can NEVER
    // become anyone's profile picture or linger unattached on the server.
    if (discardImage && pendingFileId) {
      createAvatarFileIdRef.current = null;
      setCreateAvatarFileId(null);
      if (token) {
        apiDelete<any>(`/api/upload/files/${pendingFileId}`, token).catch(() => undefined);
      }
    }

    setCreateModalOpen(false);
    setCreateStep('details');
    setPhotoCrop(null);
    setCreateType(null);
    setAutoDeleteSeconds(0);
    setCreatorFollowers([]);
    setCreateName('');
    setCreateDescription('');
    setCreateHandle('');
    setCreateVisibility('PUBLIC');
    setCreateAvatar(null);
    setCreateAvatarError(null);
    setCreateValidationError(null);
    setMemberSearch('');
    setMemberSearchResults([]);
    setSelectedMembers([]);
  };

  const handleOpenCreateModal = (type: 'group' | 'channel') => {
    if (blockSuspendedAction()) return;
    setCreateType(type);
    setCreateStep('details');
    setCreateModalOpen(true);
    setAutoDeleteSeconds(0);
    if (token) {
      setFollowersLoading(true);
      apiGet<any>('/api/profiles/me/followers?limit=100', token)
        .then(result => { const items = result?.items ?? result?.data?.items ?? []; setCreatorFollowers(items); setMemberSearchResults(items.filter((item: any) => item.id !== user?.id)); })
        .catch(() => setCreatorFollowers([]))
        .finally(() => setFollowersLoading(false));
    }
    setCreateAvatar(null);
    setCreateAvatarError(null);
    setCreateValidationError(null);
    setSelectedMembers(
      user?.id
        ? [{
            id: user.id,
            username: user.username ?? user.fullName ?? 'You',
            avatar: user.avatar ?? undefined,
            fullName: user.fullName ?? user.username ?? 'You',
          }]
        : []
    );
  };

  const handleSearchMembers = useCallback((query: string) => {
    setMemberSearch(query);
    const normalized = query.trim().toLowerCase();
    setMemberSearchResults(creatorFollowers.filter((item: any) => item.id !== user?.id && !selectedMembers.some((member) => member.id === item.id) && (!normalized || String(item.username || '').toLowerCase().includes(normalized) || String(item.fullName || '').toLowerCase().includes(normalized))));
  }, [creatorFollowers, user?.id, selectedMembers]);

  /**
   * Create Group / Create Channel image upload.
   *
   * This intentionally uses the dedicated TEMP ENTITY endpoint
   * (`POST /api/upload/entity-avatar`), which stores the asset as an isolated
   * `group-avatar` / `channel-avatar` file owned by the user. It never calls
   * the profile avatar endpoint (`/api/upload/avatar`) and can never change
   * the user's personal profile picture. If the flow is cancelled the file is
   * deleted again; if the flow completes it is linked to the new record.
   */
  const handleCreateImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !token || !createType) return;

    const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp', 'image/tiff', 'image/heic', 'image/heif'];
    const extension = (file.name.split('.').pop() || '').toLowerCase();
    const imageTypes: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif' };
    const expectedType = imageTypes[extension];
    const uploadFile = expectedType && !ACCEPTED.includes(file.type) ? new File([file], file.name, { type: expectedType, lastModified: file.lastModified }) : file;
    const MAX_SIZE = 5 * 1024 * 1024;
    if (!ACCEPTED.includes(uploadFile.type)) {
      setCreateAvatarError('Please choose a JPG, PNG, WebP, GIF, AVIF, BMP, TIFF or HEIC image.');
      return;
    }
    if (file.size > MAX_SIZE) {
      setCreateAvatarError('This image is larger than 5MB. Please choose a smaller file.');
      return;
    }

    setCreateAvatarError(null);
    setPhotoCrop({ kind: 'create', file: uploadFile });
  };

  const uploadCroppedCreateAvatar = async (uploadFile: File) => {
    if (!token || !createType || !createModalOpen) return;
    setIsUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append('avatar', uploadFile);
      formData.append('entityType', createType === 'group' ? 'group' : 'channel');
      const uploadResult = await apiUpload<{ url: string; id?: string; file?: { id?: string } }>(
        '/api/upload/entity-avatar',
        formData,
        token
      );
      const url = uploadResult.url;
      const fileId = uploadResult.id ?? uploadResult.file?.id ?? null;
      const previousFileId = createAvatarFileIdRef.current;
      if (previousFileId && previousFileId !== fileId) void apiDelete<any>(`/api/upload/files/${previousFileId}`, token).catch(() => undefined);
      setCreateAvatar(url);
      createAvatarFileIdRef.current = fileId;
      setCreateAvatarFileId(fileId);
    } catch (error: any) {
      setCreateAvatarError(errorMessage(error, { action: 'upload the image', context: 'photo', fallback: 'The image could not be uploaded right now.' }));
    } finally {
      setIsUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  };

  const previousCreateStep = () => {
    if (isCreatingEntity || isUploadingAvatar) return;
    if (createStep === 'people') setCreateStep(createType === 'channel' ? 'settings' : 'details');
    else if (createStep === 'settings') setCreateStep('details');
    else resetCreateModal();
  };
  createBackRef.current = () => {
    if (autoDeleteMenuOpen) {
      setAutoDeleteMenuOpen(false);
      autoDeleteTriggerRef.current?.focus({ preventScroll: true });
    } else previousCreateStep();
  };
  const advanceCreateStep = () => {
    if (!createName.trim()) { setCreateValidationError('Please enter a name.'); return; }
    if (createStep === 'details') setCreateStep(createType === 'channel' ? 'settings' : 'people');
    else if (createStep === 'settings') setCreateStep('people');
    else void handleCreateEntity();
  };
  const handleCreateEntity = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !createType) return;
    if (!createName.trim()) {
      setCreateValidationError(`Please give your new ${createType} a name.`);
      return;
    }
    setCreateValidationError(null);

    setIsCreatingEntity(true);
    try {
      const endpoint = createType === 'group' ? '/api/groups' : '/api/channels';
      const payload = {
        name: createName.trim(),
        description: createDescription.trim() || undefined,
        avatar: createAvatar || undefined,
        memberIds: selectedMembers.filter((member) => member.id !== user?.id).map((member) => member.id),
        ...(createType === 'group' ? { autoDeleteSeconds } : {}),
        ...(createType === 'channel' ? { handle: createHandle.trim().replace(/^@/, '') || undefined, visibility: createVisibility } : {}),
      };

      const created = await apiPost<any>(endpoint, payload, token);
      const entityId = created.id ?? created.group?.id ?? created.channel?.id ?? created.conversationId;

      // Bind the temporary group/channel photo to the NEW record — it belongs
      // to the Group/Channel avatar, NEVER to the user's profile.
      const pendingFileId = createAvatarFileIdRef.current;
      if (pendingFileId && entityId) {
        createAvatarFileIdRef.current = null;
        setCreateAvatarFileId(null);
        apiPost<any>('/api/upload/link', {
          fileId: pendingFileId,
          recordType: createType === 'group' ? 'Group' : 'Channel',
          recordId: entityId,
          category: createType === 'group' ? 'group-avatar' : 'channel-avatar',
        }, token).catch(() => undefined);
      }

      const newConversation = {
        id: created.conversationId ?? created.id ?? created.conversation?.id,
        type: createType,
        name: created.name ?? createName.trim(),
        avatar: created.avatar ?? createAvatar ?? undefined,
        unread: 0,
        online: false,
        entityId,
        currentRole: 'OWNER',
        description: created.description ?? createDescription.trim(),
        memberCount: created._count?.members ?? created.members?.length,
      };

      setConversations(prev => [newConversation, ...prev]);
      setNewMessageOpen(false);
      handleSelectConversation(newConversation.id);
      resetCreateModal({ discardImage: false });
      showToast?.({
        type: 'success',
        title: createType === 'group' ? 'Group created' : 'Channel created',
        message: `${createName.trim()} is now ready for conversation.`,
      });
    } catch (error: any) {
      // The group/channel was never created — discard the temporary image so
      // it can never become anyone's profile picture.
      const pendingFileId = createAvatarFileIdRef.current;
      if (pendingFileId && token) {
        createAvatarFileIdRef.current = null;
        setCreateAvatarFileId(null);
        apiDelete<any>(`/api/upload/files/${pendingFileId}`, token).catch(() => undefined);
      }
      // Normalize the failure into human copy and keep the modal open with the
      // user's typed name intact so they can correct the field and retry.
      const friendly = friendlyError(error, {
        action: createType === 'group' ? 'create the group' : 'create the channel',
        context: createType,
      });
      setCreateValidationError(friendly.message);
      showToast?.({
        type: 'error',
        title: friendly.title,
        message: friendly.message,
      });
    } finally {
      setIsCreatingEntity(false);
    }
  };

  const handleNewGroup = () => handleOpenCreateModal('group');

  const handleNewChannel = () => handleOpenCreateModal('channel');

  const handleNewChatSearch = async (value: string) => {
    setNewChatSearch(value);
    const requestId = ++newChatSearchRequestRef.current;
    if (newChatSearchTimerRef.current) clearTimeout(newChatSearchTimerRef.current);
    setNewChatResults([]);
    if (!token || value.trim().length < 2) { setNewChatSearching(false); return; }
    setNewChatSearching(true);
    newChatSearchTimerRef.current = setTimeout(async () => {
      try { const result = await apiGet<any>(`/api/search?q=${encodeURIComponent(value.trim())}&type=users`, token); if (requestId === newChatSearchRequestRef.current) setNewChatResults((result?.results?.users ?? result?.data?.users ?? result?.users ?? (Array.isArray(result) ? result : [])).filter((item: any) => item.id !== user?.id)); } catch { if (requestId === newChatSearchRequestRef.current) setNewChatResults([]); } finally { if (requestId === newChatSearchRequestRef.current) setNewChatSearching(false); }
    }, 250);
  };
  const handleNewChat = async (person: any) => {
    if (!token) return;
    try { const result = await apiPost<any>('/api/messages/start', { participantIds: [person.id] }, token); const id = result.conversation?.id ?? result.id; await fetchConversations(); setNewChatSearch(''); setNewChatResults([]); handleSelectConversation(id); } catch (err: any) { if (err?.message?.includes('Contact approval required')) { router.push('/chat/requests?to=' + encodeURIComponent(person.username || '')); return; } showToast?.({ type: 'error', title: 'Could not start chat', message: err?.message || 'Please try again.' }); }
  };

  const filteredConversations = useMemo(() => conversations.filter(conv => {
    const matchesFilter = filter === 'all' || (filter === 'unread' ? conv.unread > 0 : conv.type === filter);
    const query = debouncedSearch.toLowerCase();
    return matchesFilter && (!query || conv.name.toLowerCase().includes(query) || conv.username?.toLowerCase().includes(query) || conv.lastMessage?.text.toLowerCase().includes(query));
  }), [conversations, filter, debouncedSearch]);

  const activeConv = conversations.find(c => c.id === activeConversation);
  const messagePresentation = useMemo(() => new Map(messages.map(message => {
    const text = activeConv?.type === 'channel' && message.channelLinkPreview != null ? message.text : visibleMessageText(message);
    return [message.id, { text, quote: chatQuoteOf(message), links: chatMediaLinksOf(text) }] as const;
  })), [messages, activeConv?.type]);
  // The history owns scrolling. Reflow of the reserved header/footer (keyboard,
  // selection, reply or draft) should keep a reader at the newest edge only
  // when they were already following it. Older history stays at its own offset.
  useLayoutEffect(() => {
    const viewport = messagesViewportRef.current;
    if (activeConv?.type !== 'direct' || !viewport || showMobileList || typeof ResizeObserver === 'undefined') return;
    if (directScrollGeometryRef.current?.viewport !== viewport) rememberDirectScroll(viewport);
    const observer = new ResizeObserver(() => {
      const height = viewport.clientHeight;
      const scrollHeight = viewport.scrollHeight;
      const previous = directScrollGeometryRef.current;
      if (!height || previous?.viewport !== viewport || (height === previous.height && scrollHeight === previous.content)) return;
      let preservedAnchor: NonNullable<ReturnType<typeof captureChatAnchor>> | undefined;
      if (initialScrollDoneRef.current && wasNearBottomRef.current) viewport.scrollTop = viewport.scrollHeight;
      else if (initialScrollDoneRef.current) {
        // Restore the same visible message across IME, media and header reflow.
        // A temporary clamp must not turn a history reader into a live follower.
        if (previous.anchor && restoreChatAnchor(viewport, previous.anchor)) preservedAnchor = previous.anchor;
        else viewport.scrollTop = previous.top;
      }
      // Keep the original anchor even if the browser temporarily clamps the
      // restored scrollTop; a later keyboard resize can make it reachable again.
      rememberDirectScroll(viewport, preservedAnchor);
      if (initialScrollDoneRef.current) setAwayFromLatest(!isChatNearBottom(viewport));
    });
    observer.observe(viewport);
    if (messagesContentRef.current) observer.observe(messagesContentRef.current);
    return () => {
      observer.disconnect();
      if (directScrollGeometryRef.current?.viewport === viewport) directScrollGeometryRef.current = null;
    };
  }, [activeConversation, activeConv?.type, showMobileList, rememberDirectScroll]);
  useEffect(()=>{
    const viewport=messagesViewportRef.current;
    if(!token||!activeConversation||activeConv?.type!=='channel'||!viewport||showMobileList||detailsOpen||typeof IntersectionObserver==='undefined')return;
    const pending=new Set<string>();let timer:ReturnType<typeof setTimeout>|undefined;let disposed=false;let sending=false;
    const flush=async()=>{
      if(disposed||sending)return;
      const ids=Array.from(pending).slice(0,50);ids.forEach(id=>pending.delete(id));
      if(!ids.length)return;
      sending=true;
      try {
        const response=await apiPost<{counts:Record<string,number>}>(`/api/messages/${activeConversation}/channel-views`,{messageIds:ids},token);
        if(!disposed&&activeConversationRef.current===activeConversation){
          Object.keys(response.counts).forEach(id=>viewedPosts.current.add(id));setChannelViewCounts(old=>({...old,...response.counts}));
        }
      }catch{/* Do not count failed requests locally; retry on the next visibility change. */}
      finally{sending=false;if(!disposed&&pending.size)timer=setTimeout(()=>{timer=undefined;void flush();},800);}
    };
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const id=(entry.target as HTMLElement).dataset.channelPost;
        if(id&&entry.isIntersecting&&entry.intersectionRect.height>=Math.min(100,entry.boundingClientRect.height)&&!viewedPosts.current.has(id))pending.add(id);
      }
      if(pending.size&&!timer&&!sending)timer=setTimeout(()=>{timer=undefined;void flush();},800);
    },{root:viewport,threshold:[0,0.1,0.5,1]});
    viewport.querySelectorAll('[data-channel-post]').forEach(node=>observer.observe(node));
    return()=>{disposed=true;observer.disconnect();if(timer)clearTimeout(timer);};
  },[activeConversation,activeConv?.type,token,messages,showMobileList,detailsOpen]);
  const activeCommunitySettings = communityChatSettings?.conversationId === activeConversation ? communityChatSettings : null;
  const visibleReactions = activeConv?.type === 'direct' ? [...COMMUNITY_REACTIONS] : activeCommunitySettings?.allowedReactions ?? [];
  const canPublish = activeConv?.type !== 'channel' || activeConv.channelCanPublish === true || ['OWNER', 'ADMIN', 'MODERATOR'].includes(activeConv.currentRole || '');
  const canDeleteMessage = (message: Message) => !message.pending && !message.deletedAt && (activeConv?.type !== 'channel' || message.isOwn || activeConv.currentRole === 'OWNER' || (['ADMIN', 'MODERATOR'].includes(activeConv.currentRole || '') && activeConv.channelCanModerateDelete === true));
  const selectedMessages = messages.filter(message => selectedMessageIds.has(message.id));
  // On entering selection keep the selected message visible if the action
  // footer reduces the available history height. Do not scroll on multi-select.
  const firstSelectedId = selectedMessageIds.size === 1 ? selectedMessages[0]?.id : undefined;
  useLayoutEffect(() => {
    if ((activeConv?.type !== 'direct' && activeConv?.type !== 'channel') || !firstSelectedId) return;
    const viewport = messagesViewportRef.current;
    const row = document.getElementById(`message-${firstSelectedId}`);
    if (!viewport || !row || !viewport.contains(row)) return;
    const bounds = viewport.getBoundingClientRect();
    const messageBounds = row.getBoundingClientRect();
    if (messageBounds.top < bounds.top || messageBounds.bottom > bounds.bottom) {
      wasNearBottomRef.current = false;
      scrollChatMessage(viewport, row, 'center');
      if (activeConv.type === 'direct') rememberDirectScroll(viewport);
    }
  }, [activeConv?.type, firstSelectedId, rememberDirectScroll]);
  const selectedReactionMessage = selectedMessages.length === 1 && !selectedMessages[0].pending && !selectedMessages[0].deletedAt ? selectedMessages[0] : null;
  const canDeleteSelection = selectedMessages.length > 0 && selectedMessages.every(canDeleteMessage);
  const canEditSelection = selectedMessages.length === 1 && selectedMessages[0].isOwn && selectedMessages[0].type !== 'KLIPY' && !selectedMessages[0].pending && !selectedMessages[0].deletedAt && canPublish;
  const selectableChannelPosts = activeConv?.type === 'channel' ? messages.filter(message => !message.pending && !message.deletedAt) : [];
  const allChannelPostsSelected = selectableChannelPosts.length > 0 && selectableChannelPosts.every(message => selectedMessageIds.has(message.id));

  // Private 1-to-1 voice/video calling (WebRTC + Socket.IO signaling). The call
  // session itself is owned by the global CallProvider so incoming calls and
  // the in-call UI work on every page. This page only tells the provider which
  // conversation is open so outgoing calls know their target.
  const { chatCalls, setCallTarget } = useCalls();
  useChatSystemBars(Boolean(activeConversation && activeConv?.type === 'direct' && !showMobileList &&
    selectedMessageIds.size === 0 && !messageSearchOpen && !searchingMessages && messageSearchResults.length === 0 &&
    !detailsOpen && !directMenuOpen && !callMenuOpen && !mediaViewer && !showAttachmentSheet && !contactPickerOpen &&
    !pollDraft && !deleteConfirmMessage && !deleteSelectedConfirmOpen && !blockConfirmOpen && !leaveDialog &&
    !createModalOpen && !editEntityOpen && chatCalls.status === 'idle'));


  useEffect(() => {
    setCallTarget({
      activeConversationId: activeConversation,
      isDirect: activeConv?.type === 'direct',
      peerPartnerId: activeConv?.partnerId,
      peerName: activeConv?.name,
      peerAvatar: activeConv?.avatar,
    });
  }, [activeConversation, activeConv, setCallTarget]);

  // The moment a call leaves the idle state the in-call overlay appears, so the
  // call-type menu must disappear with it (prevents a stale floating menu).
  useEffect(() => {
    if (chatCalls.status !== 'idle') { setCallMenuOpen(false); setDirectMenuOpen(false); }
  }, [chatCalls.status]);
  const isManagedOwner = Boolean(managedEntity?.ownerId && managedEntity.ownerId === user?.id);
  const isGroupPrivileged = activeConv?.type === 'group' && (isManagedOwner || ['OWNER', 'ADMIN'].includes(activeConv.currentRole || ''));
  const isChannelPrivileged = activeConv?.type === 'channel' && (isManagedOwner || ['OWNER', 'ADMIN'].includes(activeConv.currentRole || ''));
  const canEditEntityInfo = Boolean(isGroupPrivileged || (isChannelPrivileged && (isManagedOwner || activeConv?.currentRole === 'OWNER' || managedEntity?.permissions?.manageChannelInfo !== false)));
  const canManageEntityMembers = Boolean(isGroupPrivileged || (isChannelPrivileged && (isManagedOwner || activeConv?.currentRole === 'OWNER' || managedEntity?.permissions?.manageSubscribers !== false)));
  const canEditEntity = Boolean(isGroupPrivileged || isChannelPrivileged);
  const canRemoveEntityMembers = activeConv?.type === 'group' ? isGroupPrivileged : canManageEntityMembers;
  const canManageEntityPermissions = activeConv?.type === 'group' ? isGroupPrivileged : activeConv?.type === 'channel' && isManagedOwner;
  const canViewEntityInsights = Boolean(activeConv && activeConv.type !== 'direct' && (isManagedOwner || ['OWNER', 'ADMIN'].includes(activeConv.currentRole || '')));
  const managedPermissions = activeConv?.type === 'channel'
    ? [
        ['postMessages', 'Post messages'],
        ['editMessages', 'Edit messages'],
        ['deleteMessages', 'Delete messages'],
        ['manageChannelInfo', 'Manage channel info'],
        ['manageSubscribers', 'Manage subscribers'],
      ]
    : [
        ['sendMessages', 'Send messages'], ['sendMedia', 'Send media'], ['sendLinks', 'Send links'],
        ['addMembers', 'Add members'], ['pinMessages', 'Pin messages'],
      ];
  // Plain-language, enforced description for every permission toggle. Defaults
  // are always the safe, current VANTA behaviour — toggling only ever expands a
  // capability to members (or restricts admins) and is checked on the server.
  const permissionHints: Record<string, string> = activeConv?.type === 'channel'
    ? {
        postMessages: 'Members can publish posts to the channel.',
        editMessages: 'Administrators can edit any member’s post.',
        deleteMessages: 'Administrators can remove any member’s post.',
        manageChannelInfo: 'Administrators can change the name, description and photo.',
        manageSubscribers: 'Administrators can add or remove subscribers.',
      }
    : {
        sendMessages: 'Members can send messages.',
        sendMedia: 'Members can send photos and videos.',
        sendLinks: 'Members can send links.',
        addMembers: 'Members can add new people to the group.',
        pinMessages: 'Members can pin messages.',
      };
  // Only show content already loaded for this conversation; never imply that
  // this is a server-side archive or expose attachments from another chat.
  const profileMessages = detailsOpen && activeConv?.type !== 'direct'
    ? messages.filter(message => !message.deletedAt && !message.pending && (!message.conversationId || message.conversationId === activeConv?.id))
    : [];
  const sharedAttachments = profileMessages.flatMap(message => (message.attachments || []).map(attachment => ({ ...attachment, messageId: message.id }))).filter(attachment => Boolean(attachment.url));
  const profileMedia = sharedAttachments.filter(attachment => ['IMAGE', 'VIDEO'].includes(attachment.fileType));
  const profileFiles = sharedAttachments.filter(attachment => !['IMAGE', 'VIDEO'].includes(attachment.fileType));
  const profileLinks = Array.from(new Set(profileMessages.flatMap(message => visibleMessageText(message).match(/https?:\/\/[^\s<>"']+/gi) || [])))
    .flatMap(link => {
      try {
        const url = new URL(link.replace(/[.,!?;:)\]]+$/, ''));
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? [{ href: url.href, host: url.hostname }] : [];
      } catch { return []; }
    });
  const directArchive = detailsOpen && activeConv?.type === 'direct' ? buildDirectArchive(messages.map(message => ({ ...message, text: visibleMessageText(message) })), activeConv.id) : { media: [], files: [], links: [] };
  const profileIsOwner = isManagedOwner || activeConv?.currentRole === 'OWNER';
  const profilePeople = activeConv?.type === 'channel'
    ? (managedEntity?.members || []).filter((member: any) => ['OWNER', 'ADMIN', 'MODERATOR'].includes(member.role))
    : (managedEntity?.members || activeConv?.participants || []);
  const visibleBrowserPeople = memberBrowserOpen ? profilePeople.filter((member: any) => {
    const person = member.user || member;
    const query = memberBrowserQuery.trim().toLowerCase();
    return !query || `${person.fullName || ''} ${person.username || ''} ${member.role || ''}`.toLowerCase().includes(query);
  }) : [];
  const profileMemberCount = managedEntity?._count?.members ?? activeConv?.memberCount ?? (activeConv?.type === 'group' ? activeConv?.participants?.length : undefined);
  const closeProfileToChat = () => closeChatSubview(() => setDetailsOpen(false));
  const openProfileSearch = () => {
    closeProfileToChat();
    openMessageSearch();
  };

  const toggleMemberSelection = (member: any) => {
    setSelectedMembers(prev =>
      prev.some((item) => item.id === member.id)
        ? prev.filter((item) => item.id !== member.id)
        : [...prev, member]
    );
  };

  const openEntityEditor = async (initialTab: ChannelManagementTab | 'hub' = 'hub') => {
    if (!token || !activeConv || !canEditEntity || activeConv.type === 'direct') return;
    const conversationId = activeConv.id;
    const requestId = ++entityInfoRequestRef.current;
    try {
      const entityId = activeConv.entityId || activeConv.id;
      const entity = await apiGet<any>(`/api/${activeConv.type === 'group' ? 'groups' : 'channels'}/${entityId}`, token);
      if (entityInfoRequestRef.current !== requestId || activeConversationRef.current !== conversationId) return;
      setEditEntityId(entity.id || entityId);
      setEditName(entity.name || activeConv.name);
      setEditDescription(entity.description || '');
      setEditAvatar(entity.avatar || activeConv.avatar || null);
      setEditVisibility(entity.visibility || 'PUBLIC');
      setEditHandle(entity.handle || '');
      setManagedEntity(entity);
      setPermissionDraft(entity.permissions || {});
      setManagementSearch('');
      setManagementResults([]);
      setManagementMemberFilter('all');
      setOwnershipConfirm(null);
      setOwnershipAcknowledged(false);
      setEntitySettingsTab(initialTab === 'info' && !canEditEntityInfo ? 'people' : initialTab);
      setEditEntityOpen(true);
      pushChatView('settings');
    } catch (err: any) {
      if (entityInfoRequestRef.current === requestId && activeConversationRef.current === conversationId) showToast?.({ type: 'error', title: `Could not open ${activeConv.type} settings`, message: err?.message || 'Please try again.' });
    }
  };

  const uploadEntityAvatar = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !token || !activeConv || !editEntityId || !canEditEntityInfo) return;
    if (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) { showToast?.({ type: 'error', title: 'Choose an image up to 5MB' }); return; }
    setPhotoCrop({ kind: 'edit', file, entityId: editEntityId, conversationId: activeConv.id });
  };

  const uploadCroppedEntityAvatar = async (file: File, target: NonNullable<typeof photoCrop>) => {
    if (!token || !activeConv || !editEntityId || !canEditEntityInfo || !editEntityOpen || target.entityId !== editEntityId || target.conversationId !== activeConv.id) return;
    const conversationId = activeConv.id;
    setIsUploadingAvatar(true);
    try {
      const form = new FormData(); form.append('avatar', file);
      const uploaded = await apiUpload<any>(`/api/upload/${activeConv.type === 'group' ? 'groups' : 'channels'}/${editEntityId}/avatar`, form, token);
      if (activeConversationRef.current === conversationId) setEditAvatar(uploaded.url ?? uploaded.data?.url);
    } catch (err: any) { showToast?.({ type: 'error', title: 'Photo upload failed', message: errorMessage(err, { action: 'upload the photo', context: 'photo', fallback: 'Please choose another image.' }) }); }
    finally { setIsUploadingAvatar(false); }
  };

  const saveEntityChanges = async () => {
    if (!token || !activeConv || !editEntityId || !editName.trim() || !canEditEntityInfo || entitySaveInFlightRef.current) return;
    const conversationId = activeConv.id;
    const requestId = entityInfoRequestRef.current;
    entitySaveInFlightRef.current = true;
    setIsSavingEntity(true);
    try {
      const updated = await apiPut<any>(`/api/${activeConv.type === 'group' ? 'groups' : 'channels'}/${editEntityId}`, { name: editName.trim(), description: editDescription.trim(), avatar: editAvatar, ...(activeConv.type === 'channel' ? { visibility: editVisibility, handle: editHandle.trim().replace(/^@/, '') } : {}) }, token);
      if (entityInfoRequestRef.current !== requestId || activeConversationRef.current !== conversationId) return;
      setConversations(previous => previous.map(item => item.id === conversationId ? { ...item, name: updated.name || editName.trim(), description: updated.description ?? editDescription.trim(), avatar: updated.avatar ?? editAvatar ?? undefined } : item));
      setManagedEntity(updated);
      closeChatSubview(() => setEditEntityOpen(false));
      showToast?.({ type: 'success', title: `${activeConv.type === 'group' ? 'Group' : 'Channel'} updated`, message: 'Changes are visible throughout Chat.' });
    } catch (err: any) {
      if (entityInfoRequestRef.current === requestId && activeConversationRef.current === conversationId) showToast?.({ type: 'error', title: 'Changes not saved', message: errorMessage(err, { action: 'save the changes', context: activeConv?.type === 'channel' ? 'channel' : 'group', fallback: 'Please try again.' }) });
    } finally {
      entitySaveInFlightRef.current = false;
      setIsSavingEntity(false);
    }
  };

  const searchManagementUsers = async (value: string) => {
    const requestId = ++managementSearchRequestRef.current;
    const conversationId = activeConversationRef.current;
    setManagementSearch(value);
    if (!token || value.trim().length < 2) { setManagementResults([]); return; }
    try {
      const result = await apiGet<any>(`/api/search?q=${encodeURIComponent(value.trim())}&type=users`, token);
      const users = result?.results?.users ?? result?.data?.users ?? result?.users ?? (Array.isArray(result) ? result : []);
      if (managementSearchRequestRef.current !== requestId || activeConversationRef.current !== conversationId) return;
      const memberIds = new Set((managedEntity?.members || []).map((member: any) => member.userId));
      setManagementResults(users.filter((person: any) => person.id !== user?.id && !memberIds.has(person.id)));
    } catch {
      if (managementSearchRequestRef.current === requestId && activeConversationRef.current === conversationId) setManagementResults([]);
    }
  };

  const updateManagedMembers = async (memberIds: string[], successMessage: string) => {
    if (!token || !activeConv || !editEntityId || !canManageEntityMembers || managementBusy) return;
    const conversationId = activeConv.id;
    const requestId = entityInfoRequestRef.current;
    const existingIds = (managedEntity?.members || []).map((member: any) => member.userId).filter(Boolean);
    if (!canRemoveEntityMembers && existingIds.some((id: string) => !memberIds.includes(id))) return;
    setManagementBusy('members');
    try {
      const updated = await apiPut<any>(`/api/${activeConv.type === 'group' ? 'groups' : 'channels'}/${editEntityId}`, { memberIds }, token);
      if (entityInfoRequestRef.current !== requestId || activeConversationRef.current !== conversationId) return;
      setManagedEntity(updated);
      setConversations(previous => previous.map(item => item.id === conversationId ? { ...item, memberCount: updated._count?.members ?? updated.members?.length ?? item.memberCount } : item));
      setManagementSearch(''); setManagementResults([]);
      showToast?.({ type: 'success', title: successMessage, message: 'Membership has been updated.' });
    } catch (err: any) {
      if (entityInfoRequestRef.current === requestId && activeConversationRef.current === conversationId) showToast?.({ type: 'error', title: 'Membership not changed', message: err?.message || 'Please try again.' });
    } finally { setManagementBusy(null); }
  };

  const addManagedMember = (person: any) => {
    if (!person?.id || (managedEntity?.members || []).some((member: any) => member.userId === person.id)) return;
    void updateManagedMembers([...(managedEntity?.members || []).map((member: any) => member.userId), person.id], `${person.username || 'Member'} added`);
  };

  const requestMemberAction = (member: any, role: 'REMOVE' | 'MEMBER' | 'ADMIN' | 'MODERATOR') => {
    if (!activeConv || !editEntityId || managementBusy || !member?.userId || member.userId === user?.id || member.userId === managedEntity?.ownerId) return;
    setMemberAction({ userId: member.userId, username: member.user?.username || 'member', conversationId: activeConv.id, requestId: entityInfoRequestRef.current, role });
  };
  const removeManagedMember = (member: any) => {
    if (canRemoveEntityMembers) requestMemberAction(member, 'REMOVE');
  };
  const changeManagedRole = (member: any, role: string) => {
    if ((activeConv?.type === 'group' && isGroupPrivileged || activeConv?.type === 'channel' && isManagedOwner) && (role === 'MEMBER' || role === 'ADMIN' || role === 'MODERATOR')) requestMemberAction(member, role);
  };
  useEffect(() => { setMemberAction(null); }, [editEntityOpen, editEntityId, entitySettingsTab, activeConv?.id]);

  const confirmMemberAction = async () => {
    const action = memberAction;
    setMemberAction(null);
    if (!action || !token || !editEntityOpen || !activeConv || !editEntityId || managementBusy || activeConv.id !== action.conversationId || entityInfoRequestRef.current !== action.requestId || action.userId === user?.id || action.userId === managedEntity?.ownerId) return;
    const member = (managedEntity?.members || []).find((item: any) => item.userId === action.userId);
    if (!member) return;
    if (action.role === 'REMOVE') {
      const elevated = ['OWNER', 'ADMIN', 'MODERATOR'].includes(member.role);
      if (!canRemoveEntityMembers || elevated && !isManagedOwner) return;
      await updateManagedMembers((managedEntity?.members || []).filter((item: any) => item.userId !== member.userId).map((item: any) => item.userId), `${action.username} removed`);
      return;
    }
    if (activeConv.type === 'group' ? !isGroupPrivileged : activeConv.type !== 'channel' || !isManagedOwner) return;
    const role = action.role;
    const conversationId = activeConv.id;
    const requestId = entityInfoRequestRef.current;
    setManagementBusy(member.userId);
    try {
      const updated = await apiPut<any>(`/api/${activeConv.type === 'group' ? 'groups' : 'channels'}/${editEntityId}`, { memberRoles: { [member.userId]: role } }, token);
      if (entityInfoRequestRef.current !== requestId || activeConversationRef.current !== conversationId) return;
      setManagedEntity(updated);
      showToast?.({ type: 'success', title: 'Administrator access updated', message: 'The new role is active.' });
    } catch (err: any) {
      if (entityInfoRequestRef.current === requestId && activeConversationRef.current === conversationId) showToast?.({ type: 'error', title: 'Role not changed', message: err?.message || 'Please try again.' });
    }
    finally { setManagementBusy(null); }
  };

  const defaultPermission = (key: string) => key === 'reactionsEnabled' || key.startsWith('reaction_') || (activeConv?.type === 'channel' ? ['deleteMessages', 'manageChannelInfo', 'manageSubscribers'].includes(key) : ['sendMessages', 'sendMedia', 'sendLinks'].includes(key));
  const toggleManagedPermission = (key: string) => {
    if (!canManageEntityPermissions || !managedPermissions.some(([permission]) => permission === key)) return;
    setPermissionDraft(previous => ({ ...previous, [key]: !(previous[key] ?? defaultPermission(key)) }));
  };
  const saveCommunityPermissions = async () => {
    if (!token || !activeConv || activeConv.type === 'direct' || !editEntityId || !canManageEntityPermissions || entitySaveInFlightRef.current) return;
    const conversationId = activeConv.id;
    const requestId = entityInfoRequestRef.current;
    entitySaveInFlightRef.current = true;
    setIsSavingEntity(true);
    try {
      const updated = await apiPut<any>(`/api/${activeConv.type === 'group' ? 'groups' : 'channels'}/${editEntityId}`, { permissions: permissionDraft }, token);
      if (entityInfoRequestRef.current !== requestId || activeConversationRef.current !== conversationId) return;
      setManagedEntity(updated);
      setPermissionDraft(updated.permissions || {});
      const permissions = updated.permissions || {};
      void fetchConversations();
      setCommunityChatSettings(previous => ({ conversationId, allowedReactions: permissions.reactionsEnabled === false ? [] : COMMUNITY_REACTIONS.filter((_, index) => reactionEnabled(permissions, index)), welcome: previous?.conversationId === conversationId ? previous.welcome : null }));
      showToast?.({ type: 'success', title: 'Community settings saved', message: 'Your changes are active.' });
    } catch (err: any) {
      if (entityInfoRequestRef.current === requestId && activeConversationRef.current === conversationId) showToast?.({ type: 'error', title: 'Settings not saved', message: err?.message || 'Please try again.' });
    } finally { entitySaveInFlightRef.current = false; setIsSavingEntity(false); }
  };

  const confirmOwnershipTransfer = async (password?: string, code?: string) => {
    if (!token || !activeConv || !editEntityId || !ownershipConfirm || activeConv.type === 'direct' || !isManagedOwner || managementBusy || !ownershipConfirm.userId || ownershipConfirm.userId === user?.id || (activeConv.type === 'channel' && (!ownershipAcknowledged || !password || !code || !/^\d{6}$/.test(code)))) return;
    const conversationId = activeConv.id;
    const requestId = entityInfoRequestRef.current;
    setManagementBusy('ownership');
    try {
      const endpoint = activeConv.type === 'group' ? 'groups' : 'channels';
      const updated = await apiPost<any>(`/api/${endpoint}/${editEntityId}/transfer-ownership`, { targetUserId: ownershipConfirm.userId, ...(activeConv.type === 'channel' ? {password, code} : {}) }, token, undefined, { noRetry: true });
      if (entityInfoRequestRef.current !== requestId || activeConversationRef.current !== conversationId) return;
      setManagedEntity(updated);
      setOwnershipConfirm(null);
      // The backend also broadcasts `conversations:refresh` on the socket, but a
      // local refetch makes the new owner/role state appear instantly here too.
      await fetchConversations();
      if (entityInfoRequestRef.current !== requestId || activeConversationRef.current !== conversationId) return;
      const targetName = ownershipConfirm.user?.username || 'The new owner';
      showToast?.({
        type: 'success',
        title: 'Ownership transferred',
        message: `${targetName} is now the owner of this ${activeConv.type}.`,
      });
    } catch (err: any) {
      if (entityInfoRequestRef.current === requestId && activeConversationRef.current === conversationId) showToast?.({
        type: 'error',
        title: 'Ownership transfer failed',
        message: err?.message || 'Please try again.',
      });
    } finally {
      setManagementBusy(null);
    }
  };

  if (loading) {
    return (
      <div role="status" aria-label="Loading chats" aria-busy="true" className="grid h-[var(--chat-viewport-height,100dvh)] w-screen grid-cols-1 overflow-hidden bg-[var(--background)] md:grid-cols-[minmax(300px,360px)_1fr]">
        <div className="border-r border-white/[0.08] bg-[var(--background)] p-4"><div className="h-8 w-24 animate-pulse bg-white/[0.08]" /><div className="mt-5 h-10 animate-pulse bg-white/[0.05]" />{[1,2,3,4,5].map(item => <div key={item} className="mt-4 flex gap-3"><div className="h-11 w-11 animate-pulse rounded-full bg-white/[0.06]"/><div className="flex-1"><div className="h-3 w-2/3 animate-pulse bg-white/[0.06]"/><div className="mt-2 h-3 animate-pulse bg-white/[0.04]"/></div></div>)}</div>
        <div className="hidden place-items-center md:grid"><Loader2 size={22} className="animate-spin text-white/30" /></div>
      </div>
    );
  }

  if (error && loadedConversationSession.current !== token) {
    return (
      <div role="alert" className="flex h-[var(--chat-viewport-height,100dvh)] w-screen flex-col items-center justify-center overflow-hidden bg-[var(--background)] px-5 text-center">
        <div className="w-16 h-16 rounded-2xl bg-[var(--error-bg)] border border-[var(--error-border)] flex items-center justify-center mb-4">
          <Loader2 size={24} className="text-[var(--error)]" />
        </div>
        <h3 className="text-[var(--text-primary)] font-medium text-lg mb-1">Couldn&apos;t load your chats.</h3>
        <p className="text-[var(--text-secondary)] text-sm mb-4">{error}</p>
        <button type="button" onClick={fetchConversations} className="btn-primary min-h-11 text-sm">Try again</button>
      </div>
    );
  }

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      data-chat-index={showMobileList ? "true" : undefined}
      data-chat-conversation-open={activeConversation && !showMobileList ? "true" : undefined}
      data-chat-create-open={newMessageOpen || createModalOpen ? "true" : undefined}
      data-chat-library-open={savedChatOpen ? "true" : undefined}
      className={cn(
        'chat-screen fixed inset-x-0 top-[var(--chat-viewport-offset,0px)] h-[var(--chat-viewport-height,100dvh)] bottom-auto z-10 flex min-h-0 w-full max-w-none overflow-hidden overscroll-none bg-[var(--background)]',
        'vanta-messaging-theme',
        activeConv?.type === 'direct' && !showMobileList && 'vanta-direct-screen h-[var(--chat-viewport-height,100dvh)] bottom-auto'
      )}
    >
      {/* Conversation List */}
      <div className={cn(
        'vanta-chat-list flex h-full min-h-0 min-w-0 w-full shrink-0 flex-col bg-[var(--background)] md:w-[360px] md:max-w-[38vw]',
        activeConversation && !showMobileList && 'md:border-r md:border-[var(--border)]',
        !showMobileList && 'hidden md:flex'
      )}>
        {/* Header */}
        <header className="vanta-chat-list-header">
          <h1 className="vanta-chat-list-title">Chats</h1>
          <div className="vanta-chat-list-actions">
            <button type="button" onClick={() => router.push('/chat/requests')} className="vanta-chat-list-action vanta-chat-requests-action" aria-label="Message requests">
              <UserPlus size={20} aria-hidden="true" /><span className="vanta-chat-requests-label">Requests</span>
            </button>
            <button type="button" onClick={() => setSavedChatOpen(true)} aria-label="Open saved messages and bookmarks" className="vanta-chat-list-action"><Bookmark size={21} aria-hidden="true"/></button>
            <button type="button" onClick={() => router.push('/notifications')} aria-label={notificationUnread > 0 ? `Open notifications, ${notificationUnread} unread` : 'Open notifications'} className="vanta-chat-list-action relative">
              <Bell size={21} aria-hidden="true" />
              {notificationUnread > 0 && <span aria-hidden="true" className="absolute right-0 top-0 grid h-4 min-w-4 place-items-center rounded-full bg-theme-accent-classic px-1 text-[9px] font-bold leading-none text-black">{notificationUnread > 99 ? '99+' : notificationUnread}</span>}
            </button>
          </div>
        </header>

        {/* Search */}
        <div className="vanta-chat-list-controls shrink-0">
          <div className="relative">
            <Search size={17} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
            <input
              type="search"
              aria-label="Search chats"
              autoComplete="off"
              enterKeyHint="search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search chats"
              className="vanta-chat-list-search w-full"
            />
          </div>
          <div className="vanta-chat-list-filters" role="group" aria-label="Conversation types">
            {(['all', 'direct', 'group', 'channel', 'unread'] as const).map(value => {
              const label = value === 'all' ? 'Chats' : value === 'direct' ? 'People' : value === 'group' ? 'Groups' : value === 'channel' ? 'Channels' : 'Unread';
              return <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className="vanta-chat-list-filter">{label}</button>;
            })}
          </div>
        </div>

        {selectedConversationIds.size > 0 && (
          <div className="flex min-h-11 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#171717] px-4">
            <span className="text-xs font-semibold text-white">{selectedConversationIds.size} selected</span>
            <button type="button" onClick={() => { setSelectedConversationIds(new Set()); longPressedConversationRef.current = null; }} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-theme-accent-classic hover:bg-white/[.05]">Cancel</button>
          </div>
        )}

        {deepLinkIssue && deepLinkIssue === requestedConversationId && !conversations.some(conversation => conversation.id === deepLinkIssue) && <div role="alert" className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[.08] px-4 py-3 text-xs text-white/65"><span>Could not open the requested conversation. Your other chats are still available.</span><button type="button" className="shrink-0 text-theme-accent-bright" onClick={() => void fetchConversations(true).catch(() => undefined)}>Retry</button></div>}
        {error && loadedConversationSession.current === token && <div role="status" className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[.08] px-4 py-3 text-xs text-white/65"><span>Could not refresh chats. Your loaded conversations are still available.</span><button type="button" className="shrink-0 min-h-11 px-3 text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]" onClick={() => void fetchConversations()}>Retry</button></div>}
        {/* Conversation List */}
        <PullToRefresh onRefresh={() => fetchConversations(true)} className="vanta-chat-list-scroll min-h-0 w-full flex-1 touch-pan-y" ariaLabel="Your conversations">
          {filteredConversations.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
              <MessageCircle size={28} className="text-white/10 mb-3" />
              <p className="text-sm font-medium text-[var(--text-primary)]">{searchQuery.trim() ? 'No matching chats' : filter !== 'all' ? 'No conversations in this category' : 'Your conversations start here.'}</p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">{searchQuery.trim() ? 'Try a different name or message.' : filter === 'all' ? 'Connect with people and creators on VANTA.' : 'Choose another filter to view your chats.'}</p>
            </div>
          ) : (
            filteredConversations.map((conv) => (
              <button
                key={conv.id}
                onClick={() => handleConversationRowClick(conv.id)}
                onPointerDown={event => beginConversationLongPress(conv.id, event)}
                onPointerUp={clearConversationLongPress}
                onPointerCancel={clearConversationLongPress}
                onPointerLeave={clearConversationLongPress}
                onPointerMove={trackConversationLongPress}
                onContextMenu={event => {
                  event.preventDefault();
                  clearConversationLongPress();
                  setSelectedConversationIds(current => current.has(conv.id) ? current : new Set([conv.id]));
                }}
                aria-pressed={selectedConversationIds.size > 0 ? selectedConversationIds.has(conv.id) : undefined}
                aria-current={activeConversation === conv.id ? 'true' : undefined}
                className={cn(
                  'vanta-chat-list-row',
                  selectedConversationIds.has(conv.id) && 'vanta-chat-list-row-selected',
                  activeConversation === conv.id && 'vanta-chat-list-row-active'
                )}
              >
                <div className="relative shrink-0">
                  {selectedConversationIds.size > 0 && <span aria-hidden="true" className={cn('absolute -left-1 -top-1 z-10 grid h-4 w-4 place-items-center rounded-full border', selectedConversationIds.has(conv.id) ? 'border-theme-accent-classic bg-theme-accent-classic text-black' : 'border-[var(--border-strong)] bg-[var(--background)] text-transparent')}>{selectedConversationIds.has(conv.id) && <Check size={11} strokeWidth={3}/>}</span>}
                  <Avatar userId={conv.partnerId} src={conv.avatar} name={conv.name} alt={conv.name} size="md" wrapperClassName="!h-11 !w-11" className="!h-11 !w-11" />
                  {conv.type === 'direct' && conv.online && (
                    <span role="img" aria-label="Online" className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[var(--background)] bg-emerald-400" />
                  )}
                  {conv.type !== 'direct' && <span role="img" aria-label={conv.type === 'channel' ? 'Channel' : 'Group'} className="vanta-chat-list-kind">{conv.type === 'channel' ? <Megaphone size={10} aria-hidden="true" /> : <Users size={10} aria-hidden="true" />}</span>}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="vanta-chat-list-row-top">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span className="vanta-chat-list-name truncate">{conv.name}</span>
                      {conv.verified && conv.verificationType && <VerificationBadge verified type={conv.verificationType} size="xs" className="shrink-0" />}
                    </div>
                    {conv.lastMessage && (
                      <time dateTime={conv.lastMessage.timestamp} className="vanta-chat-list-time">
                        {formatRelativeChatTime(conv.lastMessage.timestamp)}
                      </time>
                    )}
                  </div>
                  <div className="vanta-chat-list-row-bottom">
                    {typingByConversation[conv.id] && conv.type !== 'channel' ? (
                      <p className="vanta-chat-list-preview italic text-[var(--chat-accent-ink)]">typing…</p>
                    ) : (
                      <p className={cn('vanta-chat-list-preview', conv.unread > 0 && 'vanta-chat-list-preview-unread')}>
                        {(conv.type === 'group' || conv.type === 'channel') && (
                          <span className="vanta-chat-list-meta">
                            {conv.type === 'group'
                              ? `${conv.memberCount || 0} ${conv.memberCount === 1 ? 'member' : 'members'}${conv.onlineMemberCount ? ` · ${conv.onlineMemberCount} online` : ''}`
                              : `${conv.memberCount || 1} ${(conv.memberCount || 1) === 1 ? 'subscriber' : 'subscribers'}`}
                            {' · '}
                          </span>
                        )}
                        {conv.lastMessage ? (
                          <>
                            {conv.unread === 0 && conv.lastMessage.isOwn && (conv.lastMessage.read
                              ? <CheckCheck size={13} className="mr-1 inline-block align-[-2px]" aria-label="Read" />
                              : <Check size={13} className="mr-1 inline-block align-[-2px]" aria-label="Sent" />)}
                            {conv.lastMessage.type === 'STORY_REPLY' && <span className="text-[var(--chat-accent-ink)]">Story reply · </span>}
                            {(conv.type === 'group' || conv.type === 'channel') && conv.lastMessage.sender && conv.lastMessage.sender !== 'Unknown' && (
                              <span className="font-medium">{conv.lastMessage.isOwn ? 'You' : conv.lastMessage.sender}: </span>
                            )}
                            {conv.lastMessage.text.trim() || (conv.lastMessage.hasAttachments ? (conv.lastMessage.type === 'AUDIO' ? 'Voice message' : 'Attachment') : conv.lastMessage.type === 'SYSTEM' ? 'System message' : conv.lastMessage.type === 'AUDIO' ? 'Voice message' : conv.lastMessage.type === 'CALL' ? 'Call' : conv.lastMessage.type === 'WALLET' ? 'Wallet update' : conv.lastMessage.type === 'POLL' ? 'Poll' : 'Message')}
                          </>
                        ) : (
                          conv.type === 'group' ? 'Group created' : conv.type === 'channel' ? 'Channel created' : 'No chats yet'
                        )}
                      </p>
                    )}
                    {conv.muted && <BellOff size={13} className="shrink-0 text-[var(--text-secondary)]" aria-label="Muted" />}
                    {conv.unread > 0 && <span className="vanta-chat-list-unread" aria-label={`${conv.unread} unread messages`}>{conv.unread > 99 ? '99+' : conv.unread}</span>}
                  </div>
                </div>
              </button>
            ))
          )}
          {conversationCursor && <div className="flex justify-center py-3"><button onClick={loadMoreConversations} className="min-h-11 rounded-full px-4 text-xs font-medium text-[var(--chat-accent-ink)]">Load more</button></div>}
        </PullToRefresh>
      </div>

      {/* Chat Window */}
      <div className={cn(
        'flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--background)]',
        activeConv?.type === 'direct' && 'vanta-direct-chat',
        activeConv?.type === 'group' && 'vanta-group-chat',
        activeConv?.type === 'channel' && 'vanta-channel-screen',
        showMobileList && 'hidden md:flex'
      )}>
        {activeConversation && activeConv ? (
          <>
            {/* Chat Header */}
             {selectedMessageIds.size > 0 && (activeConv.type === 'direct' ? (
              <header className="relative z-30 flex shrink-0 items-center vanta-direct-selection-header" aria-label="Message selection actions">
                <button type="button" onClick={closeMessageSelection} aria-label="Exit message selection" className="vanta-selection-close"><X size={22}/></button>
                <span className="vanta-selection-count" aria-live="polite">{selectedMessageIds.size} selected</span>
                <div className="vanta-selection-toolbar">
                  <button type="button" onClick={() => void copySelectedMessages()} aria-label="Copy selected messages"><Copy size={19}/><span>Copy</span></button>
                  <button type="button" onClick={() => void forwardSelectedMessages()} aria-label="Forward selected messages"><Forward size={19}/><span>Forward</span></button>
                  {canDeleteSelection && <button type="button" onClick={requestDeleteSelectedMessages} aria-label="Delete selected messages"><Trash2 size={19}/><span>Delete</span></button>}
                  <details className="vanta-selection-overflow">
                    <summary aria-label="More selection actions"><MoreVertical size={20}/></summary>
                    <div data-vanta-origin-menu className="vanta-selection-menu">
                      <button type="button" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); setSelectedMessageIds(current => messages.filter(message => !message.pending).every(message => current.has(message.id)) ? new Set() : new Set(messages.filter(message => !message.pending).map(message => message.id))); }}>{messages.filter(message => !message.pending).every(message => selectedMessageIds.has(message.id)) ? "Clear all" : "Select all shown"}</button>
                      {canPublish && selectedMessageIds.size === 1 && <button type="button" onClick={() => { const selected = selectedMessages[0]; if (selected) { setReplyingTo(createReply(activeConversation as string, selected)); closeMessageSelection(); } }}><MessageCircle size={17}/>Reply</button>}
                      {canEditSelection && <button type="button" onClick={() => { const selected = selectedMessages[0]; if (selected) { closeMessageSelection(); editExistingMessage(selected); } }}><Pencil size={17}/>Edit</button>}
                    </div>
                  </details>
                </div>
              </header>
            ) : activeConv.type === 'channel' ? (
              <ChannelSelectionBar count={selectedMessageIds.size} allSelected={allChannelPostsSelected} canCopy={Boolean(channelSelectedText)}
                onClose={closeMessageSelection} onCopy={() => void copySelectedChannelText()} onShareText={() => void shareSelectedChannelText()} onShare={forwardSelectedMessages}
                onSummarize={activeConv.visibility === 'PUBLIC' && channelSelectedText ? () => openSelectedChannelAI('summary') : undefined}
                onAsk={activeConv.visibility === 'PUBLIC' && channelSelectedText ? () => openSelectedChannelAI('ask') : undefined}
                onBookmark={() => void saveSelectedChannelPosts('BOOKMARK')}
                onSave={() => void saveSelectedChannelPosts('SAVED')}
                onToggleAll={() => { if (allChannelPostsSelected) closeMessageSelection(); else setSelectedMessageIds(new Set(selectableChannelPosts.map(message => message.id))); }}
                onReply={canPublish && selectedReactionMessage ? () => { setReplyingTo(createReply(activeConversation as string, selectedReactionMessage)); closeMessageSelection(); } : undefined}
                onEdit={canEditSelection && selectedReactionMessage ? () => { closeMessageSelection(); editExistingMessage(selectedReactionMessage); } : undefined}
                onDelete={canDeleteSelection ? requestDeleteSelectedMessages : undefined}/>
            ) : (
              <header className={cn("relative z-20 flex h-14 min-h-14 shrink-0 items-center gap-2 border-b border-white/[0.08] bg-[var(--background)] px-3")}>
                <button type="button" onClick={closeMessageSelection} aria-label="Exit message selection" className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/75 transition hover:bg-white/[0.07] hover:text-white"><X size={20}/></button>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white">{selectedMessageIds.size} selected</p>
                  <p className="text-[10px] text-white/45">Choose messages to manage</p>
                </div>
                <button type="button" onClick={() => setSelectedMessageIds(current => messages.filter(message => !message.pending).every(message => current.has(message.id)) ? new Set() : new Set(messages.filter(message => !message.pending).map(message => message.id)))} className="rounded-full px-3 py-2 text-[11px] font-semibold text-theme-accent-light transition hover:bg-theme-accent-classic/10">{messages.filter(message => !message.pending).every(message => selectedMessageIds.has(message.id)) ? "Clear all" : "Select all shown"}</button>
              </header>
            ))}
            <header className={cn("relative z-20 flex h-14 min-h-14 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[var(--background)] px-3 backdrop-blur-xl", selectedMessageIds.size > 0 && "hidden", activeConv.type === 'direct' && 'vanta-direct-header', activeConv.type === 'channel' && 'vanta-channel-header')}>
              <div className="flex min-w-0 items-center gap-3">
                <button
                  onClick={handleCloseConversation}
                   className="grid h-10 w-10 place-items-center text-[#c8c8cc] hover:text-white"
                   aria-label="Back to chats"
                >
                  <ArrowLeft size={18} />
                </button>
                <button onClick={openConversationInfo} className="flex min-w-0 items-center gap-3 text-left" aria-label={`Open ${activeConv.name} information`} aria-haspopup="dialog">
                 <Avatar userId={activeConv.partnerId} src={activeConv.avatar} alt={activeConv.name} size="sm" wrapperClassName="!h-[35px] !w-[35px]" className="!h-[35px] !w-[35px]" />
                <div className="min-w-0">
                   <p className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-[#f5f5f5]"><span className="min-w-0 truncate">{activeConv.name}</span>{activeConv.verified && activeConv.verificationType && <VerificationBadge verified type={activeConv.verificationType} size="sm" className="shrink-0" />}</p>
                  <p className="truncate text-[10px] text-white/40">
                    {activeConv.type === 'channel' ? (activeConv.memberCount === undefined ? 'Broadcast channel' : `${activeConv.memberCount.toLocaleString()} subscribers`) : activeConv.type === 'group' ? (typingUserId ? `${activeConv.participants?.find((p: any) => p.id === typingUserId)?.fullName || 'Someone'} is typing…` : `${activeConv.memberCount || 1} members${activeConv.onlineMemberCount ? ` · ${activeConv.onlineMemberCount} online` : ''}`) : typingUserId ? 'Typing…' : activeConv.online ? 'Online' : activeConv.lastSeen ? `Last seen ${formatRelativePresenceTime(activeConv.lastSeen)}` : 'Offline'}
                  </p>
                </div></button>
              </div>
              <div ref={directHeaderActionsRef} className="relative flex items-center gap-1 vanta-direct-header-actions">
                {activeConv.type === 'direct' && (
                  <>
                    <div className="vanta-direct-dropdown-anchor">
                      <button
                        type="button"
                        ref={callMenuTriggerRef}
                        onClick={() => { setDirectMenuOpen(false); setCallMenuOpen(value => !value); }}
                        disabled={chatCalls.status !== 'idle'}
                        className="vanta-direct-dropdown-trigger"
                        aria-label="Start a call"
                        aria-controls={callMenuOpen ? "vanta-call-dropdown" : undefined}
                        aria-expanded={callMenuOpen}
                        title="Call"
                      >
                        <Phone size={15} />
                      </button>
                      {callMenuOpen && (
                          <div
                            data-vanta-origin-menu id="vanta-call-dropdown"
                            role="group"
                            aria-label="Choose call type"
                            className="vanta-direct-call-menu vanta-direct-header-dropdown"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setCallMenuOpen(false);
                                if (!blockSuspendedAction()) void chatCalls.startCall('voice');
                              }}
                              className="vanta-direct-dropdown-item"
                            >
                              <Phone size={17} aria-hidden="true" />
                              Voice Call
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCallMenuOpen(false);
                                if (!blockSuspendedAction()) void chatCalls.startCall('video');
                              }}
                              className="vanta-direct-dropdown-item"
                            >
                              <Video size={17} aria-hidden="true" />
                              Video Call
                            </button>
                          </div>
                      )}
                    </div>
                  </>
                )}
                <button onClick={messageSearchOpen ? closeMessageSearch : openMessageSearch} className={cn("btn-icon h-9 w-9", activeConv.type === 'direct' && 'hidden')} aria-label="Search chat"><Search size={15} /></button>
                {activeConv.type === 'direct' ? (
                  <div className="vanta-direct-dropdown-anchor">
                    <button type="button" ref={directMenuTriggerRef} onClick={handleOpenConversationActions} className="vanta-direct-dropdown-trigger" aria-label="Open conversation actions" aria-expanded={directMenuOpen} aria-controls={directMenuOpen ? "vanta-conversation-dropdown" : undefined}><MoreVertical size={17}/></button>
                    {directMenuOpen && (
                      <div data-vanta-origin-menu id="vanta-conversation-dropdown" role="group" aria-label="Conversation actions" className="vanta-direct-more-menu vanta-direct-header-dropdown">
                        <button type="button" onClick={() => { setDirectMenuOpen(false); openMessageSearch(); }} className="vanta-direct-dropdown-item"><Search size={17}/>Search chat</button>
                        <button type="button" onClick={() => { setDirectMenuOpen(false); void toggleMute(); }} className="vanta-direct-dropdown-item"><BellOff size={17}/>{activeConv.muted ? 'Unmute notifications' : 'Mute notifications'}</button>
                        {activeConv.username && <a href={`/profile/${encodeURIComponent(activeConv.username)}`} onClick={() => setDirectMenuOpen(false)} className="vanta-direct-dropdown-item"><User size={17}/>View profile</a>}
                        {activeConv.partnerId && <button type="button" onClick={() => { setDirectMenuOpen(false); void blockActiveUser(); }} className="vanta-direct-dropdown-item vanta-direct-dropdown-danger"><Ban size={17}/>Block account</button>}
                        <button type="button" onClick={() => { setDirectMenuOpen(false); void reportActiveConversation(); }} className="vanta-direct-dropdown-item vanta-direct-dropdown-danger"><Flag size={17}/>Report account</button>
                      </div>
                    )}
                  </div>
                ) : activeConv.type === 'channel' ? <details className="relative"><summary className="btn-icon grid h-9 w-9 cursor-pointer list-none place-items-center [&::-webkit-details-marker]:hidden" aria-label="Channel actions"><MoreVertical size={17}/></summary><div data-vanta-origin-menu className="absolute right-0 top-full z-40 mt-1 w-52 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1 text-[var(--text-primary)]"><button type="button" onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');void openConversationInfo();}} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-[var(--surface-hover)]"><Info size={17}/>Channel info</button><button type="button" onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');void toggleMute();}} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-[var(--surface-hover)]">{activeConv.muted?<Bell size={17}/>:<BellOff size={17}/>} {activeConv.muted?'Unmute notifications':'Mute notifications'}</button></div></details> : <button onClick={handleOpenConversationActions} className="btn-icon h-9 w-9" aria-label="Open group information"><MoreVertical size={17}/></button>}
              </div>
            </header>

            {activeConv.type !== 'direct' && activeCommunitySettings?.welcome && user?.id && <MemberWelcomeNotice key={activeCommunitySettings.welcome.membershipId} {...activeCommunitySettings.welcome} userId={user.id}/>}
            {messageSearchOpen && (
              <div className="vanta-message-search shrink-0 border-b border-white/[0.08] px-3 py-1">
                <form role="search" aria-label="Search conversation" onSubmit={event => { event.preventDefault(); void searchWithinChat(); }} className="vanta-chat-search-form flex items-center gap-1">
                  <input autoFocus value={messageSearchQuery} onChange={event => { clearMessageSearch(); setMessageSearchQuery(event.target.value); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closeMessageSearch(); } }} placeholder="Search this chat" aria-label="Search this chat" enterKeyHint="search" className="vanta-chat-search-input min-w-0 flex-1 bg-transparent outline-none" />
                  <button type="submit" aria-label="Search messages" disabled={!messageSearchQuery.trim() || searchingMessages} className="vanta-chat-search-action"><Search size={18} aria-hidden="true"/></button>
                  <button type="button" onClick={closeMessageSearch} aria-label="Close chat search" className="vanta-chat-search-action"><X size={18} aria-hidden="true"/></button>
                </form>
              </div>
            )}

            {messageSearchOpen && (searchingMessages || messageSearchOutcome !== 'idle') && (
              <div className="vanta-message-search vanta-message-search-results min-h-0 shrink-0 overflow-y-auto overscroll-contain border-b border-white/[0.08] px-3 py-1">
                <p role="status" className="vanta-chat-search-status">{searchingMessages ? 'Searching chat…' : messageSearchOutcome === 'error' ? 'Search failed. Try again.' : messageSearchResults.length ? `${messageSearchResults.length} result${messageSearchResults.length === 1 ? '' : 's'}` : 'No matching messages'}</p>
                {messageSearchResults.map(result => <button key={result.id} type="button" onClick={() => {
                  const row = document.getElementById(`message-${result.id}`);
                  if (!row || !messagesViewportRef.current?.contains(row)) {
                    showToast?.({ type: 'info', title: 'Older message', message: 'Load older messages to view this result.' });
                    return;
                  }
                  jumpToChatMessage(row);
                }} className="vanta-chat-search-result">@{result.sender?.username || 'user'}: {result.text || 'Attachment'}</button>)}
              </div>
            )}

            {activeConv.type === 'channel' && !messageSearchOpen && !selectedMessageIds.size && (() => {
              const pinned = messages.filter(message => message.pinnedAt && !message.deletedAt && !message.pending).sort((a,b) => new Date(b.pinnedAt!).getTime() - new Date(a.pinnedAt!).getTime())[0];
              return pinned ? <button type="button" className="vanta-channel-pinned-banner" onClick={() => jumpToChatMessage(document.getElementById('message-' + pinned.id))} aria-label="Jump to pinned post"><Pin size={17}/><span className="min-w-0 flex-1 text-left"><span className="block text-[11px] font-semibold">Pinned message</span><span className="block truncate text-xs vanta-channel-muted">{visibleMessageText(pinned) || 'Attachment'}</span></span><span aria-hidden="true">›</span></button> : null;
            })()}
            {activeConv.type === 'channel' && !messageSearchOpen && !selectedMessageIds.size && <div className="vanta-channel-feed-tools shrink-0 border-b px-3">
              <nav className="mx-auto flex max-w-[520px] gap-1" aria-label="Channel content">
                <span className="vanta-channel-active-tab flex min-h-9 flex-1 items-center justify-center border-b-2 text-xs font-semibold" aria-current="page">Feed</span>
                {(['media','files','links'] as const).map(tab => <button type="button" key={tab} onClick={() => { void openConversationInfo(); setEntityProfileTab(tab); }} className="vanta-channel-muted min-h-9 flex-1 text-xs font-medium capitalize">{tab}</button>)}
              </nav>
            </div>}
            {/* Messages: the jump control is outside the scrolling content. */}
            <div className="relative flex min-h-0 flex-1 basis-0 flex-col">
            <div ref={messagesViewportRef} className={cn("relative min-h-0 flex-1 touch-pan-y overscroll-contain overflow-x-hidden overflow-y-auto scrollbar-hide bg-[var(--background)] px-3 py-4 pb-6 [overflow-anchor:none] [-webkit-overflow-scrolling:touch]", activeConv.type === 'direct' && 'vanta-direct-wallpaper', activeConv.type === 'direct' && selectedMessageIds.size > 0 && 'vanta-direct-selection-mode', activeConv.type === 'channel' && 'vanta-channel-viewport', activeConv.type === 'channel' && selectedMessageIds.size > 0 && 'vanta-channel-selection-mode', selectedMessageIds.size > 0 && "pt-4 pb-4")}>
              <div ref={messagesContentRef} className={activeConv.type === 'direct' || activeConv.type === 'channel' ? 'min-h-full' : 'contents'}>
              {messageCursor && <div className="flex justify-center"><button onClick={loadOlderMessages} disabled={loadingOlder} className="rounded-full bg-white/[0.05] px-3 py-1 text-[10px] text-white/50 disabled:opacity-50">{loadingOlder ? 'Loading…' : 'Load older messages'}</button></div>}
              {messages.length === 0 && (messageLoad?.id !== activeConv.id || messageLoad.state === 'loading') ? (
                <div role="status" className="flex h-full items-center justify-center gap-2 text-sm text-white/60"><Loader2 size={18} className="animate-spin text-theme-accent-bright" /> Loading messages…</div>
              ) : messages.length === 0 && messageLoad?.state === 'error' ? (
                <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 text-sm text-white/65"><span>Could not load messages</span><button type="button" onClick={() => void fetchMessages(activeConv.id)} className="rounded-lg border border-theme-accent-base/40 px-4 py-2 text-theme-accent-bright">Retry</button></div>
              ) : messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-center">
                  <MessageCircle size={32} className="text-white/10 mb-3" />
                  <p className="text-sm text-white/50">{activeConv.type === 'channel' ? 'No posts yet' : 'No chats yet'}</p>
                  <p className="text-xs text-white/20 mt-1">{activeConv.type === 'channel' ? 'Channel posts will appear here.' : 'Be the first to start the conversation.'}</p>
                </div>
              ) : (
                messages.map((msg, index) => {
                  const presentation = messagePresentation.get(msg.id)!;
                  const currentDate = new Date(msg.timestamp);
                  const previousDate = index > 0 ? new Date(messages[index - 1].timestamp) : null;
                  const showDate = !previousDate || currentDate.toDateString() !== previousDate.toDateString();
                  const dateLabel = currentDate.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
                  const senderRole = activeConv.participants?.find((participant: any) => (participant.id ?? participant.userId) === msg.sender.id)?.role;
                  const senderName = msg.sender.fullName || msg.sender.username || 'Unknown user';
                  const previousMessage = index > 0 ? messages[index - 1] : null;
                  const inSameRun = activeConv.type === 'direct' ? sharesChatMessageRun(previousMessage, msg) : Boolean(previousMessage
                    && previousMessage.sender.id === msg.sender.id
                    && new Date(previousMessage.timestamp).toDateString() === currentDate.toDateString()
                    && currentDate.getTime() - new Date(previousMessage.timestamp).getTime() < 60_000);
                  const senderChanged = !previousMessage || previousMessage.sender.id !== msg.sender.id || new Date(previousMessage.timestamp).toDateString() !== currentDate.toDateString();
                  // Outgoing bubbles show their own time. Incoming runs show one
                  // timestamp beneath the final bubble in each sender/minute group.
                  const nextMessage = index < messages.length - 1 ? messages[index + 1] : null;
                  const nextDate = nextMessage ? new Date(nextMessage.timestamp) : null;
                  const endsIncomingGroup = activeConv.type === 'direct' ? !sharesChatMessageRun(msg, nextMessage) : !nextMessage
                    || nextMessage.sender.id !== msg.sender.id
                    || nextDate!.toDateString() !== currentDate.toDateString()
                    || nextDate!.getTime() - currentDate.getTime() >= 60_000;
                  const showMessageTime = activeConv.type !== 'direct' && activeConv.type !== 'channel' && (msg.isOwn || endsIncomingGroup);
                  const directTime = formatChatMessageTime(currentDate);
                  const callLabel = msg.type === 'CALL' ? (msg.text || msg.content || 'Call') : '';
                  const CallRecordIcon = chatCallKind(callLabel) === 'video' ? Video : Phone;
                  const compactExpression = activeConv.type === 'direct' && msg.attachments?.length === 1 && isCompactChatExpression(msg.attachments[0]) && !presentation.text.trim() && !msg.replyTo;
                  const hasAudioAttachment = (msg.attachments ?? []).some(attachment => attachment.fileType === 'AUDIO');
                  const reactionButtons = (msg.reactions && msg.reactions.length > 0 && <div className={cn('mt-1 flex flex-wrap gap-1', activeConv.type !== 'channel' && msg.isOwn && 'justify-end')}>{Array.from(new Set(msg.reactions.map(item => item.reaction))).map(reaction => {
                    const mine = Boolean(msg.reactions?.some(item => item.reaction === reaction && item.userId === user?.id));
                    const count = msg.reactions?.filter(item => item.reaction === reaction).length ?? 0;
                    return <button key={reaction} type="button" onClick={() => void reactToMessage(msg, reaction)} aria-pressed={mine} aria-label={`${mine ? 'Remove' : 'Add'} reaction ${reaction}, ${count} total`} disabled={selectedMessageIds.size > 0 || !!msg.pending || !!msg.deletedAt || (!visibleReactions.includes(reaction as typeof COMMUNITY_REACTIONS[number]) && !mine)} className={cn('rounded-full border border-white/10 px-2 text-xs disabled:opacity-60',activeConv.type === 'channel' ? 'vanta-channel-reaction-chip py-1' : 'bg-[var(--surface-secondary)] py-0.5', activeConv.type === 'direct' && 'vanta-chat-reaction-chip', activeConv.type === 'direct' && mine && 'vanta-chat-reaction-mine')}>{reaction} {count}</button>;
                  })}</div>);
                  const channelTimestamp = <span className="inline-flex items-center gap-1 whitespace-nowrap">{msg.pinnedAt && <Pin size={11} aria-label="Pinned"/>}{currentDate.toLocaleTimeString('en-US', {hour:'numeric',minute:'2-digit',hour12:true})}{msg.isOwn && (msg.failed ? <button type="button" onClick={() => retryFailedMessage(msg)} className="text-red-200">Retry</button> : msg.pending ? <Loader2 size={10} className="animate-spin" /> : null)}</span>;
                  // Direct chats stay private and compact: no role badges, and
                  // show the other person's avatar only at the start of a run.
                  // Group/channel conversations retain sender identity for each run.
                  const isGroupLike = activeConv?.type === 'group' || activeConv?.type === 'channel';
                  const showSenderIdentity = activeConv.type !== 'channel' && isGroupLike && !inSameRun;
                  const reserveGroupAvatar = activeConv.type === 'group' && !msg.isOwn;
                  const showGroupAvatar = reserveGroupAvatar && endsIncomingGroup;
                  return <div key={msg.id} className={cn(activeConv.type === 'channel' ? 'vanta-channel-post-item mb-2' : activeConv.type === 'direct' ? cn('vanta-direct-message-item', inSameRun && 'vanta-direct-message-run') : inSameRun ? 'mt-[3px]' : 'mt-2')}>{showDate && <div className={cn("my-4 flex justify-center", activeConv.type === 'direct' && 'vanta-direct-date-divider')}><span className="vanta-chat-date rounded-full bg-[#243646]/95 px-3 py-1.5 text-xs font-semibold text-white/85 shadow-sm">{dateLabel}</span></div>}{msg.id === firstUnreadId && <div className="vanta-unread-divider my-4 flex items-center gap-3"><span className="h-px flex-1 bg-theme-accent-classic/25"/><span className="rounded-full border border-theme-accent-classic/30 bg-theme-accent-classic/10 px-3 py-1 text-[9px] font-semibold uppercase tracking-[.14em] text-theme-accent-light">New messages</span><span className="h-px flex-1 bg-theme-accent-classic/25"/></div>}
                  <div
                    id={`message-${msg.id}`}
                    data-chat-message-row=""
                    data-channel-post={activeConv.type === 'channel' && !msg.pending && !msg.deletedAt ? msg.id : undefined}
                    className={cn('flex relative scroll-mt-24 transition-shadow touch-pan-y select-none', swipeOffset?.id === msg.id && 'will-change-transform', activeConv.type === 'channel' ? 'vanta-channel-post-row justify-start' : msg.isOwn ? 'justify-end' : 'justify-start', selectedMessageIds.size > 0 && 'cursor-pointer transition-colors duration-150 [&_*]:pointer-events-none select-none', selectedMessageIds.size > 0 && (activeConv.type === 'direct' ? 'vanta-direct-selectable' : activeConv.type === 'channel' ? 'vanta-channel-selectable' : '-mx-3 w-[calc(100%+1.5rem)] py-1.5 pl-[3.25rem] pr-3'), selectedMessageIds.has(msg.id) && (activeConv.type === 'direct' ? 'vanta-direct-selected' : activeConv.type === 'channel' ? 'vanta-channel-selected' : 'bg-theme-accent-classic/[0.14] shadow-[inset_3px_0_0_rgb(var(--theme-accent-classic-rgb))]'))}
                    style={swipeOffset?.id === msg.id ? { transform: `translateX(${swipeOffset.offset}px)` } : undefined}
                    role={selectedMessageIds.size > 0 ? "checkbox" : undefined}
                    aria-label={selectedMessageIds.size > 0 ? `Message from ${msg.isOwn ? "you" : senderName}: ${presentation.text.slice(0, 100) || "Attachment"}` : undefined}
                    aria-checked={selectedMessageIds.size > 0 ? selectedMessageIds.has(msg.id) : undefined}
                    aria-disabled={selectedMessageIds.size > 0 && (msg.pending || msg.deletedAt) ? true : undefined}
                    tabIndex={selectedMessageIds.size > 0 && !msg.pending && !msg.deletedAt ? 0 : undefined}
                    onClick={() => { if (longPressedMessageRef.current === msg.id) { longPressedMessageRef.current = null; return; } if (selectedMessageIds.size) toggleMessageSelection(msg.id); }}
                    onKeyDown={event => { if (selectedMessageIds.size > 0 && (event.key === " " || event.key === "Enter")) { event.preventDefault(); toggleMessageSelection(msg.id); } }}
                    onContextMenu={event => { event.preventDefault(); if ((activeConv.type === 'direct' || activeConv.type === 'channel') && !msg.pending && !msg.deletedAt && selectedMessageIds.size === 0) toggleMessageSelection(msg.id); }}
                    onPointerDown={event => {
                      const target = event.target instanceof Element ? event.target : null;
                      const isChannelMedia = activeConv.type === 'channel' && Boolean(target?.closest('[data-channel-media-button]'));
                      if (isChannelMedia || !target?.closest('button,a,input,textarea,form,[data-channel-engagement]')) startMessageLongPress(msg, event);
                    }}
                    onPointerUp={() => { cancelMessageLongPress(); finishMessageSwipe(); }}
                    onPointerCancel={() => { cancelMessageLongPress(); finishMessageSwipe(); }}
                    onPointerLeave={() => { cancelMessageLongPress(); finishMessageSwipe(); }}
                    onPointerMove={event => { const start = swipeStartRef.current; if (start && start.id === msg.id && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) cancelMessageLongPress(); trackMessageSwipe(event, msg); }}
                  >
                    {selectedMessageIds.size > 0 && !msg.pending && !msg.deletedAt && <span aria-hidden="true" className={cn('absolute top-1/2 z-10 grid h-[22px] w-[22px] -translate-y-1/2 place-items-center rounded-full border-2 transition-colors duration-150', activeConv.type === 'direct' ? 'vanta-direct-selection-indicator' : 'left-2.5', selectedMessageIds.has(msg.id) ? (activeConv.type === 'direct' || activeConv.type === 'channel' ? 'border-[var(--active)] bg-[var(--active)] text-[var(--active-foreground)]' : 'scale-100 border-theme-accent-light bg-gradient-to-b from-theme-accent-light to-theme-accent-dark text-[#17130a]') : activeConv.type === 'direct' || activeConv.type === 'channel' ? 'border-[var(--border-strong)] bg-transparent text-transparent' : 'scale-95 border-white/30 bg-black/30 text-transparent')}><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>}
                    <div className={cn('flex w-full min-w-0 items-start gap-2.5', activeConv.type === 'channel' ? 'vanta-channel-post-content justify-start' : msg.isOwn ? 'flex-row-reverse' : 'flex-row')}>
                      {reserveGroupAvatar && (
                        <div className="flex w-10 shrink-0 self-end items-center justify-center" data-group-sender-avatar-slot="">
                          {showGroupAvatar && <button
                            type="button"
                            aria-label={`View ${senderName}'s profile`}
                            disabled={selectedMessageIds.size > 0 || !msg.sender.username || (msg.sender.username === 'User' && !msg.sender.fullName && !msg.sender.avatar)}
                            onClick={() => router.push(`/profile/${encodeURIComponent(msg.sender.username)}`)}
                            className="grid h-11 w-10 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 disabled:cursor-default"
                          >
                            <Avatar userId={msg.sender.id} src={msg.sender.avatar} alt={senderName} size="sm" />
                          </button>}
                        </div>
                      )}
                      <div className={cn('min-w-[3.5rem]', activeConv.type === 'channel' ? 'vanta-channel-card-column min-w-0 flex-1 max-w-[520px]' : activeConv.type === 'direct' ? 'vanta-direct-bubble-wrap w-fit max-w-[min(85vw,410px)]' : reserveGroupAvatar ? 'w-fit max-w-[calc(100%-3.125rem)]' : 'w-fit max-w-[calc(100%-2.75rem)]')}>
                        {showSenderIdentity && (
                          <div className={cn('mb-1 flex items-center gap-2', activeConv.type === 'channel' ? 'vanta-channel-post-byline' : 'max-w-[min(100%,420px)]', msg.isOwn && activeConv.type !== 'channel' && 'justify-end')}>
                            <button
                              type="button"
                              onClick={() => msg.sender.username && router.push(`/profile/${encodeURIComponent(msg.sender.username)}`)}
                              className="truncate text-[10px] font-semibold uppercase tracking-[.08em] text-[#c8c8cc] transition hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
                            >
                              {senderName}
                            </button>
                            {isGroupLike && !msg.isOwn && ['OWNER', 'ADMIN', 'MODERATOR'].includes(senderRole || '') && <span className="text-[8px] font-bold uppercase text-theme-accent-classic">{senderRole === 'OWNER' ? 'Owner' : senderRole === 'MODERATOR' ? 'Moderator' : 'Admin'}</span>}
                            {activeConv.type === 'channel' && !msg.pending && !msg.deletedAt && selectedMessageIds.size === 0 && <button type="button" aria-label="Select post for actions" className="vanta-channel-post-more ml-auto" onClick={() => toggleMessageSelection(msg.id)}><MoreVertical size={17}/></button>}
                          </div>
                        )}
                      <div data-chat-reaction-anchor="" className={cn(
                        'chat-bubble-text w-fit max-w-full overflow-hidden rounded-2xl px-3 py-2 text-[15px] leading-[1.45] shadow-sm',
                        activeConv.type === 'direct' && (msg.isOwn ? 'vanta-bubble-own' : 'vanta-bubble-peer'),
                        activeConv.type === 'direct' && msg.type === 'CALL' && 'vanta-direct-call-record',
                        compactExpression && 'vanta-compact-expression',
                        activeConv.type === 'direct' && endsIncomingGroup && !msg.deletedAt && msg.type !== 'CALL' && 'vanta-bubble-tail',
                        activeConv.type === 'channel' ? 'vanta-channel-post w-full !px-2 !py-2 rounded-2xl border text-white' : activeConv.type === 'direct'
                          ? msg.isOwn
                            ? 'bg-gradient-to-br from-[#5c54d9] to-[#2989de] text-white'
                            : 'bg-[#243444] text-white'
                          : msg.isOwn
                            ? 'rounded-tr-md border border-theme-accent-classic/35 bg-theme-accent-tint text-white'
                            : 'rounded-tl-md bg-[#252a31] text-white'
                      )}>
                        {msg.forwarded && !msg.deletedAt && <div className="vanta-forwarded-label flex items-center gap-1 px-2 pt-1 text-[11px] font-medium"><Forward size={13}/>Forwarded message</div>}
                        {msg.deletedAt ? <span className="block text-sm italic text-white/60">Message deleted</span> : msg.type === 'CALL' ? (
                          <div className="vanta-chat-call-summary flex min-w-0 items-center gap-2 px-3 py-2 text-sm">
                            <CallRecordIcon size={16} className="shrink-0" aria-hidden="true" />
                            <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{callLabel}</span>
                          </div>
                        ) : msg.type === 'LOCATION' ? (
                          <button type="button" onClick={() => { try { const loc = JSON.parse(msg.text); window.open(`https://maps.google.com/?q=${loc.lat},${loc.lng}`, '_blank'); } catch {} }} className="flex min-w-0 max-w-[min(100%,300px)] items-center gap-2.5 px-3 py-2.5 text-left">
                            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-theme-accent-base/15 text-theme-accent-light"><MapPin size={19}/></span>
                            <span className="min-w-0"><span className="block text-sm font-semibold text-white">Location</span><span className="block truncate text-[11px] text-white/45">Tap to open in Google Maps</span></span>
                          </button>
                        ) : msg.type === 'KLIPY' ? (
                          <KlipyMessage key={msg.id} token={token} content={msg.content} />
                        ) : msg.type === 'CONTACT' ? (() => {
                          let contact: any = null;
                          try { contact = JSON.parse(msg.text || msg.content || '{}'); } catch {}
                          const hasProfileHandle = typeof contact?.username === 'string' && contact.username.trim().length > 0;
                          const handle = hasProfileHandle ? contact.username.trim() : '';
                          const cardName = String(contact?.fullName || contact?.name || (handle ? `@${handle}` : 'Unavailable profile'));
                          return (
                            <button
                              type="button"
                              onClick={() => { if (hasProfileHandle) router.push('/profile/' + encodeURIComponent(handle)); }}
                              disabled={!hasProfileHandle}
                              aria-label={hasProfileHandle ? "View @" + handle + "'s profile" : 'This shared contact is unavailable'}
                              className="group block w-[min(78vw,300px)] rounded-2xl border border-white/[.08] bg-[#1F2630] px-3 py-3 text-left transition hover:border-white/[.16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent-base/70 disabled:cursor-default"
                            >
                              <span className="flex min-w-0 items-center gap-3">
                                <Avatar src={resolveMediaUrl(contact?.avatarUrl || contact?.avatar || null)} alt={cardName} size="md" className="!h-11 !w-11" wrapperClassName="!h-11 !w-11 !min-h-11 !min-w-11" />
                                <span className="min-w-0 flex-1">
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    <span className="truncate text-sm font-semibold text-white">{cardName}</span>
                                    {contact?.verified && <VerificationBadge verified type={contact?.verificationType || 'GOLD'} size="xs" />}
                                  </span>
                                  <span className="mt-0.5 block truncate text-xs text-white/45">@{handle || 'VANTA member'}</span>
                                  {typeof contact?.bio === 'string' && contact.bio.trim() && <span className="mt-1 block line-clamp-1 text-[11px] text-white/55">{contact.bio.trim()}</span>}
                                </span>
                                <span className="shrink-0 text-[11px] font-medium text-theme-accent-light transition group-hover:text-theme-accent-light">View</span>
                              </span>
                            </button>
                          );
                        })() : msg.type === 'WALLET' ? (
                          <button type="button" onClick={() => router.push('/balance')} className="flex min-w-0 max-w-[min(100%,300px)] items-center gap-2.5 px-3 py-2.5 text-left" aria-label="Open wallet balance">
                            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-theme-accent-classic/15 text-theme-accent-light"><WalletIcon size={19}/></span>
                            <span className="min-w-0"><span className="block text-[11px] text-white/45">Wallet</span><span className="block text-sm font-semibold text-white">Open balance</span></span>
                          </button>
                        ) : msg.type === 'POLL' ? (() => {
                          const poll = msg.legacyPoll;
                          if (!poll) return <span className="px-3 py-2 text-sm text-white/60">This poll isn’t available in this version.</span>;
                          return (
                            <div className="min-w-0 max-w-[min(100%,340px)] px-3 py-2.5">
                              <p className="text-sm font-semibold text-white">{poll.question}</p>
                              {(poll.imageUrl || msg.attachments?.find(attachment => attachment.fileType === 'IMAGE')?.url) && <img src={poll.imageUrl || msg.attachments?.find(attachment => attachment.fileType === 'IMAGE')?.url || ''} alt="Poll image" className="mt-2 max-h-56 w-full rounded-xl object-cover" />}
                              <p className="mt-0.5 text-[10px] text-white/45">{msg.pollVotes?.length ?? 0} vote{(msg.pollVotes?.length ?? 0) === 1 ? '' : 's'} · {msg.content && (() => { try { return JSON.parse(msg.content).allowMultiple ? 'Choose all that apply' : 'Choose one option'; } catch { return 'Choose one option'; } })()}</p>
                              <div className="mt-2 flex flex-col gap-1.5">
                                {poll.options.map((option, optionIndex) => {
                                  const votes = msg.pollVotes ?? [];
                                  const count = votes.filter(vote => vote.optionIndex === optionIndex).length;
                                  const selected = votes.some(vote => vote.userId === user?.id && vote.optionIndex === optionIndex);
                                  const totalVoters = new Set(votes.map(vote => vote.userId)).size;
                                  const percent = totalVoters ? Math.round(count / totalVoters * 100) : 0;
                                  return (
                                    <button key={optionIndex} type="button" onClick={() => void voteOnPoll(msg, optionIndex)} disabled={Boolean(msg.pending || msg.failed)} className={cn('relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-xs transition disabled:opacity-60', selected ? 'border-theme-accent-classic/60 bg-theme-accent-classic/10 text-white' : 'border-white/[0.1] bg-white/[0.03] text-white/85 hover:bg-white/[0.07]')}>
                                      <span className="absolute inset-y-0 left-0 bg-theme-accent-classic/10" style={{ width: `${percent}%` }} />
                                      <span className="relative flex items-center justify-between gap-3"><span>{option}</span><span className="shrink-0 text-[10px] text-white/55">{count} · {percent}%</span></span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })() : msg.type === 'STORY_REPLY' ? (
                          <div className="min-w-0 max-w-[min(100%,420px)]">
                            <div className={cn('relative overflow-hidden rounded-[14px] border', msg.isOwn ? 'border-theme-accent-classic/20 bg-theme-accent-tint-soft' : 'border-theme-accent-classic/20 bg-theme-accent-tint-deep')}>
                              <div className="flex items-center gap-2 px-3 py-2">
                                <MessageCircle size={13} className="shrink-0 text-theme-accent-light" />
                                <span className={cn('text-[9px] font-bold uppercase tracking-[.14em]', msg.isOwn ? 'text-theme-accent-light' : 'text-theme-accent-classic')}>Story reply</span>
                                {msg.storyReplyAuthor && <span className="min-w-0 flex-1 truncate text-[10px] text-white/45">re: {msg.storyReplyAuthor}</span>}
                              </div>
                              {msg.storyReplyCaption?.trim() && <p className="line-clamp-2 px-3 pt-0.5 text-[11px] leading-snug text-white/60">{msg.storyReplyCaption}</p>}
                              {msg.storyReplyMediaUrl && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={resolveMediaUrl(msg.storyReplyMediaUrl)} alt="Story preview" decoding="async" loading="lazy" className="mt-1 h-16 w-full rounded-[10px] object-cover" />
                              )}
                            </div>
                            {msg.text.trim() && <p className="px-3 pt-1 pb-0.5 max-w-[min(420px,65vw)] whitespace-pre-wrap break-normal [overflow-wrap:break-word]">{renderTextWithLinks(msg.text, 'linkify', { mentions: true, hashtags: true })}</p>}
                          </div>
                        ) : (
                          <>
                          {msg.replyTo && <div className="mx-3 mt-2 mb-0.5 flex min-w-0 max-w-[min(100%,360px)] flex-col border-l-2 border-theme-accent-classic rounded-sm bg-black/20 pr-2 pl-2 pt-1.5 pb-1.5"><button type="button" className="min-w-0 max-w-full text-left" onClick={() => { const original = document.getElementById(`message-${msg.replyTo.id}`); jumpToChatMessage(original); original?.classList.add('ring-1', 'ring-theme-accent-classic/70'); window.setTimeout(() => original?.classList.remove('ring-1', 'ring-theme-accent-classic/70'), 1200); }}><strong className="block truncate text-[9px] text-theme-accent-light">{msg.replyTo.sender?.fullName || `@${msg.replyTo.sender?.username || 'user'}`}</strong><span className="block truncate text-[10px] text-white/55">{conversationPreviewText(msg.replyTo.content || msg.replyTo.text || 'Attachment', msg.replyTo.type)}</span></button></div>}
                          {(() => {
                            const allAtts: GridAttachment[] = ((msg.attachments ?? []) as any[]).map(a => ({ ...a, url: (a && (a.url || a.previewUrl)) as string, previewUrl: undefined }));
                            const mediaAtts = allAtts.filter(a => (a.fileType === 'IMAGE' || a.fileType === 'VIDEO') && (activeConv.type !== 'channel' || Boolean(a.url)));
                            const messageAlbum = activeConv.type === 'channel' || activeConv.type === 'direct' ? mediaAtts.filter(a => Boolean(a.url)).map(a => ({url:a.url!, fileType:a.fileType, fileName:a.fileName})) : [];
                            const otherAtts = allAtts.filter(a => a.fileType !== 'IMAGE' && a.fileType !== 'VIDEO');
                            const total = mediaAtts.length;
                            const visible = total > GRID_MAX_VISIBLE ? mediaAtts.slice(0, GRID_MAX_VISIBLE) : mediaAtts;
                            const hiddenCount = total - visible.length;
                            return (
                              <>
                                {activeConv.type === 'channel' && allAtts.some(a => ['IMAGE','VIDEO'].includes(a.fileType) && !a.url) && <p className="vanta-channel-muted my-2 rounded-lg border border-white/10 p-3 text-xs">Some media attachments are unavailable.</p>}
                                {total > 0 && (
                                  <div className={cn('grid w-full overflow-hidden rounded-[14px]', activeConv.type === 'channel' ? 'gap-0.5' : 'gap-1.5', activeConv.type === 'direct' && 'vanta-direct-media-grid', compactExpression ? 'vanta-compact-expression-grid aspect-square' : activeConv.type === 'channel' && total === 1 ? 'vanta-channel-single-media' : gridAspectClass(total), gridColumnsClass(total))}>
                                    {visible.map((att, index) => (
                                      <div key={att.id || `${att.url}-${index}`} className={cn('relative min-w-0 overflow-hidden', gridTileClass(total, index))}>
                                        <button
                                          type="button"
                                          data-channel-media-button={activeConv.type === 'channel' ? '' : undefined}
                                          onClick={() => { if (activeConv.type === 'channel' && (longPressedMessageRef.current === msg.id || selectedMessageIds.size > 0)) return; openMediaViewer({ ...att, url: att.url!, ...(messageAlbum.length > 0 && (activeConv.type === 'direct' || messageAlbum.length > 1 || att.fileType === 'IMAGE') ? {album: messageAlbum, initialIndex: Math.max(0,mediaAtts.slice(0,index).filter(a=>Boolean(a.url)).length), caption: presentation.text} : {}) }); }}
                                          className={cn('group block h-full w-full text-left', compactExpression ? 'bg-transparent' : 'bg-[var(--surface)]')}
                                          aria-label={`Open ${att.fileName || (att.fileType === 'VIDEO' ? 'video' : 'image')} in media viewer`}
                                        >
                                          {activeConv.type === 'channel' ? <ChannelMediaPreview url={att.url} type={att.fileType} name={att.fileName} contain={total === 1}/> : activeConv.type === 'direct' ? <ChatMediaTile key={att.url} url={att.url} fileType={att.fileType} fileName={att.fileName} contain={total === 1} transparent={compactExpression}/> : att.fileType === 'VIDEO' ? (
                                            <>
                                              {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                                              <video src={att.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                                              <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                                                <span className="grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white ring-1 ring-white/25 backdrop-blur-[2px] group-hover:bg-black/75"><Play size={14} className="ml-0.5 fill-current" /></span>
                                              </span>
                                            </>
                                          ) : (
                                            <img src={att.url} alt={att.fileName || 'Image attachment'} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                                          )}
                                        </button>
                                        {hiddenCount > 0 && index === visible.length - 1 && (
                                          <span className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center bg-black/60 text-base font-semibold text-white">+{hiddenCount}</span>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {otherAtts.map((att, index) => att.fileType === 'AUDIO'
                                  ? <div key={att.id || `extra-${index}`} className={cn('min-w-0 px-3', presentation.text ? 'pt-2 pb-1' : 'py-2.5')}><VoiceNotePlayer key={att.url} src={att.url!} name={att.fileName} fileSize={att.fileSize} sentAt={activeConv.type === 'direct' ? undefined : currentDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })} isOwn={msg.isOwn} /></div>
                                  : <a key={att.id || `extra-${index}`} href={att.url} target="_blank" rel="noreferrer" className="flex min-w-0 max-w-full items-center gap-2 px-3 py-2.5 text-xs underline underline-offset-2 text-white/70 hover:text-white">{<FileText size={13} className="shrink-0 text-white/40" />}<span className="min-w-0 truncate">{att.fileName || 'Download attachment'}</span></a>)}
                              </>
                            );
                          })()}
                          {activeConv.type === 'channel' && !msg.deletedAt && !msg.attachments?.length && channelPreviewMode(msg.channelLinkPreview).startsWith('above') && <ChannelLinkCard text={presentation.quote?.rest ?? presentation.text} mode={channelPreviewMode(msg.channelLinkPreview)} />}
                          {(presentation.quote?.rest ?? presentation.text).trim() && <p className={cn('whitespace-pre-wrap break-normal [overflow-wrap:break-word]',activeConv.type === 'channel' ? 'w-full px-1 py-1.5' : 'px-3 py-2 max-w-[min(420px,65vw)]')}>{showMessageTime && !msg.deletedAt && !(activeConv.type !== 'direct' && msg.isOwn && hasAudioAttachment) && <span className={cn('vanta-message-time float-right ml-2 inline-flex translate-y-[3px] items-center gap-1 select-none text-[10px] leading-none tabular-nums', msg.isOwn ? 'text-white/75' : 'text-white/40')}>{currentDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}{msg.isOwn && (msg.failed ? <button onClick={() => retryFailedMessage(msg)} className="text-[9px] text-red-100">Retry</button> : msg.pending ? <Loader2 size={10} className="animate-spin" /> : outgoingReceiptState(msg) === 'read' ? <CheckCheck size={12} aria-label="Read" /> : <Check size={12} aria-label="Sent" />)}</span>}{activeConv.type === 'channel' ? <ChannelCaption text={presentation.quote?.rest ?? presentation.text}/> : renderTextWithLinks(presentation.quote?.rest ?? presentation.text, 'linkify', { mentions: true, hashtags: true })}{msg.editedAt && <span className="ml-1 text-[9px] opacity-60">edited</span>}</p>}
                          {activeConv.type === 'channel' && !msg.deletedAt && !msg.attachments?.length && !channelPreviewMode(msg.channelLinkPreview).startsWith('above') && <ChannelLinkCard text={presentation.quote?.rest ?? presentation.text} mode={channelPreviewMode(msg.channelLinkPreview)} />}
                          {!msg.deletedAt && activeConv.type !== 'channel' && presentation.links.map(link => <div key={link.url} className="w-[min(320px,65vw)] max-w-full px-2 pb-2 pt-1">{activeConv.type === 'direct' ? <a href={link.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2.5 text-xs"><FileText size={16} className="shrink-0"/><span className="min-w-0 flex-1 truncate">{link.name}</span><span className="shrink-0">Open link</span></a> : link.kind === 'video' ? <video src={link.url} controls playsInline preload="metadata" className="max-h-64 w-full rounded-xl bg-black object-cover" /> : link.kind === 'image' ? <a href={link.url} target="_blank" rel="noreferrer"><img src={link.url} alt="" loading="lazy" className="max-h-64 w-full rounded-xl object-cover" /></a> : <a href={link.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-xl border border-white/[.12] bg-white/[.04] px-3 py-2 text-[13px] text-white"><FileText size={16} className="shrink-0 text-theme-accent-light" /><span className="truncate">{link.name}</span></a>}</div>)}
                          {presentation.quote && <div className="w-[min(320px,65vw)] max-w-full px-2 pb-2 pt-1"><QuoteEmbed quote={presentation.quote!.ref} defer={activeConv.type === 'direct'} /></div>}
                          {!(presentation.quote?.rest ?? presentation.text).trim() && showMessageTime && !msg.deletedAt && !(activeConv.type !== 'direct' && msg.isOwn && hasAudioAttachment) && (
                          <div className={cn('vanta-message-time flex items-center gap-1 px-3 pb-1.5 pt-0.5 text-[10px] tabular-nums', msg.isOwn ? 'justify-end text-white/75' : 'text-white/40')}>
                            <span>{currentDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}</span>
                            {msg.isOwn && (msg.failed ? <button onClick={() => retryFailedMessage(msg)} className="text-[9px] text-red-100">Retry</button> : msg.pending ? <Loader2 size={10} className="animate-spin" /> : outgoingReceiptState(msg) === 'read' ? <CheckCheck size={12} aria-label="Read" /> : <Check size={12} aria-label="Sent" />)}
                          </div>
                        )}{msg.uploading && <div className="mt-1 flex items-center gap-1.5 px-3 pb-2 text-[10px] text-[#6aa5ff]"><Loader2 size={10} className="animate-spin" /><span className="tabular-nums">Uploading {msg.uploadProgress ?? 0}%</span></div>}
                        </>)}
                        {activeConv.type === 'direct' && !msg.deletedAt && (
                          <div className="vanta-message-time vanta-direct-message-meta">
                            <time dateTime={Number.isFinite(currentDate.getTime()) ? currentDate.toISOString() : undefined}>{directTime}</time>
                            {msg.isOwn && msg.type !== 'CALL' && (msg.failed ? <button type="button" onClick={() => retryFailedMessage(msg)}>Retry</button> : msg.pending ? <Loader2 size={10} className="animate-spin" aria-label="Sending" /> : outgoingReceiptState(msg) === 'read' ? <CheckCheck size={12} aria-label="Read" /> : <Check size={12} aria-label="Sent" />)}
                          </div>
                        )}
                        {activeConv.type === 'channel' && !msg.deletedAt && <div data-channel-engagement className="px-1 pt-1">
                          {!msg.pending && token && user?.id ? <fieldset disabled={selectedMessageIds.size > 0} className="m-0 min-w-0 border-0 p-0"><ChannelPostEngagement key={msg.id} messageId={msg.id} token={token} userId={user.id} views={channelViewCounts[msg.id] ?? msg._count?.channelViews} initialComments={msg._count?.channelComments} enabled={activeConv.channelCommentsEnabled === true} canModerate={activeConv.currentRole === 'OWNER' || activeConv.channelCanModerateDelete === true} timestamp={channelTimestamp} reactions={reactionButtons}/></fieldset> : <div className="flex items-end justify-between gap-2 text-[11px] text-white/55"><div className="min-w-0">{reactionButtons}</div>{channelTimestamp}</div>}
                        </div>}
                      </div>
                      {activeConv.type !== 'channel' && (activeConv.type !== 'direct' || msg.pinnedAt) && <div className={cn('flex items-center gap-1 mt-0.5', msg.isOwn ? 'justify-end mr-1' : 'justify-start ml-1')}>
                        {msg.pinnedAt && <Pin size={9} className="text-white/40" />}
                      </div>}
                      {activeConv.type !== 'channel' && reactionButtons}

                    </div>
                      {activeConv.type === 'channel' && token && !msg.pending && !msg.deletedAt && selectedMessageIds.size === 0 && <div className="vanta-channel-action-rail" data-channel-engagement><button type="button" aria-label="Bookmark post" className="vanta-channel-post-more" onClick={() => void bookmarkChannelPost(msg)}><Bookmark size={17}/></button><button type="button" aria-label="Forward post" className="vanta-channel-post-more" onClick={() => { if (!blockSuspendedAction()) { setSharePanelMode('forward'); setSharePanelIds([msg.id]); } }}><Forward size={17}/></button><details className="relative"><summary aria-label="More post actions" className="vanta-channel-post-more cursor-pointer list-none [&::-webkit-details-marker]:hidden"><MoreVertical size={17}/></summary><div data-vanta-origin-menu className="absolute bottom-full right-0 z-30 flex gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1"><button type="button" aria-label="Share post" className="vanta-channel-post-more" onClick={() => { if (!blockSuspendedAction()) { setSharePanelMode('share'); setSharePanelIds([msg.id]); } }}><Share2 size={17}/></button><button type="button" aria-label="Select post for actions" className="vanta-channel-post-more" onClick={() => toggleMessageSelection(msg.id)}><Check size={17}/></button></div></details></div>}
                    </div>
                  </div>
                  </div>})
              )}
              <div ref={messagesEndRef} />
              </div>
              {activeConv.type !== 'direct' && pendingNewMessage && (
                <div className="sticky bottom-3 z-20 mt-3 flex justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      const viewport = messagesViewportRef.current;
                      if (viewport) viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' });
                      wasNearBottomRef.current = true;
                      setPendingNewMessage(false);
                    }}
                    className="pointer-events-auto rounded-full border border-theme-accent-classic/40 bg-[var(--surface-secondary)] px-4 py-2 text-[11px] font-semibold text-theme-accent-light shadow-lg backdrop-blur-xl transition hover:bg-[#1c1c1c]"
                  >
                    New messages ↓
                  </button>
                </div>
              )}
            </div>
            {(activeConv.type === 'direct' || activeConv.type === 'channel') && selectedReactionMessage && visibleReactions.length > 0 && !detailsOpen && (
              <ChatReactionPicker key={`${activeConversation}:${selectedReactionMessage.id}`} messageId={selectedReactionMessage.id} channel={activeConv.type === 'channel'} own={activeConv.type === 'direct' && selectedReactionMessage.isOwn} reactions={visibleReactions} activeReactions={(selectedReactionMessage.reactions ?? []).filter(item => item.userId === user?.id).map(item => item.reaction)} viewportRef={messagesViewportRef} contentRef={messagesContentRef} onReact={reaction => reactToMessage(selectedReactionMessage, reaction)} onSuccess={closeMessageSelection} />
            )}
            </div>

            {/* In-flow jump row: never cover messages, polls or call records. */}
            {activeConv.type === 'direct' && awayFromLatest && messages.length > 0 && !selectedMessageIds.size && !detailsOpen && !mediaViewer && (
              <div className="vanta-direct-latest-row">
                <button type="button" aria-label="Jump to latest message" aria-describedby={pendingNewMessage ? 'vanta-latest-new-status' : undefined} className="vanta-direct-latest-button" onMouseDown={event => event.preventDefault()} onClick={() => {
                  const viewport = messagesViewportRef.current;
                  if (!viewport) return;
                  wasNearBottomRef.current = true;
                  viewport.scrollTop = viewport.scrollHeight;
                  rememberDirectScroll(viewport);
                  setAwayFromLatest(false);
                  setPendingNewMessage(false);
                }}>
                  {pendingNewMessage && <span id="vanta-latest-new-status">New messages</span>}
                  <ArrowDown size={18} aria-hidden="true"/>
                </button>
              </div>
            )}

            {/* Message Input */}
            {selectedMessageIds.size > 0 ? (activeConv.type === 'direct' || activeConv.type === 'channel' ? null : (
              <div className={cn("z-30 shrink-0 border-t border-white/[0.08] bg-[#1F2630] px-3 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]", 'sticky bottom-0')}>
                {selectedReactionMessage && visibleReactions.length > 0 && <div className="mb-2 flex flex-wrap items-center justify-center gap-1 rounded-xl border border-white/10 bg-[#151c25] p-2">
                  {(reactionPickerMessageId === selectedReactionMessage.id ? visibleReactions : visibleReactions.slice(0, 6)).map(reaction => <button key={reaction} type="button" aria-label={`React with ${reaction}`} onClick={() => { void reactToMessage(selectedReactionMessage, reaction); closeMessageSelection(); }} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.06] text-xl hover:bg-theme-accent-classic/15">{reaction}</button>)}
                  {visibleReactions.length > 6 && <button type="button" aria-label={reactionPickerMessageId === selectedReactionMessage.id ? 'Collapse reactions' : 'More reactions'} aria-expanded={reactionPickerMessageId === selectedReactionMessage.id} onClick={() => setReactionPickerMessageId(previous => previous === selectedReactionMessage.id ? null : selectedReactionMessage.id)} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-theme-accent-light">{reactionPickerMessageId === selectedReactionMessage.id ? '⌃' : '⌄'}</button>}
                </div>}
                <div className="flex gap-1.5 [&>button]:flex-1">
                  {canPublish && <button type="button" disabled={selectedMessageIds.size !== 1} onClick={() => { const selected = messages.find(message => selectedMessageIds.has(message.id)); if (selected) { setReplyingTo(createReply(activeConversation as string, selected)); closeMessageSelection(); } }} className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl bg-[#293441] text-[10px] font-semibold text-white/85 transition hover:bg-[#354252] disabled:opacity-35"><MessageCircle size={17}/>Reply</button>}
                  <button type="button" onClick={() => void forwardSelectedMessages()} className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl bg-[#293441] text-[10px] font-semibold text-white/85 transition hover:bg-[#354252]"><Forward size={17}/>Forward</button>
                  <button type="button" onClick={() => void copySelectedMessages()} className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl bg-[#293441] text-[10px] font-semibold text-white/85 transition hover:bg-[#354252]"><Copy size={17}/>Copy</button>
                  {canEditSelection && <button type="button" onClick={() => { const selected = messages.find(message => selectedMessageIds.has(message.id)); if (selected) { closeMessageSelection(); editExistingMessage(selected); } }} className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl bg-[#293441] text-[10px] font-semibold text-white/85 transition hover:bg-[#354252] disabled:opacity-35"><Pencil size={17}/>Edit</button>}
                  {canDeleteSelection && <button type="button" onClick={requestDeleteSelectedMessages} className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl bg-[#4a2c32] text-[10px] font-semibold text-[#ffb9bd] transition hover:bg-[#5a343b]"><Trash2 size={17}/>Delete</button>}
                </div>
              </div>
            )) : canPublish ? <div className={cn("vanta-chat-composer z-30 shrink-0 bg-transparent px-2.5 pb-[max(8px,env(safe-area-inset-bottom))] pt-2", activeConv.type === 'direct' ? 'vanta-direct-composer relative' : 'sticky bottom-0', activeConv.type === 'channel' && 'vanta-channel-composer')}>
              {editingMessage && <div className="vanta-direct-compose-notice mb-2 flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white/70"><span>Editing message</span><button onClick={() => { setEditingMessage(null); setMessageInput(''); }} aria-label="Cancel editing"><X size={14} /></button></div>}
              {activeReply && <div className="vanta-direct-reply-strip mb-1.5 flex items-center gap-2 border-l-2 border-theme-accent-classic pr-2 pl-2 py-1"><button type="button" className="min-w-0 flex-1 truncate text-left text-[11px]" onClick={() => { const original = document.getElementById(`message-${activeReply.id}`); jumpToChatMessage(original); original?.classList.add('ring-1', 'ring-theme-accent-classic/70'); window.setTimeout(() => original?.classList.remove('ring-1', 'ring-theme-accent-classic/70'), 1200); }}><span className="font-semibold text-theme-accent-light">@{activeReply.sender?.username || 'user'}</span><span className="text-white/45"> · {activeReply.text || activeReply.content || 'Attachment'}</span></button><button className="grid h-6 w-6 shrink-0 place-items-center rounded text-white/40" onClick={() => setReplyingTo(null)} aria-label="Cancel reply"><X size={12} /></button></div>}
              {(recordingState === 'recording' || recordingState === 'ready' || recordingState === 'uploading') && (
                <div className="vanta-direct-recording-strip mb-2 flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#27313d] px-3 py-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-theme-accent-base/15 text-theme-accent-light">
                    {recordingState === 'recording' ? <Square size={12} /> : recordingState === 'uploading' ? <Loader2 size={13} className="animate-spin" /> : <Mic size={13} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    {recordingState === 'ready' && recordingPreviewUrlRef.current ? (
                      <VoiceNotePlayer src={recordingPreviewUrlRef.current} name="voice-note" localBlob={recordingBlobRef.current ?? undefined} recordedDuration={recordingDuration} />
                    ) : (
                      <>
                        <p className="text-xs font-medium text-white/80">{recordingState === 'recording' ? 'Recording voice note…' : recordingState === 'uploading' ? 'Uploading voice note…' : 'Voice note ready'}</p>
                        <div className="mt-1 flex items-center gap-2">
                          <span className="text-[11px] font-medium tabular-nums text-theme-accent-light">{formatVoiceTime(recordingDuration)}</span>
                          {recordingState === 'recording' && <span className="flex items-center gap-1 text-[10px] text-red-300"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" /> live</span>}
                          {recordingError && <span className="truncate text-[10px] text-red-300">{recordingError}</span>}
                        </div>
                      </>
                    )}
                  </div>
                  {recordingState === 'ready' && (
                    <button onClick={cancelRecording} className="btn-icon h-8 w-8 shrink-0 text-white/40" aria-label="Discard voice note"><X size={14} /></button>
                  )}
                </div>
              )}
              {attachmentDrafts.length > 0 && !(activeConv.type === 'channel' && showAttachmentSheet) && (
                <div className="vanta-direct-draft-strip mb-2 rounded-lg border border-white/[0.1] bg-[#101010] p-2">
                  {(() => {
                    const mediaDrafts = attachmentDrafts.filter(d => d.fileType === 'IMAGE' || d.fileType === 'VIDEO');
                    const fileDrafts = attachmentDrafts.filter(d => d.fileType === 'FILE');
                    const total = mediaDrafts.length;
                    const visible = activeConv.type === 'channel' ? mediaDrafts : total > GRID_MAX_VISIBLE ? mediaDrafts.slice(0, GRID_MAX_VISIBLE) : mediaDrafts;
                    const hiddenCount = total - visible.length;
                    return (<>
                      {total > 0 && (
                        <div className={cn('w-full gap-1.5 rounded-lg', activeConv.type === 'channel' ? 'flex overflow-x-auto pb-1' : cn('grid overflow-hidden', gridAspectClass(total), gridColumnsClass(total)))}>
                          {visible.map((draft, index) => (
                            <div key={draft.id} className={cn('relative min-w-0 overflow-hidden', activeConv.type === 'channel' ? 'h-24 w-24 shrink-0 rounded-lg' : gridTileClass(total, index))}>
                              <div className="h-full w-full bg-black">{draft.fileType === 'IMAGE'
                                ? <img src={draft.previewUrl} alt="Attachment preview" className="h-full w-full object-cover" />
                                : <video src={draft.previewUrl} muted playsInline preload="metadata" className="h-full w-full object-cover" />}</div>
                              {draft.status === 'failed' ? (
                                <button onClick={() => void uploadAllAndSend()} className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-theme-accent-classic/15 text-theme-accent-light" aria-label="Retry upload"><RefreshCw size={10}/></button>
                              ) : (
                                <button onClick={() => cancelAttachment(draft.id)} className={cn("absolute grid place-items-center rounded-full bg-black/70 text-white/90", activeConv.type === 'channel' ? 'right-1 top-1 z-[2] h-8 w-8' : '-bottom-1 -right-1 h-5 w-5')} aria-label="Remove attachment"><X size={activeConv.type === 'channel' ? 16 : 10}/></button>
                              )}
                              {draft.status === 'uploading' && <span className="absolute inset-0 grid place-items-center bg-black/40 text-[9px] text-white">{draft.progress}%</span>}
                              {draft.status === 'sending' && <span className="absolute inset-0 grid place-items-center bg-black/40 text-white/80"><Loader2 size={12} className="animate-spin"/></span>}
                              {hiddenCount > 0 && index === visible.length - 1 && (
                                <span className="absolute inset-0 z-[1] grid place-items-center bg-black/60 text-base font-semibold text-white">+{hiddenCount}</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {fileDrafts.map(draft => (
                        <div key={draft.id} className="relative mt-1.5 flex min-w-0 items-center gap-2 overflow-hidden rounded-lg border border-white/[0.08] bg-[#151517] px-2.5 py-2">
                          <FileText size={15} className="shrink-0 text-theme-accent-light" />
                          <span className="min-w-0 flex-1 truncate text-[11px] text-white/75">{draft.file.name}</span>
                          {draft.status === 'failed' ? (
                            <button onClick={() => void uploadAllAndSend()} className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-theme-accent-classic/15 text-theme-accent-light" aria-label="Retry upload"><RefreshCw size={10}/></button>
                          ) : (
                            <button onClick={() => cancelAttachment(draft.id)} className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-black/70 text-white/80" aria-label="Remove attachment"><X size={10}/></button>
                          )}
                        </div>
                      ))}
                      <p className="mt-1.5 pl-1 text-[10px] text-white/45">{readyDraftCount(attachmentDrafts)} attachment{attachmentDrafts.length === 1 ? '' : 's'} · tap ✕ to remove</p>
                    </>);
                  })()}
                </div>
              )}
              {/* Gallery-first bottom sheet: real recent media, camera tile, attachment categories. */}
              {showAttachmentSheet && (
                <>
                  <button type="button" aria-label="Close attachment picker" onClick={() => setShowAttachmentSheet(false)} className="fixed inset-0 z-[60] bg-black/60" />
                  <section role="dialog" aria-modal="true" aria-label="Choose an attachment" className={cn("vanta-chat-attachment-sheet fixed inset-x-0 bottom-0 flex", activeConv.type === 'channel' ? 'z-[105] vanta-channel-reference-gallery' : 'z-[70]', " max-h-[var(--chat-viewport-height,100dvh)] flex-col overflow-hidden bg-[var(--surface)]", activeConv.type === 'channel' && channelGalleryExpanded ? 'h-[var(--chat-viewport-height,100dvh)] pt-[env(safe-area-inset-top)]' : 'h-[min(68dvh,640px)] rounded-t-[26px] shadow-[0_-16px_60px_rgba(0,0,0,0.55)]')}>
                    {activeConv.type === 'channel' ? <header className="flex shrink-0 items-center justify-between gap-2 px-2 py-1 text-[var(--text-primary)]">
                      <button type="button" onClick={()=>setShowAttachmentSheet(false)} className="grid h-11 w-11 place-items-center" aria-label="Back to composer"><ArrowLeft size={21}/></button>
                      <button type="button" onClick={()=>setChannelGalleryExpanded(v=>!v)} className="flex min-h-11 items-center gap-1 font-semibold">{attachmentDrafts.length?attachmentDrafts.length+' selected':'Gallery'}<ChevronDown size={14}/></button>
                      <button type="button" onClick={()=>setChannelGalleryExpanded(v=>!v)} className="grid h-11 w-11 place-items-center" aria-label={channelGalleryExpanded?'Collapse gallery':'Expand gallery'}>{channelGalleryExpanded?<Minimize2 size={18}/>:<Maximize2 size={18}/>}</button>
                    </header> : <div className="flex h-10 shrink-0 items-center justify-center"><span className="h-1.5 w-14 rounded-full bg-white/20" aria-hidden="true" /></div>}
                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                      <div className="grid grid-cols-3 gap-[3px]" aria-label="Recent device photos and videos">
                        <button type="button" onClick={openCamera} disabled={isUploadingAttachment || hasBusyDraft(attachmentDrafts)} aria-label="Open camera" className={cn('relative flex items-start justify-end p-3 text-white disabled:opacity-50', activeConv.type === 'channel' ? 'row-span-2 bg-[var(--surface-secondary)] min-h-full text-[var(--text-primary)]' : 'aspect-[3/4] bg-[#0e141b]')}>
                          <Camera size={25} />
                        </button>
                        {recentChatMedia.map((item, index) => (
                          <button type="button" key={item.id} onClick={() => void pickChatRecentMedia(item)} disabled={Boolean(chatPickingMediaId) || isUploadingAttachment || hasBusyDraft(attachmentDrafts)} className="relative aspect-[3/4] overflow-hidden bg-[#101820] disabled:opacity-50" aria-label={`Attach ${item.name}`} aria-pressed={activeConv.type === 'channel' ? attachmentDrafts.some(d=>d.id===channelSelectedMedia[item.id]) : undefined}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={item.thumbnailUrl} alt="" loading={index < 8 ? "eager" : "lazy"} decoding="async" className="h-full w-full object-cover" />
                            {item.mimeType.startsWith('video/') && <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded bg-black/65 px-1.5 py-0.5 text-xs text-white"><Play size={12} fill="currentColor" /> Video</span>}
                            {activeConv.type === 'channel' && <span className={cn("absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full border-2 border-white text-xs font-bold", attachmentDrafts.some(d=>d.id===channelSelectedMedia[item.id]) ? 'vanta-channel-reference-send' : 'bg-black/40')}>{attachmentDrafts.some(d=>d.id===channelSelectedMedia[item.id]) ? attachmentDrafts.findIndex(d=>d.id===channelSelectedMedia[item.id])+1 : ''}</span>}
                            {chatPickingMediaId === item.id && <Loader2 className="absolute right-3 top-3 animate-spin text-white" size={22} />}
                          </button>
                        ))}
                      </div>
                      {chatGalleryStatus === 'permission' && (
                        <button type="button" onClick={requestChatGalleryAccess} className="m-4 rounded-xl bg-white/10 px-4 py-3 text-sm text-white">Allow access to recent photos</button>
                      )}
                      {chatGalleryStatus === 'loading' && <p className="px-4 py-3 text-sm text-white/60">Loading recent media…</p>}
                      {(chatGalleryStatus === 'unavailable' || chatGalleryStatus === 'error' || (chatGalleryStatus === 'ready' && recentChatMedia.length === 0)) && (
                        <button type="button" onClick={() => { setShowAttachmentSheet(false); window.requestAnimationFrame(() => attachmentInputRef.current?.click()); }} className="m-4 rounded-xl bg-white/10 px-4 py-3 text-sm text-white">Browse device photos and videos</button>
                      )}
                    </div>
                    {activeConv.type === 'channel' && attachmentDrafts.length > 0 ? <div className="vanta-channel-gallery-caption shrink-0 px-2 pb-[max(6px,env(safe-area-inset-bottom))] pt-2">
                      <div className="flex items-end gap-2 rounded-2xl bg-[var(--surface-secondary)] px-2 py-1">
                        <textarea rows={1} value={messageInput} onChange={e=>{if(blockSuspendedAction())return;setMessageInput(e.target.value);e.currentTarget.style.height='auto';e.currentTarget.style.height=Math.min(e.currentTarget.scrollHeight,112)+'px';}} placeholder="Add a caption…" aria-label="Add a caption" className="max-h-28 min-h-11 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-3 text-sm outline-none"/>
                        <button type="button" disabled={Boolean(chatPickingMediaId)||isUploadingAttachment||hasBusyDraft(attachmentDrafts)||Boolean(editingMessage)} onClick={sendComposer} className="vanta-channel-reference-send relative grid h-11 w-11 shrink-0 place-items-center rounded-full disabled:opacity-40" aria-label="Publish selected media"><Send size={20}/><span className="absolute -left-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border border-[var(--surface)] bg-[var(--vanta-gold-bright)] px-1 text-[10px] text-[#171b20]">{attachmentDrafts.length}</span></button>
                      </div></div> : <nav aria-label="Attachment options" className={cn("vanta-chat-attachment-tabs flex shrink-0 gap-1.5 overflow-x-auto border-t border-white/10 bg-[#1d2b38] px-3 pt-2 pb-[env(safe-area-inset-bottom,0px)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", activeConv.type === "direct" && "vanta-direct-attachment-actions")}>
                      <button type="button" onClick={() => { setShowAttachmentSheet(false); window.requestAnimationFrame(() => attachmentInputRef.current?.click()); }} className="flex min-w-[80px] shrink-0 flex-col items-center gap-1 rounded-2xl bg-[#254666] px-3 py-2 text-xs font-semibold text-[#51b7ff]"><ImageIcon size={24}/>Gallery</button>
                      <button type="button" onClick={() => { setShowAttachmentSheet(false); window.requestAnimationFrame(() => fileInputRef.current?.click()); }} className="flex min-w-[70px] shrink-0 flex-col items-center gap-1 rounded-2xl px-3 py-2 text-xs text-white"><FileText size={24}/>File</button>
                      <button type="button" onClick={() => { setShowAttachmentSheet(false); openWallet(); }} disabled={specialSending} className="flex min-w-[70px] shrink-0 flex-col items-center gap-1 rounded-2xl px-3 py-2 text-xs text-white disabled:opacity-40"><WalletIcon size={24}/>Money</button>
                      <button type="button" onClick={() => { setShowAttachmentSheet(false); sendLocationMessage(); }} disabled={specialSending} className="flex min-w-[80px] shrink-0 flex-col items-center gap-1 rounded-2xl px-3 py-2 text-xs text-white disabled:opacity-40"><MapPin size={24}/>Location</button>
                      <button type="button" onClick={() => { setShowAttachmentSheet(false); setPollDraft({ question: '', options: ['', ''], allowMultiple: false, imageFile: null }); }} disabled={specialSending || pollSubmitting} className="flex min-w-[75px] shrink-0 flex-col items-center gap-1 rounded-2xl px-3 py-2 text-xs text-white disabled:opacity-40"><BarChart3 size={24}/>Poll</button>
                      <button type="button" onClick={() => { setShowAttachmentSheet(false); setContactPickerOpen(true); }} disabled={specialSending} className="flex min-w-[80px] shrink-0 flex-col items-center gap-1 rounded-2xl px-3 py-2 text-xs text-white disabled:opacity-40"><User size={24}/>Contact</button>
                      <button type="button" onClick={() => { setShowAttachmentSheet(false); musicInputRef.current?.click(); }} disabled={specialSending} className="flex min-w-[70px] shrink-0 flex-col items-center gap-1 rounded-2xl px-3 py-2 text-xs text-white disabled:opacity-40"><Music2 size={24}/>Music</button>
                    </nav>}
                  </section>
                </>
              )}
              {pollDraft && (
                <>
                  <section role="dialog" aria-modal="true" aria-label="Create a poll" className="fixed inset-0 z-[90] flex h-[var(--chat-viewport-height,100dvh)] w-screen flex-col overflow-y-auto overscroll-contain bg-[#1F2630] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)]">
                    <header className="sticky top-0 z-10 -mx-4 mb-5 flex h-14 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#1F2630] px-4">
                      <button type="button" disabled={pollSubmitting} onClick={() => setPollDraft(null)} className="grid h-10 w-10 place-items-center rounded-full text-white/75 hover:bg-white/[0.06]" aria-label="Back to chat"><ArrowLeft size={19}/></button>
                      <h3 className="text-sm font-semibold text-white">Create a poll</h3>
                      <button type="button" disabled={pollSubmitting} onClick={() => setPollDraft(null)} className="text-xs font-medium text-white/55">Cancel</button>
                    </header>
                    <fieldset disabled={pollSubmitting || specialSending} className="min-w-0">
                    <input value={pollDraft.question} onChange={event => setPollDraft(draft => draft ? { ...draft, question: event.target.value } : draft)} maxLength={200} placeholder="Ask a question" className="h-11 w-full rounded-xl border border-white/[0.08] bg-[var(--surface-secondary)] px-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-theme-accent-classic/40" />
                    <div className="mt-3 flex items-center gap-3">
                      <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg bg-white/[0.06] px-3 text-xs font-medium text-white/80 hover:bg-white/[0.1]">
                        <ImageIcon size={15} /> Add image
                        <input type="file" accept="image/*" className="hidden" onChange={event => { const file = event.target.files?.[0] ?? null; if (file && !file.type.startsWith('image/')) { showToast?.({ type: 'error', title: 'Choose an image', message: 'Poll attachments must be image files.' }); event.target.value = ''; return; } setPollDraft(draft => draft ? { ...draft, imageFile: file } : draft); }} />
                      </label>
                      {pollDraft.imageFile && <span className="text-[11px] text-white/55">Image attached</span>}
                      {pollDraft.imageFile && <button type="button" onClick={() => setPollDraft(draft => draft ? { ...draft, imageFile: null } : draft)} className="text-[11px] text-white/45 hover:text-white">Remove</button>}
                    </div>
                    {pollImagePreviewUrl && <div className="mt-2 overflow-hidden rounded-xl border border-white/[0.08] bg-black/20"><img src={pollImagePreviewUrl} alt="Poll image preview" className="max-h-40 w-full object-contain" /></div>}
                    <label className="mt-3 flex items-center gap-2 text-xs text-white/70">
                      <input type="checkbox" checked={pollDraft.allowMultiple} onChange={event => setPollDraft(draft => draft ? { ...draft, allowMultiple: event.target.checked } : draft)} className="accent-theme-accent-classic" />
                      Allow multiple answers
                    </label>
                    <div className="mt-2 flex flex-col gap-2">
                      {pollDraft.options.map((option, optionIndex) => (
                        <div key={optionIndex} className="flex items-center gap-2">
                          <input value={option} onChange={event => setPollDraft(draft => draft ? { ...draft, options: draft.options.map((value, index) => index === optionIndex ? event.target.value : value) } : draft)} maxLength={100} placeholder={`Option ${optionIndex + 1}`} className="h-10 min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-[var(--surface-secondary)] px-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-theme-accent-classic/40" />
                          {pollDraft.options.length > 2 && <button type="button" onClick={() => setPollDraft(draft => draft ? { ...draft, options: draft.options.filter((_, index) => index !== optionIndex) } : draft)} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.06] text-white/50" aria-label="Remove option"><X size={14}/></button>}
                        </div>
                      ))}
                      {pollDraft.options.length < 10 && <button type="button" onClick={() => setPollDraft(draft => draft ? { ...draft, options: [...draft.options, ''] } : draft)} className="self-start text-[11px] font-semibold text-theme-accent-light">+ Add option</button>}
                    </div>
                    </fieldset>
                    <button type="button" onClick={() => void submitPoll()} disabled={specialSending || pollSubmitting || !pollDraft.question.trim() || pollDraft.options.filter(option => option.trim()).length < 2} className="btn-gold sticky bottom-0 mt-6 h-12 w-full shrink-0 rounded-xl text-sm font-semibold disabled:opacity-50">{specialSending || pollSubmitting ? <><Loader2 size={16} className="mr-2 inline animate-spin"/>Creating poll…</> : "Create poll"}</button>
                  </section>
                </>
              )}
              {contactPickerOpen && (
                <>
                  <button type="button" aria-label="Close contact picker" onClick={() => { setContactPickerOpen(false); setContactSearch(''); setContactResults([]); }} className="fixed inset-0 z-30 bg-black/55" />
                  <section role="dialog" aria-modal="true" aria-label="Share a contact" className="absolute inset-x-2 bottom-[calc(100%+0.65rem)] z-[70] overflow-hidden rounded-[22px] border border-theme-accent-classic/30 bg-[#0b0c0e] shadow-[0_18px_60px_rgba(0,0,0,.72)] sm:inset-x-0">
                    <div className="flex items-center justify-between border-b border-white/[.07] px-4 py-3">
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-white">Share a contact</span>
                        <span className="mt-0.5 block text-[10px] text-white/40">Find someone on VANTA</span>
                      </span>
                      <button type="button" onClick={() => { setContactPickerOpen(false); setContactSearch(''); setContactResults([]); }} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/55 transition hover:bg-white/[.07] hover:text-white" aria-label="Close"><X size={17}/></button>
                    </div>
                    <div className="p-3">
                      <div className="relative">
                        <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-white/35" />
                        <input value={contactSearch} onChange={event => void searchContacts(event.target.value)} placeholder="Search by username" autoFocus autoComplete="off" className="h-11 w-full rounded-xl border border-white/[.09] bg-[#141619] pl-10 pr-3 text-sm text-white outline-none transition placeholder:text-white/30 focus:border-theme-accent-classic/55" />
                      </div>
                      <div className="mt-2 max-h-60 overflow-y-auto scrollbar-hide">
                        {contactSearching && <p className="px-3 py-4 text-center text-xs text-white/45"><Loader2 size={14} className="mr-2 inline animate-spin text-theme-accent-light"/>Searching VANTA…</p>}
                        {!contactSearching && contactSearchError && <p role="alert" className="px-3 py-5 text-center text-xs text-rose-300">{contactSearchError}</p>}
                        {!contactSearching && !contactSearchError && contactSearch.trim().length > 0 && contactResults.length === 0 && <p className="px-3 py-5 text-center text-xs text-white/40">No matching usernames. Check the spelling and try again.</p>}
                        {!contactSearching && contactResults.map(person => (
                          <button key={person.id} type="button" onClick={() => void sendContactMessage(person)} disabled={specialSending || contactSearching} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition hover:bg-white/[.045] disabled:cursor-wait disabled:opacity-50">
                            <Avatar userId={person.id} name={person.fullName || person.username} src={person.avatar} alt={person.username || person.fullName} size="md" />
                            <span className="min-w-0 flex-1">
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate text-sm font-medium text-white">{person.fullName || person.username}</span>
                                {person.verified && <VerificationBadge type={person.verificationType || undefined} size="xs" />}
                              </span>
                              <span className="mt-0.5 block truncate text-[11px] text-white/40">@{person.username}</span>
                            </span>
                            <span className="rounded-full border border-theme-accent-classic/30 px-2.5 py-1 text-[10px] font-semibold text-theme-accent-light">Send</span>
                          </button>
                        ))}
                        {contactSearch.trim().length === 0 && <p className="px-3 py-5 text-center text-xs text-white/40">Enter a username to find and share a profile.</p>}
                      </div>
                    </div>
                  </section>
                </>
              )}
              <div className={cn("flex gap-1.5 bg-transparent px-0 py-0", activeConv.type === 'channel' ? 'items-end' : 'items-center vanta-direct-input-row')}>
                {/* Hidden native pickers — each invokes a distinct real device capability */}
                <input ref={attachmentInputRef} type="file" className="hidden" accept="image/*,video/*" multiple onChange={handleAttachment} />
                <input ref={cameraInputRef} type="file" className="hidden" accept="image/*,video/*" capture="environment" onChange={handleAttachment} />
                <input ref={musicInputRef} type="file" className="hidden" accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac" onChange={handleMusicAttachment} />
                <input ref={fileInputRef} type="file" className="hidden" accept="application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" multiple onChange={handleDocumentAttachment} />
                {activeConv.type !== 'direct' && (
                <button onClick={() => { setComposerEmojiOpen(false); setShowAttachmentSheet(value => !value); }} disabled={isUploadingAttachment || hasBusyDraft(attachmentDrafts)} className="vanta-composer-attachment btn-icon h-10 w-10 shrink-0 rounded-full bg-white/[0.045] disabled:opacity-50" aria-label="Add attachment">{isUploadingAttachment ? <Loader2 size={17} className="animate-spin" /> : <Paperclip size={22} />}</button>
                )}
                {activeConv.type !== 'channel' && (
                  <button type="button" aria-label={composerEmojiOpen ? "Close expression picker" : "Choose emoji, GIF or sticker"} aria-expanded={composerEmojiOpen} disabled={recordingState !== 'idle'} onPointerDown={event => event.preventDefault()} onClick={toggleComposerEmoji}
                    className="vanta-composer-emoji grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/65 hover:text-white">{composerEmojiOpen ? <Keyboard size={21}/> : <Smile size={23}/>}</button>
                )}
                <div className={cn("min-w-0 flex-1 relative", activeConv.type === 'channel' && 'vanta-channel-integrated-input rounded-2xl bg-[var(--surface-secondary)]')}>
                  {activeConv.type === 'channel' && recordingState === 'idle' && !attachmentDrafts.length && !editingMessage?.attachments?.length && <ChannelLinkStrip text={messageInput} mode={channelPreview} onOpen={()=>{messageInputRef.current?.blur();setChannelPreviewEditorOpen(true);}} onRemove={()=>setChannelPreview('off')}/>}
                  <div className="relative">
                  {activeConv.type === 'channel' && messageInput.trim() && <button type="button" disabled={recordingState !== 'idle'} onClick={()=>{messageInputRef.current?.blur();setChannelEditorOpen(true);}} className="absolute right-1 top-0 z-[2] grid h-9 w-9 place-items-center text-[var(--text-secondary)]" aria-label="Expand post editor"><Maximize2 size={16}/></button>}
                  <div className="absolute bottom-full left-0 right-0 mb-2 z-[95]"><MentionSuggestions mention={mentions} className="rounded-2xl" /></div>
                  <MentionTextarea
                    nativeText
                    surfaceClassName={activeConv.type === 'channel' ? 'rounded-2xl bg-[#27313d] focus-within:bg-[#354252]' : 'vanta-chat-native-composer-surface'}
                    ref={messageInputRef}
                    rows={1}
                    value={messageInput}
                    onFocus={() => { if (messageSearchOpen) closeMessageSearch(); if (composerEmojiOpen) setComposerEmojiOpen(false); }}
                    onClick={e => mentions.syncCaret(e.currentTarget)}
                    onKeyUp={e => mentions.syncCaret(e.currentTarget)}
                    onChange={e => {
                      if (blockSuspendedAction()) return;
                      setMessageInput(e.target.value);
                      mentions.syncCaret(e.currentTarget);
                      // Auto-expand vertically up to a sensible max height, then
                      // scroll inside the input. Keeps the composer compact.
                      const el = e.currentTarget;
                      el.style.height = 'auto';
                      el.style.height = `${Math.min(el.scrollHeight, activeConv.type === 'channel' ? 160 : 100)}px`;
                      if (!activeConversation || activeConv?.type === 'channel') return;
                      if (!typingActiveRef.current) {
                        typingActiveRef.current = true;
                        socketRef.current?.emit('typing:start', { conversationId: activeConversation });
                        if (typingRenewRef.current) clearInterval(typingRenewRef.current);
                        typingRenewRef.current = setInterval(() => {
                          if (typingActiveRef.current && activeConversationRef.current) socketRef.current?.emit('typing:start', { conversationId: activeConversationRef.current });
                        }, 2500);
                      }
                      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
                      typingTimerRef.current = setTimeout(() => {
                        if (typingActiveRef.current) {
                          typingActiveRef.current = false;
                          socketRef.current?.emit('typing:stop', { conversationId: activeConversationRef.current });
                        }
                        if (typingRenewRef.current) { clearInterval(typingRenewRef.current); typingRenewRef.current = null; }
                      }, 1500);
                    }}
                    disabled={recordingState !== 'idle'}
                    placeholder={activeConv.type === 'channel' ? 'Broadcast a message…' : 'Message'}
                    aria-label="Message"
                    mirrorTextColor={activeConv.type === 'direct' ? 'var(--chat-ink)' : undefined}
                    className={cn("min-h-10 w-full resize-none overflow-y-auto rounded-2xl border-0 bg-[#27313d] px-3.5 py-2.5 text-[16px] leading-5 text-white outline-none placeholder:text-white/40 focus:bg-[#354252]", activeConv.type === 'channel' ? 'max-h-40 !pr-10' : 'max-h-[100px]')}
                    enterKeyHint="enter"
                    onKeyDown={e => {
                      if (mentions.onKeyDown(e)) return;
                      // Keep Enter as a newline on phones; the visible Send button
                      // is the only send action on mobile keyboards.
                      const isMobile = window.matchMedia('(max-width: 767px)').matches;
                      if (activeConv.type !== 'channel' && !isMobile && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && (messageInput.trim() || attachmentDrafts.length)) {
                        e.preventDefault();
                        sendComposer();
                      }
                    }}
                  />
                  </div>
                  {activeConv.type === 'channel' && recordingState === 'idle' && (messageInput.trim() || attachmentDrafts.length>0) && <div className="flex items-center justify-end gap-1 px-1.5 pb-1.5">{!attachmentDrafts.length && !editingMessage?.attachments?.length && channelPreview === 'off' && channelPreviewHref(messageInput) && <button type="button" onClick={()=>setChannelPreviewEditorOpen(true)} className="mr-auto grid h-9 w-9 place-items-center text-[var(--text-secondary)]" aria-label="Restore link preview"><Link2 size={18}/></button>}<button type="button" onClick={sendComposer} disabled={Boolean(chatPickingMediaId)||isUploadingAttachment||hasBusyDraft(attachmentDrafts)} className="vanta-channel-reference-send grid h-10 w-10 shrink-0 place-items-center rounded-full disabled:opacity-40" aria-label="Publish post"><Send size={19}/></button></div>}
                </div>
                {activeConv.type === 'direct' && (
                <button onClick={() => { setComposerEmojiOpen(false); setShowAttachmentSheet(value => !value); }} disabled={isUploadingAttachment || hasBusyDraft(attachmentDrafts)} className="vanta-composer-attachment btn-icon h-10 w-10 shrink-0 rounded-full bg-white/[0.045] disabled:opacity-50" aria-label="Add attachment">{isUploadingAttachment ? <Loader2 size={17} className="animate-spin" /> : <Paperclip size={22} />}</button>
                )}
                {messageInput.trim() || attachmentDrafts.length ? (activeConv.type === 'channel' && recordingState === 'idle' ? null : (
                  <button
                    onClick={sendComposer}
                    className="vanta-direct-primary-action flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-full bg-theme-accent-classic text-[#171b20] transition-colors hover:bg-theme-accent-light"
                    aria-label={activeConv.type === 'channel' ? 'Publish post' : 'Send message'}
                  >
                    <Send size={16} />
                  </button>
                )) : recordingState === 'idle' ? (
                  <button
                    type="button"
                    onClick={() => void startVoiceRecording()}
                    className="vanta-direct-primary-action flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-full bg-theme-accent-classic text-[#171b20] transition-colors hover:bg-theme-accent-light"
                    aria-label="Record voice note"
                    title="Record voice note"
                  >
                    <Mic size={16} />
                  </button>
                ) : recordingState === 'uploading' ? (
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/[0.06] bg-[#151517] text-gray-500" aria-label="Uploading voice note"><Loader2 size={16} className="animate-spin" /></span>
                ) : recordingState === 'ready' ? (
                  <button
                    type="button"
                    onClick={() => void sendVoiceNote()}
                    className="vanta-direct-primary-action flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-theme-accent-classic/60 bg-theme-accent-classic text-[#171b20] transition-all hover:bg-theme-accent-light"
                    aria-label="Send voice note"
                    title="Send voice note"
                  >
                    <Send size={16} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopRecordingPhase}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-red-400/40 bg-red-500/15 text-red-300 transition-all hover:bg-red-500/25"
                    aria-label="Stop recording"
                    title="Stop recording"
                  >
                    <Square size={14} />
                  </button>
                )}
              </div>
              {activeConv.type === 'channel' && channelEditorOpen && <ChannelPostEditor text={messageInput} onChange={text=>{if(!blockSuspendedAction())setMessageInput(text);}} mode={channelPreview} onRemovePreview={()=>setChannelPreview('off')} onOpenPreview={()=>setChannelPreviewEditorOpen(true)} onAttachment={()=>{setChannelEditorOpen(false);setShowAttachmentSheet(true);}} onClose={()=>{setChannelEditorOpen(false);requestAnimationFrame(()=>{const el=messageInputRef.current;if(el){el.style.height='auto';el.style.height=Math.min(el.scrollHeight,160)+'px';}});}} onSend={sendComposer} hasAttachments={attachmentDrafts.length>0} busy={isUploadingAttachment||hasBusyDraft(attachmentDrafts)}/>}
              {activeConv.type === 'channel' && channelPreviewEditorOpen && !attachmentDrafts.length && !editingMessage?.attachments?.length && <ChannelLinkPreviewEditor text={messageInput} mode={channelPreview} media={attachmentDrafts.filter(d=>d.fileType==='IMAGE'||d.fileType==='VIDEO').map(d=>({url:d.previewUrl,type:d.fileType}))} onApply={mode=>{setChannelPreview(mode);setChannelPreviewEditorOpen(false);}} onClose={()=>setChannelPreviewEditorOpen(false)}/>}

              {activeConv.type !== 'channel' && composerEmojiOpen && (
                <ChatEmojiPanel key={activeConversation} token={token} onEmoji={insertComposerEmoji} onMedia={sendChatPanelMedia} preferences={expressionPreferences} onPreferencesChange={setExpressionPreferences} onClose={() => setComposerEmojiOpen(false)} onKeyboard={() => { setComposerEmojiOpen(false); messageInputRef.current?.focus({ preventScroll: true }); }} mediaDisabled={expressionSending || Boolean(editingMessage) || recordingState !== 'idle' || isUploadingAttachment || hasBusyDraft(attachmentDrafts)} />
              )}
            </div> : null}
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
            <div className="w-20 h-20 rounded-lg border border-white/10 bg-[#101010] flex items-center justify-center mb-5">
              <MessageCircle size={36} className="text-white/20" />
            </div>
            <p className="mb-2 text-xs font-semibold tracking-[.2em] text-white/30">VANTA</p>
            <h3 className="text-lg font-bold text-white mb-1">Select a chat</h3>
            <p className="text-sm text-white/30 max-w-sm">
              Choose a conversation or start a new one.
            </p>
          </div>
        )}
      </div>

      {activeConv && detailsOpen && <motion.aside initial={false} animate={{ x: 0 }} exit={{ x: 0 }} transition={{ duration: 0 }} className={cn("fixed inset-0 z-50 h-[var(--chat-viewport-height,100dvh)] w-full overscroll-contain md:left-0 md:right-0 md:w-full", activeConv.type === 'direct' ? 'vanta-direct-info-shell overflow-hidden' : 'vanta-conversation-info overflow-y-auto border-l border-[var(--border)] bg-[var(--background)]', activeConv.type === 'channel' && 'vanta-channel-info')}>
        {memberBrowserOpen && activeConv.type !== 'direct' ? <section role="dialog" aria-modal="true" aria-label={activeConv.type === 'group' ? 'Group members' : 'Channel administrators'} className="fixed inset-0 z-[60] flex h-[var(--chat-viewport-height,100dvh)] flex-col bg-[#1F2630]"><header className="flex min-h-16 items-center gap-3 border-b border-white/[0.08] px-3 pt-[max(0px,env(safe-area-inset-top))]"><button type="button" onClick={() => setMemberBrowserOpen(false)} className="btn-icon h-10 w-10 shrink-0" aria-label="Back to information"><ArrowLeft size={18}/></button><div className="min-w-0 flex-1"><h2 className="text-sm font-semibold text-white">{activeConv.type === 'group' ? 'Members' : 'Administrators'}</h2><p className="mt-0.5 text-[10px] text-white/35">{activeConv.type === 'group' ? managedEntity?._count?.members ?? activeConv.memberCount ?? activeConv.participants?.length ?? 0 : managedEntity?.members?.filter((member: any) => ['OWNER','ADMIN','MODERATOR'].includes(member.role)).length ?? 0} {activeConv.type === 'group' ? 'people in this group' : 'channel administrators'}</p></div></header><div className="border-b border-white/[0.07] p-3"><div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#151517] px-3"><Search size={15} className="shrink-0 text-white/35"/><input type="search" aria-label={activeConv.type === 'group' ? 'Find a member' : 'Find an administrator'} value={memberBrowserQuery} onChange={event => { setMemberBrowserQuery(event.target.value); setMemberBrowserLimit(50); }} placeholder={activeConv.type === 'group' ? 'Find a member' : 'Find an administrator'} className="h-11 min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/30"/></div></div><div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(20px,env(safe-area-inset-bottom))]"><div className="divide-y divide-white/[0.06]">{visibleBrowserPeople.slice(0, memberBrowserLimit).map((member: any) => { const person = member.user || member; const role = (member.userId || person.id) === managedEntity?.ownerId ? 'OWNER' : member.role || member.membershipRole; return <div key={member.userId || person.id} className="flex min-h-12 items-center gap-3 py-2"><Avatar userId={person.id} name={person.fullName || person.username} src={person.avatar} alt={person.username || person.fullName || 'Member'} size="sm"/><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-white/85">{person.fullName || person.username || 'Member'}</p><p className="mt-0.5 truncate text-[11px] text-white/35">{person.username ? `@${person.username}` : ''}</p></div>{role && role !== 'MEMBER' && <span className="rounded-full bg-theme-accent-classic/10 px-2 py-1 text-[9px] font-semibold uppercase tracking-wide text-theme-accent-classic">{role.toLowerCase()}</span>}</div>; })}{visibleBrowserPeople.length > memberBrowserLimit && <button type="button" onClick={() => setMemberBrowserLimit(n => n + 50)} className="min-h-12 w-full text-sm font-medium text-theme-accent-light">Show more people</button>}{visibleBrowserPeople.length === 0 && <p className="py-10 text-center text-xs text-white/35">{memberBrowserQuery ? 'No matching people found.' : 'Member details are unavailable.'}</p>}</div></div></section> : <>{activeConv.type !== 'direct' && <div className="vanta-community-compact-header sticky top-0 z-10 grid min-h-12 grid-cols-[auto_minmax(0,1fr)_auto] items-center border-b border-white/[0.08] bg-[#1F2630]/95 px-3 pt-[max(0px,env(safe-area-inset-top))] backdrop-blur-xl"><button onClick={() => closeChatSubview(() => setDetailsOpen(false))} className="btn-icon h-10 w-10 shrink-0" aria-label={`Close ${activeConv.type === 'group' ? 'group' : 'channel'} information`}><ArrowLeft size={18}/></button><div className="min-w-0 text-center"><h2 className="truncate text-sm font-semibold text-white">{activeConv.type === 'group' ? 'Group info' : 'Channel info'}</h2></div>{canEditEntity ? <button onClick={() => void openEntityEditor()} className="btn-icon h-10 w-10 shrink-0 text-theme-accent-light" aria-label={`Manage ${activeConv.type === 'group' ? 'group' : 'channel'}`} title={`Manage ${activeConv.type === 'group' ? 'group' : 'channel'}`}><Pencil size={16}/></button> : <span className="h-10 w-10 shrink-0" aria-hidden="true"/>}</div>}
        {activeConv.type === 'direct' ? <><DirectConversationInfo
          key={activeConv.id}
          name={activeConv.name} userId={activeConv.partnerId} avatar={activeConv.avatar} username={activeConv.username}
          verified={activeConv.verified} verificationType={activeConv.verificationType}
          presence={activeConv.online ? 'Online' : activeConv.lastSeen ? `Last seen ${formatRelativePresenceTime(activeConv.lastSeen)}` : 'Offline'}
          online={activeConv.online} muted={Boolean(activeConv.muted)} canBlock={Boolean(activeConv.partnerId && token)}
          canCall={Boolean(activeConv.partnerId && chatCalls.status === 'idle')}
          media={directArchive.media} files={directArchive.files} links={directArchive.links}
          hasMore={Boolean(messageCursor)} loading={messageLoad?.id !== activeConv.id || messageLoad.state === 'loading'}
          failed={messageLoad?.id === activeConv.id && messageLoad.state === 'error'} loadingOlder={loadingOlder}
          onBack={closeProfileToChat} onSearch={openProfileSearch}
          onProfile={() => { if (activeConv.username) router.push(`/profile/${encodeURIComponent(activeConv.username)}`); }}
          onMute={toggleMute} onBlock={blockActiveUser} onReport={() => void reportActiveConversation()}
          onCall={kind => { closeProfileToChat(); if (!blockSuspendedAction()) void chatCalls.startCall(kind); }}
          onMedia={attachment => openMediaViewer({ ...attachment, album: directArchive.media, initialIndex: directArchive.media.indexOf(attachment) })}
          onLoadMore={() => void loadOlderMessages()} onRetry={() => void fetchMessages(activeConv.id)}
        />
        </> : <div className="mx-auto w-full max-w-2xl space-y-3 px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-3">
          {activeConv.type === 'channel' ? <ChannelIdentity name={managedEntity?.name || activeConv.name} avatar={managedEntity?.avatar || activeConv.avatar} count={profileMemberCount} handle={managedEntity?.handle || activeConv.handle} badge={activeConv.verified && activeConv.verificationType ? <VerificationBadge verified type={activeConv.verificationType} size="sm"/> : undefined}/> : <div className="flex flex-col items-center px-3 text-center">
            <Avatar src={managedEntity?.avatar || activeConv.avatar} alt={activeConv.name} size="xl" wrapperClassName="!h-20 !w-20" className="!h-20 !w-20"/>
            <h3 className="mt-2 break-words text-lg font-semibold text-white">{managedEntity?.name || activeConv.name}</h3>
            <p className="mt-1 text-sm text-white/50">{profileMemberCount === undefined ? (activeConv.type === 'group' ? 'Group' : 'Channel') : <>{profileMemberCount.toLocaleString()} {activeConv.type === 'group' ? 'members' : 'subscribers'}</>}</p>
          </div>}

          {activeConv.type === 'channel' ? <>
            <div className={cn("grid gap-2", profileIsOwner ? "grid-cols-[1.5fr_1fr_1fr]" : "grid-cols-2 sm:grid-cols-4")} aria-label="Channel actions">
              <ChannelAction primary onClick={closeProfileToChat}><FileText size={16}/>View posts</ChannelAction>
              <ChannelAction pressed={Boolean(activeConv.muted)} onClick={() => void toggleMute()}>{activeConv.muted ? <Bell size={16}/> : <BellOff size={16}/>} {activeConv.muted ? 'Unmute' : 'Mute'}</ChannelAction>
              <ChannelAction onClick={openProfileSearch}><Search size={16}/>Search</ChannelAction>
              {!profileIsOwner && <ChannelAction onClick={() => setLeaveDialog(true)}><UserMinus size={16}/><span className="text-[var(--error)]">Leave</span></ChannelAction>}
            </div>
            <div className="vanta-channel-metrics grid grid-cols-3 gap-1 rounded-xl border px-2 py-2 text-center" aria-label="Loaded channel content">
              {[{label:'Posts',value:profileMessages.length},{label:'Media',value:profileMedia.length},{label:'Links',value:profileLinks.length}].map(item => <div key={item.label} className="min-w-0"><p className="text-lg font-semibold tabular-nums">{item.value.toLocaleString()}</p><p className="vanta-channel-muted text-xs">{item.label}</p></div>)}
              <p className="vanta-channel-muted col-span-3 mt-1 text-[11px]">From loaded conversation history</p>
            </div>
          </> : <div className={cn('grid gap-2', profileIsOwner ? 'grid-cols-3' : 'grid-cols-4')} aria-label="Conversation actions">
            <button type="button" onClick={closeProfileToChat} className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl bg-[#151517] px-1 py-2 text-xs text-theme-accent-light hover:bg-white/[0.08]"><MessageCircle size={21}/><span>{activeConv.type === 'group' ? 'Message' : 'View posts'}</span></button>
            <button type="button" onClick={() => void toggleMute()} aria-pressed={Boolean(activeConv.muted)} className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl bg-[#151517] px-1 py-2 text-xs text-theme-accent-light hover:bg-white/[0.08]">{activeConv.muted ? <Bell size={21}/> : <BellOff size={21}/>}<span>{activeConv.muted ? 'Unmute' : 'Mute'}</span></button>
            <button type="button" onClick={openProfileSearch} className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl bg-[#151517] px-1 py-2 text-xs text-theme-accent-light hover:bg-white/[0.08]"><Search size={21}/><span>Search</span></button>
            {!profileIsOwner && <button type="button" onClick={() => setLeaveDialog(true)} className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl bg-[#151517] px-1 py-2 text-xs text-red-300 hover:bg-red-500/[0.08]"><UserMinus size={21}/><span>Leave</span></button>}
          </div>}

          <div className="vanta-community-card px-4 py-3">
              <h4 className="text-sm font-semibold text-theme-accent-light">{activeConv.type === 'channel' ? 'About' : 'Info'}</h4>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-white/85">{(managedEntity?.description || activeConv.description || '').trim() || 'No description yet.'}</p>
              {managedEntity?.visibility && <p className="mt-2 flex items-center gap-1.5 text-xs text-white/50">{managedEntity.visibility === 'PRIVATE' ? <Lock size={13}/> : <Globe2 size={13}/>} {managedEntity.visibility === 'PRIVATE' ? 'Private' : 'Public'} {activeConv.type}</p>}
          </div>
          <div className="vanta-community-card overflow-hidden">
            {managedEntity?.visibility === 'PUBLIC' && managedEntity?.id && <PublicCommunityShare key={managedEntity.id} entityId={managedEntity.id} name={managedEntity.name || activeConv.name}/>}
            {managedEntity?.visibility === 'PRIVATE' && managedEntity?.id && isManagedOwner && <PrivateCommunityInvites key={managedEntity.id} kind={activeConv.type === 'channel' ? 'channel' : 'group'} entityId={managedEntity.id}/>}
            {activeConv.type === 'group' && !profilePeople.length && <button type="button" onClick={() => { setMemberBrowserQuery(''); setMemberBrowserLimit(50); setMemberBrowserOpen(true); }} className="flex min-h-12 w-full items-center gap-3 border-t border-white/[0.07] px-4 text-left text-sm text-white/85 hover:bg-white/[0.05]"><Users size={18} className="text-theme-accent-classic"/><span className="flex-1">{activeConv.type === 'group' ? 'Members' : 'Administrators'}</span><span className="text-xs text-white/50">{activeConv.type === 'group' ? profileMemberCount : managedEntity ? profilePeople.length : ''}</span><ChevronRight size={16} className="text-white/35"/></button>}
            {canManageEntityMembers && <button type="button" onClick={() => void openEntityEditor('people')} className="flex min-h-12 w-full items-center gap-3 border-t border-white/[0.07] px-4 text-left text-sm text-white/85 hover:bg-white/[0.05]"><UserPlus size={18} className="text-theme-accent-classic"/><span className="flex-1">{activeConv.type === 'group' ? 'Manage members' : 'Manage subscribers'}</span><ChevronRight size={16} className="text-white/35"/></button>}
          </div>

          <div className="vanta-community-card overflow-hidden">
            <div className="flex border-b border-white/[0.08]" role="group" aria-label="Profile content">
              {(['people', 'media', 'files', 'links'] as const).map(tab => <button key={tab} type="button" aria-pressed={entityProfileTab === tab} onClick={() => setEntityProfileTab(tab)} className={cn('min-h-12 min-w-0 flex-1 border-b-2 px-1 text-xs font-medium transition', entityProfileTab === tab ? 'border-theme-accent-classic text-theme-accent-light' : 'border-transparent text-white/50 hover:text-white')}>{tab === 'people' ? (activeConv.type === 'group' ? 'Members' : 'Admins') : tab === 'media' ? 'Media' : tab === 'files' ? 'Files' : 'Links'}</button>)}
            </div>
            {entityProfileTab === 'people' ? <div className="divide-y divide-white/[0.06] px-3">
              {isLoadingEntityInfo && !profilePeople.length ? <p className="flex items-center justify-center gap-2 py-7 text-xs text-white/50"><Loader2 size={14} className="animate-spin"/>Loading details</p> : <>
                {profilePeople.slice(0, 8).map((member: any) => { const person = member.user || member; const role = (member.userId || person.id) === managedEntity?.ownerId ? 'OWNER' : member.role || member.membershipRole; return <div key={member.userId || person.id} className="flex min-h-12 items-center gap-3 py-2"><Avatar userId={person.id} name={person.fullName || person.username} src={person.avatar} alt={person.fullName || person.username || 'Member'} size="sm"/><div className="min-w-0 flex-1"><p className="truncate text-sm text-white/85">{person.fullName || person.username || 'Member'}</p>{person.username && <p className="truncate text-xs text-white/45">@{person.username}</p>}</div>{role && role !== 'MEMBER' && <span className="shrink-0 text-xs capitalize text-theme-accent-classic">{role.toLowerCase()}</span>}</div>; })}
                {!profilePeople.length && <p className="py-7 text-center text-xs text-white/45">People details are unavailable.</p>}
                {profilePeople.length > 0 && <button type="button" onClick={() => { setMemberBrowserQuery(''); setMemberBrowserLimit(50); setMemberBrowserOpen(true); }} className="min-h-12 w-full text-sm font-medium text-theme-accent-light">View all {activeConv.type === 'group' ? 'members' : 'administrators'}</button>}
              </>}
            </div> : <div className="p-3">
              <p className="mb-3 text-xs text-white/45">{messageCursor ? "Showing shared content from loaded messages. Load earlier messages to see more." : "Shared content from available conversation history."}</p>
              {entityProfileTab === 'media' && (profileMedia.length ? <div className="grid grid-cols-3 gap-1.5">{profileMedia.slice(0, profileMediaLimit).map((attachment, index) => <button key={`${attachment.messageId}-${attachment.id || index}`} type="button" onClick={() => openMediaViewer(attachment)} aria-label={`Open ${attachment.fileName || attachment.fileType.toLowerCase()}`} className="relative aspect-square overflow-hidden rounded-md bg-black"><ChannelMediaPreview url={attachment.url} type={attachment.fileType} name={attachment.fileName}/></button>)}</div> : <p className="py-7 text-center text-xs text-white/45">No media in loaded messages.</p>)}
              {entityProfileTab === 'media' && profileMedia.length > profileMediaLimit && <button type="button" onClick={() => setProfileMediaLimit(n => n + 24)} className="mt-2 min-h-11 w-full text-sm font-medium text-theme-accent-light">Show more media</button>}
              {entityProfileTab === 'files' && (profileFiles.length ? <div className="divide-y divide-white/[0.06]">{profileFiles.map((attachment, index) => <a key={`${attachment.messageId}-${attachment.id || index}`} href={attachment.url} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center gap-3 py-2 text-sm text-white/85"><FileText size={18} className="shrink-0 text-theme-accent-classic"/><span className="min-w-0 flex-1 truncate">{attachment.fileName || 'Shared file'}</span><ChevronRight size={15} className="shrink-0 text-white/35"/></a>)}</div> : <p className="py-7 text-center text-xs text-white/45">No files in loaded messages.</p>)}
              {entityProfileTab === 'links' && (profileLinks.length ? <div className="divide-y divide-white/[0.06]">{profileLinks.map((link, index) => <a key={`${link.href}-${index}`} href={link.href} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center gap-3 py-2 text-sm text-theme-accent-light"><Globe2 size={18} className="shrink-0"/><span className="min-w-0 flex-1 truncate">{link.host}</span><ChevronRight size={15} className="shrink-0 text-white/35"/></a>)}</div> : <p className="py-7 text-center text-xs text-white/45">No links in loaded messages.</p>)}
              {messageCursor && <button type="button" onClick={() => void loadOlderMessages()} disabled={loadingOlder} className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-theme-accent-classic/25 text-sm font-medium text-theme-accent-light disabled:opacity-50">{loadingOlder && <Loader2 size={15} className="animate-spin"/>}{loadingOlder ? 'Loading earlier messages…' : 'Load earlier messages'}</button>}
            </div>}
          </div>
        </div>}
        </>}
      </motion.aside>}

      {leaveDialog && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-5" role="alertdialog" aria-modal="true" aria-labelledby="leave-dialog-title">
          <div className="w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#151517] p-5 shadow-2xl">
            <h2 id="leave-dialog-title" className="text-base font-semibold text-white">Leave {activeConv?.type === 'group' ? 'Group' : 'Channel'}?</h2>
            <p className="mt-2 text-sm text-white/50">Are you sure you want to leave {activeConv?.type === 'group' ? 'this group' : 'this channel'}?</p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setLeaveDialog(false)} className="rounded-lg border border-white/[0.1] px-4 py-2 text-sm font-medium text-white/70 hover:bg-white/[0.05]">Cancel</button>
              <button type="button" onClick={() => void handleLeaveActiveConversation()} disabled={isLeaving} className="rounded-lg bg-theme-accent-classic px-4 py-2 text-sm font-semibold text-black hover:bg-theme-accent-light disabled:opacity-60">{isLeaving ? 'Leaving...' : 'Leave'}</button>
            </div>
          </div>
        </div>
      )}

      <AnimatePresence>
        {mediaViewer && (mediaViewer.album ? <ChannelMediaGallery key={mediaViewer.url} direct={activeConv?.type === 'direct'} items={mediaViewer.album} initialIndex={mediaViewer.initialIndex ?? 0} caption={mediaViewer.caption ?? ''} onClose={() => closeChatSubview(() => setMediaViewer(null))}/> : mediaViewer.fileType === 'VIDEO' ? (
          <VideoFullscreenPlayer
            key={mediaViewer.url}
            attachment={mediaViewer}
            onClose={() => closeChatSubview(() => setMediaViewer(null))}
          />
        ) : (
          <motion.div role="dialog" aria-modal="true" aria-label={mediaViewer.fileName || 'Media viewer'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[100] flex h-[var(--chat-viewport-height,100dvh)] w-screen flex-col overflow-hidden bg-black">
            <header className="flex shrink-0 items-center gap-3 border-b border-white/[0.08] bg-black/90 px-3 pb-3 pt-[max(12px,env(safe-area-inset-top))] backdrop-blur-xl">
              <button type="button" onClick={() => closeChatSubview(() => setMediaViewer(null))} className="grid h-10 w-10 place-items-center rounded-full text-[#c8c8cc] transition hover:bg-white/[0.08] hover:text-white" aria-label="Close media viewer"><ArrowLeft size={19}/></button>
              <p className="min-w-0 flex-1 truncate text-xs font-medium text-[#f5f5f5]">{mediaViewer.fileName || 'Shared media'}</p>
              <a href={mediaViewer.url} download={mediaViewer.fileName} target="_blank" rel="noreferrer" className="rounded-lg border border-white/[0.1] px-3 py-2 text-[10px] font-medium text-[#c8c8cc] transition hover:bg-white/[0.06] hover:text-white">Download</a>
            </header>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
              <img src={mediaViewer.url} alt={mediaViewer.fileName || 'Shared image'} className="max-h-full max-w-full object-contain"/>
            </div>
          </motion.div>
        ))}

        {deleteConfirmMessage && <DeleteConfirmDialog title="Delete message" description={activeConv?.type === 'channel' ? 'This post will be removed for everyone in the channel.' : 'By default this removes the message only for you.'} confirmLabel={activeConv?.type === 'channel' ? 'Delete for everyone' : 'Delete'} checkboxLabel={activeConv?.type !== 'channel' && deleteConfirmMessage.isOwn ? (activeConv?.type === "direct" ? "Also delete for @" + (activeConv.username || activeConv.name) : "Also delete for everyone") : undefined} checkboxChecked={deleteForEveryone} onCheckboxChange={setDeleteForEveryone} onCancel={() => { setDeleteConfirmMessage(null); setDeleteForEveryone(false); }} onConfirm={() => void confirmDeleteMessage()} />}
        {deleteSelectedConfirmOpen && <DeleteConfirmDialog title="Delete selected messages" description={activeConv?.type === 'channel' ? 'These posts will be removed for everyone in the channel.' : 'By default this removes the selected messages only for you.'} confirmLabel={activeConv?.type === 'channel' ? 'Delete for everyone' : 'Delete'} checkboxLabel={activeConv?.type !== 'channel' && messages.some(message => selectedMessageIds.has(message.id) && message.isOwn) ? (activeConv?.type === "direct" ? "Also delete for @" + (activeConv.username || activeConv.name) : "Also delete for everyone") : undefined} checkboxChecked={deleteForEveryone} onCheckboxChange={setDeleteForEveryone} onCancel={() => { setDeleteSelectedConfirmOpen(false); setDeleteForEveryone(false); }} onConfirm={() => void confirmDeleteSelectedMessages()} />}
        {editEntityOpen && canEditEntity && activeConv && activeConv.type !== 'direct' && (<>
          <div onClick={() => closeChatSubview(() => setEditEntityOpen(false))} className="fixed inset-0 z-[70] bg-black/60" aria-label="Close management" />
          <motion.div initial={false} animate={{ opacity: 1 }} exit={{ opacity: 1 }} className="fixed inset-0 z-[70] pointer-events-none"><motion.div initial={false} animate={{ x: 0 }} exit={{ x: 0 }} transition={{ duration: 0 }} className={cn("vanta-entity-settings pointer-events-auto ml-auto h-[var(--chat-viewport-height,100dvh)] w-full max-w-none overflow-y-auto overscroll-contain border-0 bg-[var(--background)] pb-[max(16px,env(safe-area-inset-bottom))]", activeConv.type === 'channel' && 'vanta-channel-settings')}>
          <header className="vanta-community-compact-header sticky top-0 z-10 flex min-h-12 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#1F2630]/95 px-4 pt-[max(0px,env(safe-area-inset-top))] backdrop-blur-xl"><button onClick={() => { if (entitySettingsTab !== 'hub') { setEntitySettingsTab('hub'); setOwnershipConfirm(null); setOwnershipAcknowledged(false); } else closeChatSubview(() => setEditEntityOpen(false)); }} className="btn-icon h-11 w-11 shrink-0" aria-label={entitySettingsTab !== 'hub' ? 'Back to management sections' : 'Close management'}><ArrowLeft size={18}/></button><div className="min-w-0 text-center"><h2 className="text-sm font-semibold text-[#f5f5f5]">{activeConv.type === 'group' ? ({hub:'Group settings',info:'Group information',people:'Members',permissions:'Permissions',engagement:'Reactions & welcome',ownership:'Ownership',insights:'Statistics'} as const)[entitySettingsTab] : ({hub:'Manage Channel',info:'Edit Channel',people:'Subscribers',permissions:'Permissions',engagement:'Reactions & welcome',ownership:'Transfer Ownership',insights:'Channel Statistics'} as const)[entitySettingsTab]}</h2><p className="text-[9px] uppercase tracking-[.16em] text-theme-accent-classic">{isManagedOwner ? 'Owner controls' : 'Administrator controls'}</p></div>{entitySettingsTab === 'info' && canEditEntityInfo ? <button onClick={saveEntityChanges} disabled={isSavingEntity || isUploadingAvatar || !editName.trim()} className="btn-gold h-9 px-4 text-xs disabled:opacity-40 font-semibold">{isSavingEntity ? <Loader2 size={15} className="animate-spin"/> : 'Save'}</button> : <span className="w-12 shrink-0" aria-hidden="true"/>}</header>
          <div className="mx-auto w-full max-w-2xl px-3.5">
            {activeConv.type === 'channel' ? entitySettingsTab === 'hub' && <ChannelManagementHub name={managedEntity?.name || activeConv.name} avatar={managedEntity?.avatar || activeConv.avatar} description={managedEntity?.description || activeConv.description} count={managedEntity?._count?.members ?? activeConv.memberCount} allowed={([
              canEditEntityInfo && 'info', canManageEntityMembers && 'people', canManageEntityPermissions && 'permissions', canManageEntityPermissions && 'engagement', isManagedOwner && 'ownership', canViewEntityInsights && 'insights'
            ].filter(Boolean) as ChannelManagementTab[])} onSelect={tab=>{setEntitySettingsTab(tab);setOwnershipConfirm(null);setOwnershipAcknowledged(false);}}/> : entitySettingsTab === 'hub' && <div className="space-y-3 py-4"><div className="flex flex-col items-center gap-2 px-3 pb-2 text-center"><Avatar src={managedEntity?.avatar || activeConv.avatar} alt={activeConv.name} size="xl" wrapperClassName="!h-20 !w-20" className="!h-20 !w-20"/><h3 className="text-lg font-semibold">{managedEntity?.name || activeConv.name}</h3><p className="text-xs text-[var(--text-secondary)]">{profileMemberCount === undefined ? 'Group' : profileMemberCount.toLocaleString() + ' members'}</p></div><div className="vanta-community-card px-4 py-3"><h4 className="text-sm font-semibold text-theme-accent-classic">Description</h4><p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-secondary)]">{(managedEntity?.description || activeConv.description || '').trim() || 'No description yet.'}</p></div><nav className="space-y-2" aria-label="Management sections">
              {([{ id: 'info', label: 'Information', icon: Info, visible: canEditEntityInfo }, { id: 'people', label: 'Members', icon: Users, visible: canManageEntityMembers }, { id: 'permissions', label: 'Permissions', icon: Shield, visible: canManageEntityPermissions }, { id: 'engagement', label: 'Reactions & welcome', icon: Smile, visible: canManageEntityPermissions }, { id: 'ownership', label: 'Ownership', icon: Crown, visible: isManagedOwner }, { id: 'insights', label: 'Statistics', icon: BarChart3, visible: canViewEntityInsights }] as const).filter(item => item.visible).map(item => <button key={item.id} type="button" onClick={() => { setEntitySettingsTab(item.id); setOwnershipConfirm(null); setOwnershipAcknowledged(false); }} className="vanta-community-card flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left text-sm font-semibold"><item.icon size={20} className="shrink-0 text-theme-accent-classic"/><span className="min-w-0 flex-1">{item.label}</span><ChevronRight size={17} className="shrink-0 text-[var(--text-secondary)]"/></button>)}
            </nav></div>}
            <div hidden={entitySettingsTab !== 'info' || !canEditEntityInfo}>
            {activeConv.type === 'channel' && <div className="py-3"><p className="vanta-channel-muted mb-2 text-xs">Live identity preview</p><ChannelIdentity name={editName || activeConv.name} avatar={editAvatar} description={editDescription} handle={editHandle} count={managedEntity?._count?.members ?? activeConv.memberCount}/></div>}
            <section className="flex flex-col items-center border-b border-white/[0.06] px-4 pb-5 pt-6"><div className="relative"><button onClick={() => editAvatarInputRef.current?.click()} disabled={!canEditEntityInfo || isUploadingAvatar} className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border border-theme-accent-classic/25 bg-[#151517]" aria-label="Change photo">{editAvatar ? <Avatar src={editAvatar} alt={`${activeConv.name} photo`} size="xl" className="!h-full !w-full"/> : <Camera size={20} className="text-white/35"/>}{isUploadingAvatar && <span className="absolute inset-0 grid place-items-center bg-black/70"><Loader2 size={16} className="animate-spin"/></span>}<span className="absolute inset-x-0 bottom-0 grid h-7 place-items-center bg-black/60"><Camera size={13} className="text-white/85"/></span></button></div><input ref={editAvatarInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={uploadEntityAvatar}/><h3 className="mt-3 text-lg font-semibold text-[#f5f5f5]">{editName || activeConv.name}</h3><p className="mt-0.5 text-xs text-[#c8c8cc]/55">{managedEntity?._count?.members ?? managedEntity?.members?.length ?? 0} {activeConv.type === 'channel' ? 'subscribers' : 'members'}</p><div className="mt-3 flex gap-2">{editAvatar && <button onClick={() => setEditAvatar(null)} disabled={!canEditEntityInfo} className="btn-ghost h-8 rounded-full border border-white/[0.1] px-4 text-[11px] text-red-300 hover:text-red-200 disabled:opacity-40">Remove</button>}</div></section>

            {/* Identity */}
            <section className="vanta-community-card mt-3"><div className="border-b border-white/[0.06] px-4 pb-3 pt-3 text-[10px] font-semibold uppercase tracking-[.16em] text-white/30 flex items-center gap-2">{activeConv.type === 'channel' ? <Megaphone size={13} className="text-theme-accent-classic"/> : <Users size={13} className="text-theme-accent-classic"/>}{activeConv.type === 'channel' ? 'Channel information' : 'Group information'}</div>
              <div className="space-y-2 p-2">
                <label className="vanta-community-field-card flex items-center gap-3 px-3 py-3"><Pencil size={16} className="shrink-0 text-white/35"/><div className="min-w-0 flex-1"><span className="block text-[10px] uppercase tracking-[.12em] text-white/35">Name</span><input value={editName} maxLength={60} disabled={!canEditEntityInfo} onChange={event => setEditName(event.target.value)} className="mt-1.5 w-full rounded-lg bg-transparent text-sm text-[#f5f5f5] outline-none" placeholder="Give it a name"/></div></label>
                <label className="vanta-community-field-card flex items-start gap-3 px-3 py-3"><FileText size={16} className="mt-2.5 shrink-0 text-white/35"/><div className="min-w-0 flex-1"><span className="block text-[10px] uppercase tracking-[.12em] text-white/35">Description</span><textarea value={editDescription} maxLength={500} disabled={!canEditEntityInfo} onChange={event => setEditDescription(event.target.value)} rows={4} placeholder={`What is this ${activeConv.type === 'group' ? 'group' : 'channel'} about?`} className="mt-2 w-full resize-none rounded-xl border border-white/[0.08] bg-[#101012] px-3 py-2.5 text-sm leading-relaxed text-[#f5f5f5] outline-none placeholder:text-white/25 focus:border-theme-accent-classic/40" /><span className="mt-1.5 text-right text-[10px] tabular-nums text-white/25">{editDescription.length}/500</span></div></label>
                {activeConv.type === 'channel' && <label className="vanta-community-field-card flex items-center gap-3 px-3 py-3"><AtSign size={16} className="shrink-0 text-white/35"/><div className="min-w-0 flex-1"><span className="block text-[10px] uppercase tracking-[.12em] text-white/35">Handle</span><div className="mt-1.5 flex items-center text-sm text-[#f5f5f5]"><span className="text-white/30 pr-1">@</span><input value={editHandle} disabled={!canEditEntityInfo} onChange={event => setEditHandle(event.target.value.replace(/[^a-zA-Z0-9_]/g, ''))} className="min-w-0 flex-1 bg-transparent outline-none" placeholder="channel_handle"/></div></div></label>}
                {activeConv.type === 'channel' && <div className="vanta-community-field-card p-3"><div className="flex items-start gap-3"><div className="mt-0.5 shrink-0">{editVisibility === 'PUBLIC' ? <Globe2 size={17} className="text-theme-accent-classic"/> : <Lock size={17} className="text-theme-accent-classic"/>}</div><div className="min-w-0 flex-1"><p className="text-sm text-[#f5f5f5]">Who can access this channel?</p><p className="mt-1 text-[10px] leading-relaxed text-white/35">{editVisibility === 'PUBLIC' ? 'Anyone on VANTA can see it in discovery, join it, and read posts. Only you and your team can post.' : 'Only people you add can access it. It is hidden from discovery.'}</p></div><button onClick={() => setEditVisibility(value => value === 'PUBLIC' ? 'PRIVATE' : 'PUBLIC')} disabled={!canEditEntityInfo} className={cn('relative h-6 w-11 shrink-0 rounded-full border transition', editVisibility === 'PUBLIC' ? 'border-theme-accent-classic/60 bg-theme-accent-classic/25' : 'border-white/15 bg-[#202023]')} aria-label="Toggle channel access" aria-checked={editVisibility === 'PUBLIC'} role="switch"><span data-vanta-toggle-thumb className={cn('absolute top-0.5 h-4.5 w-4.5 rounded-full transition-all', editVisibility === 'PUBLIC' ? 'left-[22px] bg-theme-accent-light' : 'left-0.5 bg-[#c8c8cc]')}/></button></div><div className="mt-3 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5"><p className="text-[10px] leading-relaxed text-white/35">{editVisibility === 'PUBLIC' ? 'Making it private later hides it from new people but existing members keep access.' : 'Making it public later lets anyone join and read posts.'}</p></div></div>}
              </div>
            </section>

            

            </div>
            <div hidden={entitySettingsTab !== 'people' || !canManageEntityMembers}>
            {activeConv.type === 'channel' && entitySettingsTab === 'people' && canManageEntityMembers && <ChannelSubscribers key={editEntityId} members={managedEntity?.members || []} ownerId={managedEntity?.ownerId} currentUserId={user?.id} count={managedEntity?._count?.members ?? activeConv.memberCount} busy={Boolean(managementBusy)} canChangeRole={isManagedOwner} canRemove={canRemoveEntityMembers} onRole={(member,role)=>void changeManagedRole(member,role)} onRemove={removeManagedMember} onDetailChange={setChannelSubscriberDetailOpen}/>}
            {(activeConv.type !== 'channel' || !channelSubscriberDetailOpen) && <section className="vanta-community-card mt-3 p-2"><div className="flex items-center justify-between border-b border-white/[0.06] px-4 pb-3 pt-3"><div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.16em] text-white/30">{activeConv.type === 'channel' ? <Globe2 size={13} className="text-theme-accent-classic"/> : <Users size={13} className="text-theme-accent-classic"/>}{activeConv.type === 'channel' ? 'Add subscribers' : 'Members'}</div><span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-white/[0.06] px-1.5 text-[10px] tabular-nums text-white/50">{managedEntity?._count?.members ?? managedEntity?.members?.length ?? 0}</span></div>
              {activeConv.type === 'group' && <div className="flex gap-2 px-3 py-3" aria-label="Filter people">
                {(['all', 'admins'] as const).map(filter => <button key={filter} type="button" aria-pressed={managementMemberFilter === filter} onClick={() => setManagementMemberFilter(filter)} className={cn('min-h-10 rounded-lg px-4 text-xs font-medium', managementMemberFilter === filter ? 'bg-theme-accent-classic/15 text-theme-accent-light' : 'bg-white/[0.04] text-white/60')}>{filter === 'all' ? 'Everyone' : 'Administrators'}</button>)}
              </div>}
              {canManageEntityMembers && <><SubscriberSearch label="Search people to add" placeholder="Search people to add" value={managementSearch} onChange={value => void searchManagementUsers(value)} busy={managementBusy === 'members'}/>
              {managementResults.length > 0 && <div className="border-y border-white/[0.06] bg-[#101012]">{managementResults.slice(0, 8).map(person => <button key={person.id} onClick={() => void addManagedMember(person)} className="flex w-full items-center gap-3 border-b border-white/[0.05] px-3 py-2.5 text-left last:border-0"><Avatar userId={person.id} name={person.fullName || person.username} src={person.avatar} alt={person.username || person.fullName} size="sm"/><div className="min-w-0 flex-1"><p className="truncate text-xs text-white">{person.fullName || person.username}</p><p className="truncate text-[10px] text-white/35">@{person.username}</p></div><span className="inline-flex items-center gap-1 rounded-full bg-theme-accent-classic/10 px-2 py-0.5 text-[10px] text-theme-accent-light"><UserPlus size={12}/>Add</span></button>)}</div>}
              </>}{activeConv.type === 'group' && <div className="mt-3 divide-y divide-white/[0.06]">{(managedEntity?.members || []).filter((member: any) => managementMemberFilter === 'all' || member.userId === managedEntity?.ownerId || ['OWNER', 'ADMIN', 'MODERATOR'].includes(member.role)).map((member: any) => { const owner = member.userId === managedEntity?.ownerId; const elevated = owner || ['ADMIN', 'MODERATOR'].includes(member.role); return <div key={member.userId} className="flex min-h-12 items-center gap-3 px-3 py-2"><Avatar userId={member.user?.id || member.userId} name={member.user?.fullName || member.user?.username} src={member.user?.avatar} alt={member.user?.username || 'Member'} size="sm"/><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-[#f5f5f5]">{member.user?.fullName || member.user?.username}</p><div className="mt-0.5 flex items-center gap-1.5"><span className="truncate text-[10px] text-white/35">@{member.user?.username}</span>{elevated && <span className="inline-flex items-center gap-1 rounded-full bg-theme-accent-classic/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-theme-accent-classic">{owner ? <Crown size={9}/> : <Shield size={9}/>} {owner ? 'Owner' : member.role === 'MODERATOR' ? 'Moderator' : 'Admin'}</span>}</div></div>{!owner && member.userId !== user?.id && <div className="flex items-center gap-1.5">{isManagedOwner && <button disabled={managementBusy === member.userId} onClick={() => void changeManagedRole(member, elevated ? 'MEMBER' : 'ADMIN')} className="btn-ghost h-8 px-2.5 text-[11px] text-theme-accent-classic hover:text-theme-accent-light" aria-label={elevated ? 'Remove administrator rights' : 'Promote to administrator'}>{managementBusy === member.userId ? <Loader2 size={13} className="animate-spin"/> : elevated ? 'Demote' : 'Promote'}</button>}{canRemoveEntityMembers && (!elevated || isManagedOwner) && <button onClick={() => removeManagedMember(member)} className="btn-ghost h-8 px-2.5 text-[11px] text-red-300 hover:text-red-200" aria-label="Remove member"><UserMinus size={13}/>Remove</button>}</div>}</div>})}</div>}
            </section>}

            </div>
            <div hidden={entitySettingsTab !== 'ownership' || !isManagedOwner}>
            {isManagedOwner && (
              <section className="mt-4 rounded-2xl border border-theme-accent-classic/25 bg-theme-accent-classic/[0.04]">
                <div className="flex items-center gap-2 border-b border-theme-accent-classic/15 px-4 pb-3 pt-3 text-[10px] font-semibold uppercase tracking-[.16em] text-theme-accent-classic"><Crown size={13}/>Transfer ownership</div>
                <div className="px-3 py-3">
                  <p className="text-xs leading-relaxed text-white/65">Pass this {activeConv.type === 'group' ? 'group' : 'channel'} to another member. You will keep administrator access but will no longer be the owner.</p>
                  {ownershipConfirm ? (
                    <div className="mt-3">
                      <div className="rounded-xl border border-theme-accent-classic/25 bg-theme-accent-classic/[0.07] px-3.5 py-3">
                        <p className="text-xs font-semibold text-[#f5f5f5]">Transfer to @{ownershipConfirm.user?.username || 'this member'}?</p>
                        <p className="mt-1.5 text-[10px] leading-relaxed text-white/40">After confirming, they become the owner and can manage members, permissions and settings. This only takes effect after you confirm.</p>
                      </div>
                      {activeConv.type === 'channel' && <label className="mt-4 flex min-h-12 items-start gap-3 rounded-xl border border-theme-accent-classic/30 p-3 text-sm"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-theme-accent-classic" checked={ownershipAcknowledged} onChange={event=>setOwnershipAcknowledged(event.target.checked)}/><span>I understand that I will no longer own this channel and cannot reverse the transfer myself.</span></label>}
                      {activeConv.type === 'channel' ? <form key={ownershipConfirm.userId} className="mt-4 space-y-3" onSubmit={event=>{event.preventDefault();const form=event.currentTarget;const values=new FormData(form);const password=String(values.get('currentPassword')||'');const code=String(values.get('authenticatorCode')||'');form.reset();void confirmOwnershipTransfer(password,code);}}>
                        <h3 className="text-sm font-semibold">Verify your identity</h3><p className="vanta-channel-muted text-xs leading-relaxed">A current VANTA password and enabled two-step verification are required. Enter a fresh authenticator code; reused codes are rejected.</p>
                        <label className="block text-sm">Current password<input name="currentPassword" type="password" autoComplete="current-password" required maxLength={1024} className="vanta-channel-panel mt-1 block min-h-12 w-full rounded-xl border px-3 outline-none" disabled={managementBusy==='ownership'}/></label>
                        <label className="block text-sm">Authenticator code<input name="authenticatorCode" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required className="vanta-channel-panel mt-1 block min-h-12 w-full rounded-xl border px-3 outline-none" disabled={managementBusy==='ownership'}/></label>
                        <div className="flex gap-2"><button type="button" onClick={()=>{setOwnershipConfirm(null);setOwnershipAcknowledged(false);}} disabled={managementBusy==='ownership'} className="vanta-channel-action min-h-12 flex-1 rounded-xl border text-sm">Cancel</button><button type="submit" disabled={!ownershipAcknowledged||managementBusy==='ownership'} className="min-h-12 flex-1 rounded-xl bg-theme-accent-classic px-2 text-sm font-semibold text-black disabled:opacity-50">{managementBusy==='ownership'?'Verifying…':'Verify and transfer'}</button></div>
                      </form> : <div className="mt-3 flex items-center gap-2">
                        <button type="button" onClick={() => setOwnershipConfirm(null)} disabled={managementBusy === 'ownership'} className="btn-ghost h-9 flex-1 text-xs disabled:opacity-50">Cancel</button>
                        <button type="button" onClick={() => void confirmOwnershipTransfer()} disabled={managementBusy === 'ownership'} className="btn-gold h-12 flex-1 text-xs disabled:opacity-60">{managementBusy === 'ownership' ? <Loader2 size={14} className="animate-spin"/> : 'Confirm transfer'}</button>
                      </div>}
                    </div>
                  ) : (
                    <div className="mt-3 space-y-0.5">
                      {(managedEntity?.members || []).filter((member: any) => member.userId !== user?.id).map((member: any) => (
                        <button key={member.userId} type="button" onClick={() => {setOwnershipConfirm(member);setOwnershipAcknowledged(false);}} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition hover:bg-white/[0.05]" aria-label={`Transfer ownership to ${member.user?.fullName || member.user?.username}`}>
                          <Avatar userId={member.user?.id || member.userId} name={member.user?.fullName || member.user?.username} src={member.user?.avatar} alt={member.user?.username || 'Member'} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium text-[#f5f5f5]">{member.user?.fullName || member.user?.username}</p>
                            <p className="truncate text-[10px] text-white/35">@{member.user?.username}</p>
                          </div>
                          <ChevronRight size={14} className="shrink-0 text-white/30" />
                        </button>
                      ))}
                      {(!managedEntity?.members || managedEntity.members.filter((member: any) => member.userId !== user?.id).length === 0) && (
                        <p className="py-4 text-center text-[10px] text-white/30">There are no other members you can transfer ownership to.</p>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}

            </div>
            {entitySettingsTab === 'permissions' && canManageEntityPermissions && <div className="space-y-3 pb-4 pt-3">
              {activeConv.type === 'channel' && <div className="vanta-channel-panel rounded-2xl border p-4"><h3 className="vanta-channel-accent mb-3 text-sm font-semibold">Role summary</h3><div className="space-y-3 text-sm"><p><strong>Owner</strong><span className="vanta-channel-muted block text-xs">Controls ownership and permission settings.</span></p><p><strong>Administrators and moderators</strong><span className="vanta-channel-muted block text-xs">Management access follows the current server-enforced settings.</span></p><p><strong>Subscribers</strong><span className="vanta-channel-muted block text-xs">Read and engage, with publishing only when enabled.</span></p></div></div>}
              <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#18212b]">
                <div className="px-4 pb-2 pt-4 text-xs font-semibold text-theme-accent-light">{activeConv.type === 'group' ? 'What can members of this group do?' : 'Channel publishing and administration'}</div>
                <div className="divide-y divide-white/[0.06]">
                  {managedPermissions.map(([key, label]) => {
                    const enabled = Boolean(permissionDraft[key] ?? defaultPermission(key));
                    return <button key={key} type="button" role="switch" aria-checked={enabled} aria-label={label} disabled={isSavingEntity} onClick={() => toggleManagedPermission(key)} className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2.5 text-left disabled:opacity-50">
                      <div className="min-w-0 flex-1"><p className="text-sm font-medium text-white/90">{label}</p><p className="mt-0.5 text-xs leading-snug text-white/45">{permissionHints[key]}</p></div>
                      <span aria-hidden="true" className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', enabled ? 'bg-theme-accent-classic' : 'bg-white/15')}><span data-vanta-toggle-thumb className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform', enabled ? 'translate-x-[22px]' : 'translate-x-0.5')}/></span>
                    </button>;
                  })}
                </div>
              </div>
              <p className="px-1 text-xs leading-relaxed text-white/45">{activeConv.type === 'group' ? 'These permissions apply to ordinary members. Owners and administrators retain management access.' : 'Only the channel owner can change these permissions.'} Changes are enforced on the server.</p>
              <button type="button" onClick={() => void saveCommunityPermissions()} disabled={isSavingEntity} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-theme-accent-classic text-sm font-semibold text-black disabled:opacity-50">{isSavingEntity && <Loader2 size={16} className="animate-spin"/>}Save permissions</button>
            </div>}
            {entitySettingsTab === 'engagement' && canManageEntityPermissions && <div className="space-y-4 pb-4">
              <div className="rounded-xl border border-white/[0.08] bg-[#151517] p-4">
                <div className="flex items-center justify-between gap-3"><div><h3 className="text-sm font-semibold text-theme-accent-light">Reactions</h3><p className="mt-1 text-xs text-white/50">Choose which reactions members can add.</p>{activeConv.type === 'channel' && <p className="vanta-channel-muted mt-2 text-xs">{COMMUNITY_REACTIONS.filter((_,index)=>reactionEnabled(permissionDraft,index)).length} of {COMMUNITY_REACTIONS.length} selected</p>}</div><button type="button" role="switch" aria-label="Enable reactions" aria-checked={permissionDraft.reactionsEnabled !== false} onClick={() => setPermissionDraft(previous => ({ ...previous, reactionsEnabled: previous.reactionsEnabled === false }))} className={cn('relative h-7 w-12 shrink-0 rounded-full border', permissionDraft.reactionsEnabled !== false ? 'border-theme-accent-classic/60 bg-theme-accent-classic/25' : 'border-white/15 bg-[#202023]')}><span data-vanta-toggle-thumb className={cn('absolute top-1 h-5 w-5 rounded-full transition-all', permissionDraft.reactionsEnabled !== false ? 'left-6 bg-theme-accent-light' : 'left-1 bg-white/50')}/></button></div>
                {permissionDraft.reactionsEnabled !== false && <div className="mt-4 grid grid-cols-5 gap-2"><div className="col-span-5 flex justify-between text-xs text-theme-accent-light"><button type="button" className="min-h-10" onClick={() => setPermissionDraft(previous => withReactionSelection(previous, () => true))}>Select all</button><button type="button" className="min-h-10" onClick={() => setPermissionDraft(previous => withReactionSelection(previous, () => false))}>Deselect all</button></div>{COMMUNITY_REACTIONS.map((reaction, index) => <button key={reaction} type="button" aria-label={`Allow ${reaction} reaction`} aria-pressed={reactionEnabled(permissionDraft, index)} onClick={() => setPermissionDraft(previous => withReactionSelection(previous, i => i === index ? !reactionEnabled(previous, i) : reactionEnabled(previous, i)))} className={cn('min-h-12 rounded-lg border text-xl', reactionEnabled(permissionDraft, index) ? 'border-theme-accent-classic/45 bg-theme-accent-classic/10' : 'border-white/10 opacity-60')}>{reaction}</button>)}</div>}
                {activeConv.type === 'channel' && permissionDraft.reactionsEnabled !== false && <div className="vanta-channel-panel mt-4 rounded-xl border p-3"><p className="vanta-channel-muted mb-2 text-xs">Reaction preview</p><div className="flex flex-wrap gap-2">{COMMUNITY_REACTIONS.filter((_,index)=>reactionEnabled(permissionDraft,index)).map(reaction=><span key={reaction} className="rounded-full border border-theme-accent-classic/25 px-2 py-1 text-sm">{reaction}</span>)}</div></div>}
                {activeConv.type === 'channel' && <label className="mb-2 mt-4 flex min-h-11 items-center justify-between gap-3 text-sm text-white/85"><span>Allow post comments</span><input type="checkbox" checked={permissionDraft.channelCommentsEnabled === true} onChange={event=>setPermissionDraft(previous=>({...previous,channelCommentsEnabled:event.target.checked}))} className="h-5 w-5 accent-theme-accent-classic"/></label>}
                {activeConv.type === 'channel' && <label className="mt-4 block text-sm text-white/85">Maximum different reactions per post <span className="float-right text-theme-accent-light">{typeof permissionDraft.maxReactionsPerPost === 'number' ? permissionDraft.maxReactionsPerPost : COMMUNITY_REACTIONS.length}</span><input type="range" min={1} max={COMMUNITY_REACTIONS.length} value={typeof permissionDraft.maxReactionsPerPost === 'number' ? permissionDraft.maxReactionsPerPost : COMMUNITY_REACTIONS.length} onChange={event => setPermissionDraft(previous => ({...previous,maxReactionsPerPost:Number(event.target.value)}))} className="mt-3 w-full accent-theme-accent-classic" /></label>}
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#151517] p-4">
                <h3 className="text-sm font-semibold text-theme-accent-light">Welcome message</h3><p className="mt-1 text-xs leading-relaxed text-white/50">New members see this personal greeting when they open the chat. Leave it empty to turn it off.</p>
                <textarea aria-label="Welcome message" value={typeof permissionDraft.welcomeMessage === 'string' ? permissionDraft.welcomeMessage : ''} onChange={event => setPermissionDraft(previous => ({ ...previous, welcomeMessage: event.target.value }))} maxLength={500} rows={4} placeholder="Welcome! Please read our community rules." className="mt-3 w-full resize-none rounded-lg border border-white/10 bg-[#101012] px-3 py-2 text-sm text-white outline-none placeholder:text-white/30 focus:border-theme-accent-classic"/>
                <p className="mt-1 text-right text-xs text-white/40">{typeof permissionDraft.welcomeMessage === 'string' ? permissionDraft.welcomeMessage.length : 0}/500</p>
              </div>
              <button type="button" onClick={() => void saveCommunityPermissions()} disabled={isSavingEntity} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-theme-accent-classic text-sm font-semibold text-black disabled:opacity-50">{isSavingEntity && <Loader2 size={16} className="animate-spin"/>}Save reaction and welcome settings</button>
            </div>}
            {entitySettingsTab === 'insights' && canViewEntityInsights && editEntityId && <CommunityInsights key={editEntityId} kind={activeConv.type} entityId={editEntityId}/>}
            {/* Danger zone — irreversible actions kept apart (not shown to the owner: they cannot leave and must delete the group instead) */}
            {!isManagedOwner && entitySettingsTab === 'hub' && <section className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/[0.04]"><div className="flex items-center gap-2 border-b border-red-500/15 px-4 pb-3 pt-3 text-[10px] font-semibold uppercase tracking-[.16em] text-red-400"><Ban size={13}/>Danger zone</div><div className="flex items-start gap-3 px-4 py-3.5"><div className="min-w-0 flex-1"><p className="text-sm text-white/80">Leave this {activeConv.type === 'group' ? 'group' : 'channel'}</p><p className="text-[10px] text-white/40">You will lose access to this conversation and its messages.</p></div><button onClick={() => setLeaveDialog(true)} className="btn-destructive h-9 px-3 text-xs">Leave {activeConv.type === 'group' ? 'Group' : 'Channel'}</button></div></section>}
          </div>
        </motion.div></motion.div>
          </>
        )}
        {createModalOpen && createType && (
          <>
            <motion.section
              initial={false} animate={{ opacity: 1 }} exit={{ opacity: 1 }} transition={{ duration: 0 }}
              role="dialog" aria-modal="true" aria-labelledby="entity-create-title"
              className="vanta-entity-create vanta-chat-create-surface fixed inset-x-0 top-[var(--chat-viewport-offset,0px)] z-[82] flex h-[var(--chat-viewport-height,100dvh)] min-h-0 w-full max-w-none flex-col overflow-hidden bg-[#1F2630] text-white"
            >
              <header className="flex shrink-0 items-center gap-3 border-b border-white/[0.07] bg-[#1F2630] px-4 pb-3 pt-[max(14px,env(safe-area-inset-top))] sm:px-7">
                <button type="button" onClick={previousCreateStep} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/65 transition hover:bg-white/[0.07] hover:text-white" aria-label="Go back"><ArrowLeft size={19} /></button>
                
                <div className="min-w-0 flex-1">
                  
                  <h2 id="entity-create-title" className="truncate text-base font-semibold tracking-tight">{createStep === 'settings' ? 'Channel settings' : createStep === 'people' ? (createType === 'group' ? 'Add members' : 'Add subscribers') : createType === 'group' ? 'New Group' : 'New Channel'}</h2><p className="mt-0.5 text-[11px] text-white/40">{createStep === 'details' ? 'Name and photo' : createStep === 'settings' ? 'Choose channel access' : 'Select people to add'}</p>
                </div>
                <span className="h-9 w-9 shrink-0" aria-hidden="true" />
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-7 sm:py-6 [-webkit-overflow-scrolling:touch]">
                <div className="mx-auto grid w-full max-w-none gap-5 pb-6">
                  <div hidden={createStep !== 'details'} className="space-y-4"><div className="grid grid-cols-1 items-start gap-4 rounded-2xl border border-white/[0.07] bg-[#18212b] p-4"><section className="grid justify-items-center gap-2">
                    <div className="relative">
                      <button type="button" onClick={() => avatarInputRef.current?.click()} disabled={isUploadingAvatar}
                        className="relative grid h-20 w-20 place-items-center overflow-hidden rounded-full border border-theme-accent-classic/25 bg-[#303b49] text-white/80 transition hover:bg-[#394656] disabled:opacity-60"
                        aria-label={createAvatar ? "Change image" : "Choose image"}>
                        {isUploadingAvatar ? <Loader2 size={24} className="animate-spin" /> : createAvatar ? <Avatar src={createAvatar} alt="Image preview" size="xl" className="!h-full !w-full" /> : <Camera size={28} />}
                      </button>
                      <span aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 grid h-8 w-8 place-items-center rounded-full border-2 border-[#1F2630] bg-theme-accent-classic text-[#17130a]">
                        <Pencil size={14} />
                      </span>
                    </div>
                    <p className="text-[10px] text-white/40">{createAvatar ? "Change" : "Add photo"}</p>
                    <input ref={avatarInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" className="hidden" onChange={handleCreateImageUpload} />
                    {createAvatarError && <p className="text-xs text-red-300">{createAvatarError}</p>}
                  </section>
                  <section className="grid min-w-0 gap-3">
                    <div>
                      <label htmlFor="create-entity-name" className="mb-2 block text-xs font-semibold text-white/80">{createType === 'group' ? 'Group name' : 'Channel name'}</label>
                      <input id="create-entity-name" value={createName} onChange={e => { setCreateName(e.target.value); if (createValidationError) setCreateValidationError(null); }} placeholder={createType === 'group' ? 'Give your group a name' : 'Give your channel a name'} maxLength={60} autoComplete="off" className={cn('h-12 w-full rounded-xl border bg-[#202b37] px-4 text-sm text-white outline-none transition placeholder:text-white/30 focus:border-theme-accent-classic/60', createValidationError ? 'border-red-400/60' : 'border-white/[0.07]')} />
                      <div className="mt-2 flex items-center justify-between gap-3">{createValidationError ? <p className="text-xs text-red-300">{createValidationError}</p> : <p className="text-[11px] text-white/35">This is how it appears in Chats.</p>}<span className="shrink-0 text-[10px] tabular-nums text-white/30">{createName.length}/60</span></div>
                    </div>
                    {createType === 'channel' && (
                      <div>
                        <label htmlFor="create-entity-description" className="mb-2 block text-xs font-semibold text-white/80">Description (Optional)</label>
                        <textarea id="create-entity-description" value={createDescription} onChange={e => setCreateDescription(e.target.value)}
                          placeholder="You can provide an optional description for your channel." rows={3} maxLength={500}
                          className="min-h-24 w-full resize-none rounded-xl border border-white/[0.07] bg-[#202b37] px-4 py-3 text-sm leading-6 text-white outline-none transition placeholder:text-white/35 focus:border-theme-accent-classic/60" />
                      </div>
                    )}
                  </section>
                  </div>
                  {createType === 'group' && <section className="rounded-2xl border border-white/[0.07] bg-[#18212b] p-4"><div className="grid gap-3"><div><h3 className="text-sm font-semibold text-white">Auto-Delete Messages</h3><p className="mt-1 text-xs text-white/55">Expired messages are hidden. Eligible server attachments are removed after an additional 7-day safety grace period. Shared or held files are retained.</p></div><div ref={autoDeleteAnchorRef} className="relative" onBlur={event => {
                    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setAutoDeleteMenuOpen(false);
                  }} onKeyDown={event => {
                    if (event.key === 'Escape' && autoDeleteMenuOpen) {
                      event.preventDefault();
                      event.stopPropagation();
                      setAutoDeleteMenuOpen(false);
                      autoDeleteTriggerRef.current?.focus({ preventScroll: true });
                    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && autoDeleteMenuOpen) {
                      event.preventDefault();
                      const items = Array.from(autoDeleteMenuRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
                      const current = items.indexOf(document.activeElement as HTMLButtonElement);
                      const next = current < 0 ? (event.key === 'ArrowDown' ? 0 : items.length - 1) : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                      items[next]?.focus();
                    }
                  }}>
                    <button ref={autoDeleteTriggerRef} type="button" aria-label="Auto delete messages" aria-expanded={autoDeleteMenuOpen} aria-controls={autoDeleteMenuOpen ? 'group-auto-delete-options' : undefined} onClick={() => setAutoDeleteMenuOpen(open => !open)} className="min-h-12 w-full rounded-xl border border-white/[0.08] bg-[#202b37] px-3 py-2.5 text-sm text-theme-accent-light flex items-center justify-between gap-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--vanta-gold)]">
                      <span>{autoDeleteOptions.find(option => option.value === autoDeleteValue)?.label}</span><ChevronDown size={16} aria-hidden="true" className={cn('shrink-0 text-white/60', autoDeleteMenuOpen && 'rotate-180')} />
                    </button>
                    {autoDeleteMenuOpen && <div ref={autoDeleteMenuRef} data-vanta-origin-menu id="group-auto-delete-options" role="group" aria-label="Auto-delete duration" style={{ maxHeight: autoDeleteMenuPosition.maxHeight, boxShadow: 'none' }} className={cn('absolute right-0 z-30 w-56 max-w-full overflow-y-auto overscroll-contain rounded-lg border border-white/[0.12] bg-[#202b37] p-1 shadow-none', autoDeleteMenuPosition.above ? 'bottom-full mb-1' : 'top-full mt-1')}>
                      {autoDeleteOptions.map(option => <button key={option.value} type="button" aria-pressed={autoDeleteValue === option.value} onClick={() => {
                        if (option.value === 'custom') {
                          if (autoDeleteValue !== 'custom') { setCustomDeleteDays('2'); setAutoDeleteSeconds(172800); }
                        } else setAutoDeleteSeconds(Number(option.value));
                        setAutoDeleteMenuOpen(false);
                        autoDeleteTriggerRef.current?.focus({ preventScroll: true });
                      }} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm text-white hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--vanta-gold)]">
                        <span>{option.label}</span><span aria-hidden="true" className={cn('grid h-5 w-5 shrink-0 place-items-center rounded-full border-2', autoDeleteValue === option.value ? 'border-theme-accent-light' : 'border-white/40')}>{autoDeleteValue === option.value && <span className="h-2.5 w-2.5 rounded-full bg-theme-accent-light" />}</span>
                      </button>)}
                    </div>}
                  </div></div>{![0,86400,604800,2592000].includes(autoDeleteSeconds) && <div className="mt-3 flex items-center gap-2"><input aria-label="Custom auto delete days" type="number" min="1" max="365" value={customDeleteDays} onChange={e => {setCustomDeleteDays(e.target.value);setAutoDeleteSeconds(Math.max(1,Math.min(365,Number(e.target.value)||1))*86400);}} className="h-10 w-24 rounded-lg border border-white/[0.08] bg-[#202b37] px-3 text-sm text-white"/><span className="text-xs text-white/45">days</span></div>}</section>}
                  </div>
                  {createStep === 'settings' && createType === 'channel' && (
                    <section className="grid gap-4 rounded-2xl border border-white/[0.07] bg-[#18212b] p-4 sm:grid-cols-2 sm:p-5">
                      <div>
                        <label className="mb-2 block text-xs font-semibold text-white/65">Channel handle</label>
                        <div className="flex h-12 items-center rounded-xl border border-white/[0.07] bg-[#202b37] px-4 focus-within:border-theme-accent-classic/60"><span className="mr-1 text-sm text-white/35">@</span><input value={createHandle} onChange={e => setCreateHandle(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))} placeholder="your-channel" maxLength={30} className="w-full bg-transparent text-sm text-white outline-none placeholder:text-white/30" /></div>
                        <p className="mt-2 text-[10px] text-white/35">A unique identity for your channel.</p>
                      </div>
                      <div>
                        <label className="mb-2 block text-xs font-semibold text-white/65">Who can access it?</label>
                        <div className="grid grid-cols-2 gap-2">{(['PUBLIC', 'PRIVATE'] as const).map(vis => <button key={vis} type="button" onClick={() => setCreateVisibility(vis)} className={cn('min-h-12 rounded-xl px-3 text-left transition', createVisibility === vis ? 'bg-theme-accent-classic/15 text-theme-accent-light ring-1 ring-theme-accent-classic/45' : 'bg-[#202b37] text-white/60 hover:bg-[#293746]')}><span className="block text-xs font-semibold">{vis === 'PUBLIC' ? 'Public' : 'Private'}</span><span className="mt-0.5 block text-[10px] opacity-65">{vis === 'PUBLIC' ? 'Discoverable' : 'Added members only'}</span></button>)}</div>
                      </div>
                    </section>
                  )}
                  {createStep === 'people' && (<section className="grid gap-3 rounded-2xl border border-white/[0.07] bg-[#18212b] p-4">
                    <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold text-white">{createType === 'group' ? 'Members' : 'Subscribers'}</h3><span className="text-xs tabular-nums text-theme-accent-light">{selectedMembers.filter((member) => member.id !== user?.id).length} selected</span></div>
                    {selectedMembers.length > 0 && <div className="flex flex-wrap gap-2">{selectedMembers.map(member => <button key={member.id} type="button" onClick={() => toggleMemberSelection(member)} className="flex items-center gap-2 rounded-full bg-[#26313e] py-1.5 pl-1.5 pr-3 text-xs text-white/80 transition hover:bg-[#303d4b]"><Avatar userId={member.id} name={member.fullName || member.username} src={member.avatar} alt={member.username || member.fullName} size="xs" /><span>{member.id === user?.id ? 'You' : member.username || member.fullName}</span>{member.id !== user?.id && <X size={12} className="text-white/40" />}</button>)}</div>}
                    <div className="relative"><Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-white/35" /><input value={memberSearch} onChange={e => handleSearchMembers(e.target.value)} placeholder={createType === 'group' ? "Search followers" : "Search subscribers"} className="h-11 w-full rounded-xl border border-white/[0.07] bg-[#202b37] pl-10 pr-4 text-sm text-white outline-none placeholder:text-white/30 focus:border-theme-accent-classic/60" /></div>
                    {<div className="max-h-[55dvh] space-y-1 overflow-y-auto overscroll-contain">{followersLoading ? <p className="px-3 py-5 text-center text-xs text-white/40">Loading your followers…</p> : memberSearchResults.map((item: any) => <button key={item.id} type="button" onClick={() => toggleMemberSelection(item)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/[0.05]"><Avatar userId={item.id} name={item.fullName || item.username} src={item.avatar} alt={item.username || item.fullName} size="sm" /><span className="min-w-0 flex-1"><span className="block truncate text-sm text-white">{item.fullName || item.username}</span><span className="mt-0.5 block truncate text-[10px] text-white/40">@{item.username}</span></span><UserPlus size={15} className="text-theme-accent-classic" /></button>)}{!followersLoading && memberSearchResults.length === 0 && <p className="px-3 py-5 text-center text-xs text-white/40">{memberSearch ? 'No matching followers found.' : 'No followers available to add.'}</p>}</div>}
                  </section>)}
                </div>
              </div>
              <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[0.07] bg-[#1F2630] px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-7">
                <p className="hidden text-[11px] text-white/35 sm:block">You can edit these details later.</p>
                <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
                  <button type="button" disabled={isCreatingEntity || isUploadingAvatar} onClick={() => resetCreateModal()} className="h-11 flex-1 rounded-xl border border-white/15 px-4 text-sm font-medium text-white/80 transition hover:bg-white/[0.06] disabled:opacity-50">Cancel</button>
                  <button type="button" onClick={advanceCreateStep} disabled={isCreatingEntity || isUploadingAvatar || !createName.trim()} className="inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-theme-accent-classic px-5 text-sm font-semibold text-[#17130a] transition hover:bg-theme-accent-soft disabled:cursor-not-allowed disabled:bg-theme-accent-tint-strong disabled:text-white/75 sm:min-w-36">
                    {isCreatingEntity ? <><Loader2 size={15} className="animate-spin" /> Creating…</> : <>{createStep === 'people' ? <>{createType === 'group' ? <Users size={15} /> : <Megaphone size={15} />} Create {createType}</> : <>Next <ChevronRight size={15}/></>}</>}
                  </button>
                </div>
              </footer>
            </motion.section>
          </>
        )}
      </AnimatePresence>

      {memberAction && editEntityOpen && entitySettingsTab === 'people' && activeConv?.id === memberAction.conversationId && <VantaPopup title={memberAction.role === 'REMOVE' ? 'Remove member?' : memberAction.role === 'MEMBER' ? 'Remove administrator rights?' : 'Promote to administrator?'} onClose={() => setMemberAction(null)}>
        <p className="text-sm leading-6 text-[var(--text-secondary)]">{memberAction.role === 'REMOVE' ? `Remove @${memberAction.username} from this ${activeConv.type}?` : memberAction.role === 'MEMBER' ? `@${memberAction.username} will lose administrator permissions but remain a member.` : `@${memberAction.username} will receive administrator permissions for this ${activeConv.type}.`}</p>
        <div className="mt-5 flex gap-3"><button type="button" onClick={() => setMemberAction(null)} className="min-h-11 flex-1 rounded-xl border border-[var(--border-strong)] text-sm font-semibold">Cancel</button><button type="button" disabled={Boolean(managementBusy)} onClick={() => void confirmMemberAction()} className={`min-h-11 flex-1 rounded-xl px-3 text-sm font-semibold disabled:opacity-50 ${memberAction.role === 'REMOVE' ? 'bg-red-600 text-white' : 'bg-[var(--active)] text-[var(--active-foreground)]'}`}>{memberAction.role === 'REMOVE' ? 'Remove' : memberAction.role === 'MEMBER' ? 'Remove rights' : 'Promote'}</button></div>
      </VantaPopup>}

      {photoCrop && <ImageCropEditor file={photoCrop.file} circular onCancel={() => setPhotoCrop(null)} onApply={file => { const target = photoCrop; setPhotoCrop(null); if (target.kind === 'create') void uploadCroppedCreateAvatar(file); else void uploadCroppedEntityAvatar(file, target); }}/>}

      {/* Shared VANTA video trimmer — same UI everywhere (Reel, Post, Story, Chat) */}
      <VideoTrimModal
        open={Boolean(trimVideoFile)}
        file={trimVideoFile}
        onClose={() => setTrimVideoFile(null)}
        onConfirm={handleTrimVideoConfirm}
        title="Trim Video"
        subtitle="Preview and trim the timeline before sending"
        confirmLabel="Send with this clip"
        trimActionLabel="Trim & Preview"
      />

      {/* Floating create button — only on the Chats index/list page. Never
          rendered inside an open private/group/channel conversation. `showMobileList`
          flips to false the moment a conversation is selected on every breakpoint. */}
      {showMobileList && !createModalOpen && !photoCrop && (
        <MessageFab
          open={newMessageOpen}
          onOpenChange={setNewMessageOpen}
          searching={newChatSearching}
          search={newChatSearch}
          results={newChatResults}
          onSearch={handleNewChatSearch}
          onSelectUser={handleNewChat}
          onNewGroup={handleNewGroup}
          onNewChannel={handleNewChannel}
        />
      )}

      {sharePanelIds.length > 0 && token && activeConv && <ChannelSharingPanel key={token + ':' + sharePanelIds.join(',')} token={token} ids={sharePanelIds} initialMode={sharePanelMode} onCopyLink={activeConv.type === 'channel' && activeConv.visibility === 'PUBLIC' && sharePanelIds.length === 1 && activeConversation ? () => { const url = new URL('/chat', window.location.origin); url.searchParams.set('conversation', activeConversation); url.searchParams.set('post', sharePanelIds[0]); void navigator.clipboard.writeText(url.toString()).then(() => showToast?.({ type: 'success', title: 'Link copied' })).catch(() => showToast?.({ type: 'error', title: 'Could not copy link' })); } : undefined} publicChannel={activeConv.type === 'channel' && activeConv.visibility === 'PUBLIC'} textAvailable={messages.some(message => sharePanelIds.includes(message.id) && Boolean(message.text?.trim()))} onBusyChange={setSharePanelBusy} onClose={() => setSharePanelIds([])} onShareText={() => { const text = messages.filter(message => sharePanelIds.includes(message.id) && !message.deletedAt && !message.pending).map(message => message.text).filter(Boolean).join('\n\n'); if (!text || blockSuspendedAction()) return; void (async () => { try { if (navigator.share) await navigator.share({ title: 'VANTA post text', text }); else { await navigator.clipboard.writeText(text); showToast?.({ type: 'success', title: 'Text copied' }); } } catch (error) { if (!(error instanceof Error && error.name === 'AbortError')) showToast?.({ type: 'error', title: 'Share failed' }); } })(); }} onComplete={message => { showToast?.({ type: 'success', title: message }); closeMessageSelection(); void fetchConversations(); }}/>}
      {savedChatOpen && token && <SavedChatLibrary key={token} token={token} onClose={() => setSavedChatOpen(false)} onOpenChat={id => { setSavedChatOpen(false); router.push('/chat?conversation=' + encodeURIComponent(id), { scroll: false }); }}/>}

      {blockConfirmOpen && activeConv && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 px-5 py-8 backdrop-blur-sm" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setBlockConfirmOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="block-account-title" className="w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#1F2630] p-5 shadow-2xl">
            <div className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-red-500/10 text-red-300"><Ban size={20} /></div>
            <h2 id="block-account-title" className="text-base font-semibold text-white">Block @{activeConv.username || activeConv.name}?</h2>
            <p className="mt-2 text-sm leading-6 text-white/55">They won’t be able to message you, and VANTA will prevent direct messaging between both accounts. You can unblock them later in Privacy settings.</p>
            <div className="mt-6 flex gap-2">
              <button type="button" onClick={() => setBlockConfirmOpen(false)} className="min-h-11 flex-1 rounded-xl border border-white/[0.1] px-4 text-sm font-medium text-white/75 transition hover:bg-white/[0.05]">Cancel</button>
              <button type="button" onClick={() => void confirmBlockActiveUser()} className="min-h-11 flex-1 rounded-xl bg-red-500 px-4 text-sm font-semibold text-white transition hover:bg-red-400">Block account</button>
            </div>
          </section>
        </div>
      )}

    </motion.div>
  );
}