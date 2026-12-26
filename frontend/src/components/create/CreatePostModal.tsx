'use client';

import React, { useState, useCallback, useEffect, useId, useLayoutEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Globe2, ChevronDown, Camera, Image as ImageIcon, Video, Smile, AlertCircle, Loader2, Type, Paperclip } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { useContentCreation } from './ContentCreationContext';
import EmojiPicker from './EmojiPicker';
import PostGallery from './PostGallery';
import PostAttachmentDetails from './PostAttachmentDetails';
import type { MentionUser } from '@/components/social/MentionSuggestions';
import { addChristmasFrame, supportsChristmasFrame } from '@/lib/christmasFrame';
import MediaUploader, { MediaFile, MediaUploaderHandle } from './MediaUploader';
import CharacterCounter from './CharacterCounter';
import DraftManager, { savePostDraft } from './DraftManager';
import VantaPopup from '@/components/ui/VantaPopup';
import { apiPost, invalidateCache } from '@/lib/apiClient';
import { useRouter } from 'next/navigation';
import { enqueuePost } from '@/lib/uploads/postStore';
import { canStagePostFile, PostDraftStage, PRIVATE_POST_STAGING } from '@/lib/uploads/postDraftStage';
import Avatar from '@/components/ui/Avatar';
import QuoteEmbed from '@/components/social/QuoteEmbed';
import ReplyAudienceSheet from './ReplyAudienceSheet';
import { REPLY_AUDIENCE_LABELS, isReplyAudience, type ReplyAudience } from '@/lib/replyAudience';
import ComposerSuggestions, { useComposerSuggestions } from './ComposerSuggestions';
import { MentionTextarea } from '@/components/social/MentionTextarea';
import { replaceTextSelection } from '@/lib/composerTextEditing';
import { dismissComposerKeyboard, preserveComposerFocus, useInitialComposerFocus } from '@/lib/composerFocus';

const MAX_CHARS = 5000;
/** VANTA posts accept up to 10 attachments (matches MediaUploader's default). */
const MAX_POST_MEDIA = 10;

interface CreatePostModalProps {
  open: boolean;
  initialIntent?: 'post' | 'photo' | 'video' | 'story' | 'poll' | 'event';
  onClose: () => void;
}

