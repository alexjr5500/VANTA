'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Loader2, MessagesSquare, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { publishTextStory } from '@/lib/storyApi';
import { notifyStoryFeedChanged } from '@/lib/storyEvents';
import { MentionSuggestions, useMentionSuggestions } from '@/components/social/MentionSuggestions';
import { MentionTextarea } from '@/components/social/MentionTextarea';
import { useStatusTextInput } from '@/lib/useStatusTextInput';
import { statusTextFits } from '@/lib/composerTextEditing';
import { useInitialComposerFocus } from '@/lib/composerFocus';
import {
  STATUS_MAX_CHARS,
  STATUS_MAX_LINES,
  normalizeStatusEditorValue,
  statusCounts,
} from '@/lib/statusLimits';

export interface StatusComposerProps {
  onBack?: () => void;
  onClose: () => void;
}

/**
 * The VANTA Status composer — an elegant, keyboard-safe writing surface.
 *
 * HARD LIMITS: 700 characters AND 10 lines. Enforced while typing, while
 * pasting (re-clamped), before submission and mirrored on the backend.
 */
export default function StatusComposer({ onBack, onClose }: StatusComposerProps) {
  const { token } = useAuth();
  const toast = useToast();
  const [text, setText] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const counterId = useId();
  const input = useStatusTextInput(text, setText);
  const mentions = useMentionSuggestions({ value: text, onChange: setText, token, inputRef: textareaRef, composing: input.composing, canApply: statusTextFits });
  const counts = useMemo(() => statusCounts(text), [text]);
  const limitReached = counts.chars >= STATUS_MAX_CHARS || counts.lines >= STATUS_MAX_LINES;

  useInitialComposerFocus(textareaRef, true);

  // Auto-grow without changing focus.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const adjust = () => {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
    };
    adjust();
    el.addEventListener('input', adjust);
    return () => el.removeEventListener('input', adjust);
  }, []);

  const publish = useCallback(async () => {
    const normalized = normalizeStatusEditorValue(text);
    if (!normalized.trim() || !token || publishing || input.composing || !statusTextFits(text)) return;
    setPublishing(true);
    setError('');
    try {
      // A Status is rendered on the Ink background with clean centered type.
      await publishTextStory(token, normalized, {
        background: 'ink',
        font: 'sans',
        size: 30,
        color: '#f5f5f7',
        align: 'center',
        weight: 500,
        italic: false,
        letterSpacing: 0,
        lineHeight: 1.35,
        alignY: 'middle',
        uppercase: false,
      });
      notifyStoryFeedChanged();
      toast.success('Status published');
      onClose();
    } catch (reason: any) {
      setError(reason?.message || 'Your Status could not be published. Please try again.');
    } finally {
      setPublishing(false);
    }
  }, [publishing, text, token, onClose, toast, input.composing]);

  return (
    <div className="vanta-status-polish flex h-full min-h-0 flex-col overflow-hidden bg-[#050506]">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between px-3 pb-1 pt-[max(var(--vanta-creation-safe-top),6px)]">
        <button
          type="button"
          onClick={onBack || onClose}
          aria-label="Back to creation menu"
          className="grid h-11 w-11 place-items-center rounded-full text-white/80 transition hover:bg-white/[0.06] hover:text-white"
        >
          <ArrowLeft size={18} />
        </button>
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <MessagesSquare size={16} className="text-theme-accent-base" />
          New Status
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close creation"
          className="grid h-11 w-11 place-items-center rounded-full text-white/80 transition hover:bg-white/[0.06] hover:text-white"
        >
          <X size={18} />
        </button>
      </header>

      {/* Composer surface — the text is the focus */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6 pt-6">
        <div className="flex min-h-0 flex-1 flex-col">
          <MentionTextarea
            nativeText
            ref={textareaRef}
            value={text}
            onChange={event => { if (input.onChange(event)) mentions.syncCaret(event.currentTarget); }}
            onCompositionStart={input.onCompositionStart}
            onCompositionEnd={event => { input.onCompositionEnd(event); mentions.syncCaret(event.currentTarget); }}
            autoCapitalize="sentences"
            autoCorrect="on"
            spellCheck
            onClick={event => mentions.syncCaret(event.currentTarget)}
            onKeyUp={event => mentions.syncCaret(event.currentTarget)}
            onKeyDown={event => { mentions.onKeyDown(event); }}
            placeholder="Share what's on your mind…"
            aria-label="Write your Status"
            aria-describedby={counterId}
            className="min-h-0 w-full resize-none bg-transparent text-[clamp(22px,5.8vw,28px)] leading-relaxed text-white outline-none placeholder:text-white/75 placeholder:opacity-100"
            style={{ minHeight: mentions.open ? '6rem' : '40vh' }}
          />
          <MentionSuggestions mention={mentions} className="mb-2 rounded-xl" />
        </div>

        {/* Live counters */}
        <div id={counterId} className="flex shrink-0 flex-wrap items-center justify-between gap-2 pb-3">
          <p className={cn('text-[13px] font-medium leading-5 tabular-nums', counts.overLines ? 'text-[#ff9b9b]' : 'text-white/80')}>
            {counts.lines} / {STATUS_MAX_LINES} lines
          </p>
          <p
            className={cn(
              'text-sm font-semibold tabular-nums tracking-wide transition-colors',
              counts.overChars ? 'text-[#ff9b9b]' : limitReached ? 'text-theme-accent-bright' : 'text-white/80'
            )}
          >
            {counts.chars} / {STATUS_MAX_CHARS} characters
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="shrink-0 px-6 pb-2 text-xs text-[#ff9b9b]">{error}</p>
      )}

      {/* Publish bar — keyboard + safe-area aware */}
      <footer
        className="shrink-0 border-t border-white/[0.07] bg-[#0b0b0e]/95 px-4 pt-3"
        style={{ paddingBottom: 'calc(var(--vanta-creation-safe-bottom) + 16px)' }}
      >
        <button
          type="button"
          onClick={() => void publish()}
          disabled={!text.trim() || publishing || input.composing || !statusTextFits(text)}
          aria-label="Publish Status"
          className="flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-theme-accent-base text-[15px] font-bold text-black transition hover:bg-theme-accent-bright active:scale-[0.99] disabled:opacity-30"
        >
          {publishing ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />}
          {publishing ? 'Publishing…' : 'Publish Status'}
        </button>
      </footer>
    </div>
  );
}