export default function CreatePostModal({ open, initialIntent = 'post', onClose }: CreatePostModalProps) {
  const { user, token, getAccessToken } = useAuth();
  const router = useRouter();
  const submitting = useRef(false);
  const { closeAll, postPrefill, quoteTarget, christmasOwner } = useContentCreation();
  const christmas = !!user?.id && christmasOwner === user.id;
  const [frame, setFrame] = useState(true);
  const [content, setContent] = useState('');
  const [intent, setIntent] = useState(initialIntent);
  const quoteUrl = quoteTarget && intent !== 'story' ? quoteTarget.url : '';
  const [media, setMedia] = useState<MediaFile[]>([]);
  const draftStages = useRef(new Map<File, PostDraftStage>());
  const [, updateStagingStatus] = useState(0);
  const [visibility, setVisibility] = useState<'public' | 'followers'>('public');
  const [replyAudience, setReplyAudience] = useState<ReplyAudience>('EVERYONE');
  const [showReplyAudience, setShowReplyAudience] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showGallery, setShowGallery] = useState(false);
  const [taggedPeople, setTaggedPeople] = useState<MentionUser[]>([]);
  const [location, setLocation] = useState('');
  const [editingMedia, setEditingMedia] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);
  const [closeDraftOpen, setCloseDraftOpen] = useState(false);
  const [closeDraftError, setCloseDraftError] = useState('');
  const [draftNotice, setDraftNotice] = useState('');
  const [uploadSession, setUploadSession] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isStory = intent === 'story';
  const [storyKind, setStoryKind] = useState<'media' | 'text'>('media');
  useEffect(() => {
    if (!PRIVATE_POST_STAGING) return;
    const selected = open && !isStory && token && user?.status === 'ACTIVE' && user.ageEligibility === 'adult'
      ? media.filter(item => !item.error && !item.uploading && !(christmas && frame && item.type === 'image') && canStagePostFile(item.file, item.type)).slice(0, 2)
      : [];
    const files = new Set(selected.map(item => item.file));
    for (const [file, stage] of draftStages.current) if (!files.has(file)) { draftStages.current.delete(file); void stage.discard(); }
    if (!token) return;
    for (const item of selected) if (!draftStages.current.has(item.file)) {
      const stage = new PostDraftStage(item.file, item.type, token, getAccessToken);
      draftStages.current.set(item.file, stage);
      void stage.prepare().catch(() => {}).finally(() => { if (draftStages.current.get(item.file) === stage) updateStagingStatus(n => n + 1); });
    }
  }, [open, isStory, token, user?.status, user?.ageEligibility, media, christmas, frame, getAccessToken]);
  useEffect(() => () => {
    for (const stage of draftStages.current.values()) void stage.discard();
    draftStages.current.clear();
  }, []);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const counterId = useId();
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const emojiToggleRef = useRef<HTMLButtonElement>(null);
  const uploaderRef = useRef<MediaUploaderHandle>(null);
  const suggestions = useComposerSuggestions({ value: content, onChange: setContent, token, inputRef: textareaRef, enabled: open && !isStory && !showGallery && !editingMedia && !isSubmitting, maxLength: MAX_CHARS });

  const isTextStory = isStory && storyKind === 'text';
  const fillWritingArea = !isStory && !media.length && !quoteTarget && !suggestions.open && !draftNotice && !error;
  const hasContent = content.trim().length > 0 || media.length > 0 || Boolean(quoteUrl);
  const isOverLimit = content.length > MAX_CHARS;
  const isUploadingMedia = media.some((item) => item.uploading || (isStory && !item.uploadedUrl && item.progress < 100 && !item.error));
  const hasFramePhoto = media.some(item => item.type === 'image' && supportsChristmasFrame(item.file));
  const hasPhotos = media.some(item => item.type === 'image');
  const hasFailedMedia = media.some((item) => item.error || (isStory && (!item.uploadedUrl || !item.uploadedId)));
  useEffect(() => { if (!hasPhotos) { setTaggedPeople([]); setLocation(''); } }, [hasPhotos]);
  const canSubmit = isTextStory
    ? content.trim().length > 0 && !isOverLimit
    : hasContent && !isOverLimit && !isUploadingMedia && !hasFailedMedia && (!isStory || Boolean(media[0]?.uploadedId));
  const uploadSummary = !isStory || media.length === 0
    ? null
    : media.every((item) => item.progress === 100 && !item.error)
      ? { label: 'Ready to publish', tone: 'text-emerald-400' }
      : isUploadingMedia
        ? { label: 'Uploading media...', tone: 'text-amber-400' }
        : { label: 'Upload needs attention', tone: 'text-red-400' };
  const intentMeta = {
    post: { title: 'Create Post', placeholder: "What's happening?", submitLabel: 'Post' },
    photo: { title: 'Share a Photo', placeholder: 'What is this photo about?', submitLabel: 'Share Photo' },
    video: { title: 'Share a Video', placeholder: 'Describe your video...', submitLabel: 'Share Video' },
    story: { title: 'Create a Story', placeholder: 'Add a caption...', submitLabel: 'Publish Story' },
    poll: { title: 'Create a Poll', placeholder: 'What question do you want to ask?', submitLabel: 'Publish Poll' },
    event: { title: 'Create an Event', placeholder: 'Describe the event...', submitLabel: 'Publish Event' },
  }[intent];

  // Lock background scroll while the sheet is open
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  // Initialize once on open; prefill changes must not restart keyboard focus.
  useEffect(() => {
    if (!open) { setFrame(true); setShowGallery(false); setEditingMedia(false); setCloseDraftOpen(false); return; }
    setIntent(initialIntent);
    if (initialIntent === 'photo' || initialIntent === 'video') setShowGallery(true);
  }, [open, initialIntent]);
  useEffect(() => {
    if (open && postPrefill) setContent(current => current || postPrefill);
  }, [open, postPrefill]);
  useInitialComposerFocus(textareaRef, open, initialIntent !== 'photo' && initialIntent !== 'video' && initialIntent !== 'story');

  // Click outside emoji picker to close
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target as Node) && !emojiToggleRef.current?.contains(e.target as Node)) {
        setShowEmojiPicker(false);
      }
    };
    if (showEmojiPicker) {
      document.addEventListener('mousedown', handleClick);
      return () => document.removeEventListener('mousedown', handleClick);
    }
  }, [showEmojiPicker]);

  const finishClose = useCallback(() => {
    setCloseDraftOpen(false);
    setCloseDraftError('');
    setContent('');
    setMedia([]);
    setTaggedPeople([]);
    setLocation('');
    setVisibility('public');
    setReplyAudience('EVERYONE');
    setShowReplyAudience(false);
    setShowEmojiPicker(false);
    setShowGallery(false);
    setShowDrafts(false);
    setDraftNotice('');
    setError(null);
    onClose();
    closeAll();
  }, [onClose, closeAll]);

  const handleClose = useCallback(() => {
    if (isSubmitting || editingMedia || closeDraftOpen) return;
    if (hasContent) {
      textareaRef.current?.blur();
      setCloseDraftError('');
      setCloseDraftOpen(true);
    } else finishClose();
  }, [hasContent, isSubmitting, editingMedia, closeDraftOpen, finishClose]);

  const saveAndClose = () => {
    if (!user?.id) { setCloseDraftError('Sign in to save this draft.'); return; }
    const draft = savePostDraft(user.id, [content, quoteUrl].filter(Boolean).join('\n\n'), media.map(m => ({ type: m.type, url: m.url, name: m.name })), visibility, replyAudience);
    if (!draft) { setCloseDraftError('Could not save the draft. Your post is still open.'); return; }
    finishClose();
  };

  // Handle Escape with the latest draft and modal state. While a keyboard
  // still overlaps the viewport, dismiss it before dismissing the editor.
  useEffect(() => {
    if (!open || editingMedia) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('[data-vanta-popup]') || event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (showReplyAudience) setShowReplyAudience(false);
      else if (showGallery) setShowGallery(false);
      else if (showEmojiPicker) setShowEmojiPicker(false);
      else if (showDrafts) setShowDrafts(false);
      else if (!dismissComposerKeyboard()) handleClose();
      event.preventDefault();
    };
    const handleNativeBack = (event: Event) => {
      if (!document.querySelector('[data-vanta-popup]') && !event.defaultPrevented && !showReplyAudience && !showGallery && !showEmojiPicker && !showDrafts && dismissComposerKeyboard()) event.preventDefault();
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('vanta-native-back', handleNativeBack, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('vanta-native-back', handleNativeBack, true);
    };
  }, [open, editingMedia, showReplyAudience, showGallery, showEmojiPicker, showDrafts, handleClose]);

  const restoreDraft = useCallback((draft: { content: string; media: { type: 'image' | 'video'; url: string; name: string }[]; replyAudience?: string }) => {
    if (hasContent && !window.confirm('Replace the current post with this saved draft?')) return;
    setFrame(false);
    setContent(draft.content);
    setMedia([]);
    setTaggedPeople([]);
    setLocation('');
    setUploadSession((session) => session + 1);
    // Drafts do not contain original File bytes: attachments must be reselected.
    setVisibility('public');
    setReplyAudience(isReplyAudience(draft.replyAudience) ? draft.replyAudience : 'EVERYONE');
    setDraftNotice(draft.media.length ? 'Draft text loaded. This post is public; reattach photos or videos before posting.' : 'Draft loaded. This post will be public.');
    setShowDrafts(false);
    // Draft selection is explicit; never queue a focus that can outlive it.
    textareaRef.current?.focus({ preventScroll: true });
  }, [hasContent]);

  const handleEmojiSelect = useCallback((emoji: string) => {
    const field = textareaRef.current;
    if (field) {
      const next = replaceTextSelection(field.value, field.selectionStart, field.selectionEnd, emoji, MAX_CHARS + 100);
      field.value = next.value;
      field.setSelectionRange(next.caret, next.caret);
      setContent(next.value);
    } else {
      setContent(prev => replaceTextSelection(prev, prev.length, prev.length, emoji, MAX_CHARS + 100).value);
    }
    setShowEmojiPicker(false);
    // Leave a deliberately dismissed keyboard closed.
  }, []);

  const handleSubmit = useCallback(async () => {
    if (submitting.current || isSubmitting || !canSubmit || showGallery || editingMedia) return;
    submitting.current = true;
    setIsSubmitting(true);
    setError(null);

    try {
      if (intent === 'story') {
        if (isTextStory) {
          // Text-only Story — no media/background required.
          const text = content.trim();
          if (!text) {
            setError('Type something to share as a text story.');
            setIsSubmitting(false);
            return;
          }
          await apiPost('/api/stories/text', { text }, token ?? undefined);
        } else {
          const resolvedMedia = media[0];
          if (!resolvedMedia?.file) {
            setError('Stories need at least one photo or video — or choose the Text option.');
            setIsSubmitting(false);
            return;
          }

          await apiPost('/api/stories', {
            mediaFileId: resolvedMedia.uploadedId,
            caption: content.trim() || undefined,
          }, token ?? undefined);
        }
      } else {
        if (!user?.id || !token) throw new Error('Sign in before posting.');
        const attachments = [];
        for (const item of media) {
          const file = christmas && frame && item.type === 'image' ? await addChristmasFrame(item.file) : item.file;
          attachments.push({ file, type: item.type, altText: item.altText, stage: file === item.file ? draftStages.current.get(file) : undefined });
        }
        enqueuePost({
          ownerId: user.id,
          content: [content.trim(), quoteUrl].filter(Boolean).join('\n\n'),
          replyAudience,
          media: attachments,
          taggedUserIds: taggedPeople.map(person => person.id),
          location: location.trim(),
        }, token);
        // Ownership transfers only after enqueue succeeds; modal cleanup must
        // not cancel a stage now owned by the background publish job.
        for (const attachment of attachments) if (attachment.stage) draftStages.current.delete(attachment.file);
        router.push('/home');
      }

      if (isStory) invalidateCache();
      setUploadSession(session => session + 1);
      setContent('');
      setMedia([]);
      setTaggedPeople([]);
      setLocation('');
      setVisibility('public');
      setReplyAudience('EVERYONE');
      setShowReplyAudience(false);
      setShowEmojiPicker(false);
      setShowGallery(false);
      setShowDrafts(false);
      setDraftNotice('');
      onClose();
      closeAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't publish your post. Check your connection and try again.");
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }, [content, media, canSubmit, isSubmitting, onClose, closeAll, token, intent, isTextStory, quoteUrl, replyAudience, showGallery, editingMedia, taggedPeople, location, user?.id, router, isStory, christmas, frame]);

  // Plain posts use the remaining height as a real editable surface.
  // With attachments or suggestions, grow only to the content height and
  // allow long text to scroll inside the native field. No focus changes.
  useLayoutEffect(() => {
    const input = textareaRef.current;
    if (!open || isStory || !input) return;
    if (fillWritingArea) { input.style.removeProperty('height'); return; }
    const resize = () => {
      const scrollTop = input.scrollTop;
      input.style.height = 'auto';
      input.style.height = `${input.scrollHeight}px`;
      input.scrollTop = scrollTop;
    };
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [content, open, isStory, fillWritingArea]);

  const handleTextareaInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setContent(e.target.value);
    suggestions.sync(e.target);
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Restrained backdrop - Home stays visible behind the sheet */}
          <motion.div
            className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => { if (!showEmojiPicker) handleClose(); }}
          />

          {/* Immersive full-screen editor — no bottom-sheet frame or grab handle. */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.18 } }}
            exit={{ opacity: 0, y: 12, transition: { duration: 0.15 } }}
            className="vanta-creation-viewport fixed inset-x-0 z-[101] vanta-post-polish flex min-h-0 w-full flex-col overflow-hidden bg-[var(--background)] text-[var(--text-primary)]"
            role="dialog"
            aria-modal="true"
            aria-label={isStory ? 'Create a story' : 'Create a post'}
          >
            <header className="relative flex min-h-[calc(52px+var(--vanta-creation-safe-top))] shrink-0 items-center justify-between px-3 pt-[var(--vanta-creation-safe-top)]">
              <button type="button" onClick={handleClose} disabled={isSubmitting}
                className="grid h-12 w-12 place-items-center rounded-full text-[var(--text-primary)] transition hover:bg-[var(--surface)] disabled:opacity-40"
                aria-label="Close composer">
                <X size={28} />
              </button>
              {isStory && (
                <h2 className="pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-base font-semibold text-white">{intentMeta.title}</h2>
              )}
              <div className="ml-auto flex items-center gap-3">
                {!isStory && (
                  <button type="button" onClick={() => setShowDrafts((visible) => !visible)} disabled={isSubmitting}
                    className="min-h-11 px-2 text-sm font-semibold text-[var(--vanta-composer-accent-ink)] transition hover:underline"
                    aria-expanded={showDrafts} aria-label="Open saved post drafts">Drafts</button>
                )}
                <motion.button type="button" onClick={handleSubmit} disabled={!canSubmit || isSubmitting || showGallery || editingMedia}
                  whileTap={{ scale: 0.96 }}
                  className={cn('flex min-h-[42px] items-center justify-center gap-1.5 rounded-full px-5 text-sm font-bold transition-colors',
                    canSubmit && !isSubmitting ? 'bg-theme-accent-base text-[#090b0e] hover:bg-theme-accent-bright' : 'cursor-not-allowed bg-[var(--surface)] text-[var(--text-primary)] opacity-40')}
                  aria-label={intentMeta.submitLabel}>
                  {isSubmitting ? <><Loader2 size={15} className="animate-spin" />Posting…</> : intentMeta.submitLabel}
                </motion.button>
              </div>
            </header>
            {!isStory && showDrafts && (
              <div className="absolute right-4 top-[calc(var(--vanta-creation-safe-top)+52px)] z-30 max-h-[calc(100%-var(--vanta-creation-safe-top)-52px-var(--vanta-creation-safe-bottom))] w-[min(92vw,400px)] overflow-y-auto overscroll-contain">
                <DraftManager key={user?.id ?? 'anonymous'} ownerId={user?.id ?? ''} onClose={() => setShowDrafts(false)} onSelectDraft={restoreDraft} />
              </div>
            )}

            {/* Body */}
            <div data-vanta-post-body className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-hide">
              <div className={cn('mx-auto w-full px-4 pb-3 pt-2', isStory ? 'space-y-4' : 'flex min-h-full max-w-[720px] flex-col gap-2')}>
                {/* Authenticated identity - shared Avatar + verification badge */}
                {!isStory && (
                  <div className="flex shrink-0 items-center gap-3">
                    <Avatar
                      userId={user?.id}
                      name={user?.fullName || user?.username}
                      src={(user?.avatar ?? user?.avatarUrl) || undefined}
                      alt={user?.username || 'Your avatar'}
                      size="lg"
                    />
                    <span className="sr-only">{user?.fullName || user?.username || 'VANTA creator'}</span>
                    <button type="button"
                      onClick={() => { textareaRef.current?.blur(); setShowEmojiPicker(false); setShowReplyAudience(true); }}
                      disabled={isSubmitting}
                      aria-label="Who can reply to this post"
                      aria-haspopup="dialog"
                      aria-expanded={showReplyAudience}
                      className="flex shrink-0 items-center gap-1.5 rounded-full border border-theme-accent-base/45 px-3 py-1.5 text-[13px] font-semibold text-[var(--vanta-composer-accent-ink)] transition hover:bg-[var(--surface)] disabled:opacity-40"
                    >
                      <Globe2 size={13} /> {({ EVERYONE: 'Everyone', VERIFIED: 'Verified', FOLLOWING: 'Following', MENTIONED: 'Mentioned', EXTENDED: 'Follow network' } as const)[replyAudience]} <ChevronDown size={12} />
                    </button>
                  </div>
                )}

                {/* Post text - borderless, auto-growing, keyboard friendly */}
                {!isStory && (
                  <MentionTextarea
                    nativeText
                    autoCapitalize="sentences"
                    autoCorrect="on"
                    spellCheck
                    ref={textareaRef}
                    value={content}
                    onChange={handleTextareaInput}
                    onClick={e => suggestions.sync(e.currentTarget)}
                    onSelect={e => suggestions.sync(e.currentTarget)}
                    onFocus={e => suggestions.sync(e.currentTarget)}
                    onBlur={e => { if (!e.relatedTarget || !document.getElementById(suggestions.id)?.contains(e.relatedTarget)) suggestions.reset(); }}
                    onCompositionStart={() => suggestions.setComposing(true)}
                    onCompositionEnd={e => { suggestions.setComposing(false); suggestions.sync(e.currentTarget); }}
                    onKeyDown={e => { suggestions.onKeyDown(e); }}
                    aria-autocomplete="list"
                    aria-expanded={suggestions.open}
                    aria-controls={suggestions.open ? suggestions.id : undefined}
                    aria-activedescendant={suggestions.open && suggestions.matches.length ? suggestions.id + '-option-' + suggestions.activeIndex : undefined}
                    placeholder={intentMeta.placeholder}
                    rows={3}
                    maxLength={MAX_CHARS + 100}
                    surfaceClassName={cn('flex w-full flex-col', fillWritingArea ? 'min-h-[88px] flex-1' : 'shrink-0 flex-none')}
                    className={cn('block w-full resize-none overflow-y-auto overscroll-contain border-0 bg-transparent px-0 py-1 text-xl leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] placeholder:opacity-100 outline-none focus:outline-none focus:ring-0 focus:shadow-none', fillWritingArea ? 'min-h-0 flex-1' : 'min-h-[88px] max-h-[max(88px,min(240px,45dvh))]')}
                    aria-label="Post content"
                    aria-describedby={counterId}
                  />
                )}

                {!isStory && <ComposerSuggestions suggestions={suggestions} />}
                {quoteTarget && !isStory && <QuoteEmbed quote={quoteTarget} />}
                {!isStory && draftNotice && <p role="status" className="text-sm leading-5 text-[var(--vanta-composer-accent-ink)]">{draftNotice}</p>}

                {/* Clean VANTA error state */}
                <AnimatePresence>
                  {error && (
                    <motion.div
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3"
                    >
                      <p className="flex items-center gap-2 text-sm font-semibold text-[var(--vanta-composer-danger-ink)]">
                        <AlertCircle size={15} className="shrink-0" />
                        Couldn&apos;t publish your post.
                      </p>
                      <p className="mt-1 pl-[26px] text-[13px] leading-relaxed text-[var(--vanta-composer-danger-ink)]">{error}</p>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Story media OR text — real image/video previews from the shared uploader */}
                {isStory && (
                  <div
                    role="tablist"
                    aria-label="Story type"
                    className="flex items-center gap-2 overflow-x-auto rounded-xl border border-white/[0.07] bg-white/[0.025] p-1 scrollbar-hide"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={storyKind === 'media'}
                      onClick={() => { setStoryKind('media'); uploaderRef.current?.openPicker('image'); }}
                      className={cn(
                        'flex min-w-0 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition',
                        storyKind === 'media' ? 'bg-theme-accent-classic/20 text-theme-accent-light' : 'text-white/50 hover:text-white'
                      )}
                    >
                      <ImageIcon size={14} />
                      Photo
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={storyKind === 'media'}
                      onClick={() => { setStoryKind('media'); uploaderRef.current?.openPicker('video'); }}
                      className={cn(
                        'flex min-w-0 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition',
                        storyKind === 'media' && media[0]?.type === 'video' ? 'bg-theme-accent-classic/20 text-theme-accent-light' : 'text-white/50 hover:text-white'
                      )}
                    >
                      <Video size={14} />
                      Video
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={storyKind === 'text'}
                      onClick={() => { setStoryKind('text'); setMedia([]); }}
                      className={cn(
                        'flex min-w-0 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition',
                        storyKind === 'text' ? 'bg-theme-accent-classic/20 text-theme-accent-light' : 'text-white/50 hover:text-white'
                      )}
                    >
                      <Type size={14} />
                      Text
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={storyKind === 'media'}
                      onClick={() => { setStoryKind('media'); uploaderRef.current?.openPicker('image'); }}
                      className={cn(
                        'flex min-w-0 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition',
                        storyKind === 'media' ? 'text-white/50 hover:text-white' : 'hidden'
                      )}
                      title="Attach a file"
                    >
                      <Paperclip size={14} />
                    </button>
                  </div>
                )}

                {isStory && storyKind === 'text' ? (
                  <div className="mx-auto flex min-h-[360px] w-full max-w-[520px] flex-col justify-center rounded-2xl border border-white/[0.06] bg-gradient-to-br from-[#1a1a1c] to-[#0e0e10] px-5">
                    <textarea
                      ref={textareaRef}
                      value={content}
                      onChange={handleTextareaInput}
                      autoFocus
                      placeholder="Type your story…"
                      maxLength={MAX_CHARS}
                      className="min-h-[280px] w-full resize-none border-0 bg-transparent text-center text-2xl font-semibold leading-relaxed text-[#f5f5f5] outline-none placeholder:font-normal placeholder:text-white/75 focus:outline-none"
                      aria-label="Text story content"
                    />
                    <div className="mx-auto mt-2 flex items-center gap-3">
                      {uploadSummary && <p className={cn('text-xs font-medium', uploadSummary.tone)}>{uploadSummary.label}</p>}
                      <CharacterCounter current={content.length} max={MAX_CHARS} />
                    </div>

                  </div>
                ) : (
                  <>
                    <MediaUploader
                      key={uploadSession}
                      ref={uploaderRef}
                      onMediaChange={setMedia}
                      maxFiles={isStory ? 1 : MAX_POST_MEDIA}
                      storyMode={isStory}
                      openPickerOnMount={isStory && storyKind === 'media'}
                      hideDropZone
                      composerPreview={!isStory}
                      christmasFrame={!isStory && christmas && frame}
                      disabled={isSubmitting || showGallery}
                      onEditingChange={setEditingMedia}
                      className={isStory ? undefined : media.length ? 'w-full shrink-0' : 'contents'}
                    />

                    {!isStory && PRIVATE_POST_STAGING && media.length > 0 && <p className="text-xs text-[var(--text-secondary)]" role="status">Private preparation: {media.filter(item => draftStages.current.get(item.file)?.ready).length} ready. Remaining files upload when you post.</p>}
                    {!isStory && christmas && hasFramePhoto && <button type="button" disabled={isSubmitting || editingMedia} aria-pressed={frame} onClick={() => setFrame(value => !value)}
                      className="min-h-11 self-start rounded-lg border border-[var(--border)] px-3 text-sm font-medium">
                      {frame ? 'Remove frame' : 'Add Christmas frame'}
                    </button>}
                    {!isStory && hasPhotos && <PostAttachmentDetails token={token} people={taggedPeople} location={location} onPeople={setTaggedPeople} onLocation={setLocation} disabled={isSubmitting || showGallery || editingMedia} />}
                    {isStory && media.length > 0 && (
                      <div className="mx-auto w-full max-w-[520px]">
                        <label className="block text-xs font-medium text-white/60" htmlFor="story-caption">Add caption</label>
                        <textarea
                          id="story-caption"
                          ref={textareaRef}
                          value={content}
                          onChange={handleTextareaInput}
                          placeholder="Add caption"
                          rows={2}
                          maxLength={MAX_CHARS}
                          className="mt-2 w-full resize-none border-0 bg-transparent px-3 py-3 text-sm text-white outline-none placeholder:text-white/75 focus:outline-none focus:ring-0 focus:shadow-none"
                        />
                      </div>
                    )}
                  </>
                )}

                {uploadSummary && (isStory || hasFailedMedia && !isUploadingMedia) && (
                  <div className="flex items-center justify-between gap-3">
                    <p className={cn('text-xs font-medium', uploadSummary.tone)}>{uploadSummary.label}</p>
                    {!isStory && media.length > 1 && (
                      <span className="shrink-0 text-[11px] font-medium tabular-nums text-white/45">
                        {media.length}/{MAX_POST_MEDIA} selected
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {!isStory && showGallery && (
              <PostGallery remaining={Math.max(0, MAX_POST_MEDIA - media.length)}
                onClose={() => setShowGallery(false)}
                onBrowse={() => { uploaderRef.current?.openPicker(); setShowGallery(false); }}
                onCamera={() => { uploaderRef.current?.openCamera(); setShowGallery(false); }}
                onAdd={files => { uploaderRef.current?.addFiles(files); setShowGallery(false); }} />
            )}

            {/* Emoji panel - sits directly above the toolbar */}
            <AnimatePresence>
              {showEmojiPicker && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="min-h-0 max-h-[45%] shrink overflow-hidden border-t border-white/[0.06] flex flex-col"
                >
                  <div ref={emojiPickerRef} className="min-h-0 scrollbar-hide max-h-[240px] overflow-y-auto overscroll-contain p-2">
                    <EmojiPicker className="mx-auto !w-full max-w-[480px]" onEmojiSelect={handleEmojiSelect} onClose={() => setShowEmojiPicker(false)} />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {!isStory && !showGallery && (
              <button type="button"
                aria-haspopup="dialog"
                aria-expanded={showReplyAudience}
                aria-label="Choose who can reply"
                disabled={isSubmitting}
                onClick={() => { textareaRef.current?.blur(); setShowEmojiPicker(false); setShowReplyAudience(true); }}
                className="flex min-h-11 w-full shrink-0 items-center gap-2 border-t border-[var(--border)] px-4 text-left text-[13px] font-semibold text-[var(--vanta-composer-accent-ink)] transition hover:bg-[var(--surface)] disabled:opacity-40"
              >
                <Globe2 size={17} /> {REPLY_AUDIENCE_LABELS[replyAudience]}
              </button>
            )}
            {/* Creation toolbar — all visible controls use the existing uploader. */}
            <footer className={cn('shrink-0 border-t border-[var(--border)] bg-[var(--background)] px-3 pt-1.5 pb-[max(8px,var(--vanta-creation-safe-bottom))]', showGallery && !isStory && 'hidden')}>
              <div className="mx-auto flex max-w-[720px] flex-wrap items-center justify-between gap-x-2">
                <div className="flex shrink-0 items-center">
                  <button
                    type="button"
                    onClick={() => { if (isStory) { setStoryKind('media'); uploaderRef.current?.openPicker('image'); } else { textareaRef.current?.blur(); setShowEmojiPicker(false); setShowGallery(value => !value); } }}
                    aria-expanded={!isStory ? showGallery : undefined}
                    disabled={media.length >= (isStory ? 1 : MAX_POST_MEDIA)}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--vanta-composer-accent-ink)] transition hover:bg-[var(--surface)] hover:text-[var(--text-primary)] active:scale-95 disabled:pointer-events-none disabled:opacity-30"
                    aria-label="Add photo"
                    title="Photo"
                  >
                    <ImageIcon size={20} />
                  </button>
                  <button
                    type="button"
                    onClick={() => { if (isStory) setStoryKind('media'); setShowGallery(false); uploaderRef.current?.openCamera(); }}
                    disabled={media.length >= (isStory ? 1 : MAX_POST_MEDIA)}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--vanta-composer-accent-ink)] transition hover:bg-[var(--surface)] active:scale-95 disabled:pointer-events-none disabled:opacity-30"
                    aria-label="Open camera"
                    title="Camera"
                  >
                    <Camera size={21} />
                  </button>
                  <button
                    type="button"
                    onClick={() => { if (isStory) { setStoryKind('media'); uploaderRef.current?.openPicker('video'); } else { textareaRef.current?.blur(); setShowEmojiPicker(false); setShowGallery(value => !value); } }}
                    disabled={media.length >= (isStory ? 1 : MAX_POST_MEDIA)}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--surface)] hover:text-[var(--text-primary)] active:scale-95 disabled:pointer-events-none disabled:opacity-30"
                    aria-label="Add video"
                    title="Video"
                  >
                    <Video size={20} />
                  </button>
                  <button
                    type="button"
                    ref={emojiToggleRef}
                    aria-expanded={showEmojiPicker}
                    onPointerDown={event => preserveComposerFocus(event, textareaRef.current)}
                    onClick={() => {
                      setShowGallery(false);
                      if (!showEmojiPicker) textareaRef.current?.blur();
                      setShowEmojiPicker(!showEmojiPicker);
                    }}
                    className={cn(
                      'flex h-11 w-11 items-center justify-center rounded-full transition hover:bg-white/[0.06] hover:text-[var(--text-primary)] active:scale-95',
                      showEmojiPicker ? 'bg-[var(--active-soft)] text-[var(--vanta-composer-accent-ink)]' : 'text-[var(--text-secondary)]'
                    )}
                    aria-label="Add emoji"
                    title="Emoji"
                  >
                    <Smile size={20} />
                  </button>
                </div>

                {!isStory && <CharacterCounter id={counterId} className="ml-auto shrink-0 whitespace-nowrap" current={content.length} max={MAX_CHARS} />}
              </div>
            </footer>
            {closeDraftOpen && <VantaPopup title="Save this post as a draft?" onClose={() => setCloseDraftOpen(false)}>
              <p className="mb-4 text-sm leading-relaxed text-[var(--text-secondary)]">Save your text for later, discard this post, or cancel to keep editing.{media.length > 0 && ' Attachments will need to be selected again when you reopen the draft.'}</p>
              {closeDraftError && <p role="alert" className="mb-3 text-sm text-red-400">{closeDraftError}</p>}
              <div className="space-y-2">
                <button type="button" onClick={saveAndClose} className="min-h-12 w-full rounded-xl bg-[var(--active)] text-sm font-semibold text-[var(--active-foreground)]">Save draft</button>
                <button type="button" onClick={finishClose} className="min-h-12 w-full rounded-xl border border-red-500/30 text-sm font-semibold text-red-400">Discard</button>
                <button type="button" onClick={() => setCloseDraftOpen(false)} className="min-h-12 w-full rounded-xl border border-[var(--border)] text-sm font-semibold">Cancel</button>
              </div>
            </VantaPopup>}
            {!isStory && showReplyAudience && (
              <ReplyAudienceSheet
                audience={replyAudience}
                onSelect={value => { setReplyAudience(value); setShowReplyAudience(false); }}
                onClose={() => setShowReplyAudience(false)}
              />
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
