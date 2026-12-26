'use client';

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Hash, Loader2, TrendingUp } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import VerificationBadge from '@/components/ui/VerificationBadge';
import { apiGet } from '@/lib/apiClient';
import { composerTokenAtCaret, insertComposerToken } from '@/lib/composerTokens';
import type { MentionUser } from '@/components/social/MentionSuggestions';

type Suggestion = { kind: 'hashtag'; tag: string; count: number } | ({ kind: 'mention' } & MentionUser);

export function useComposerSuggestions({ value, onChange, token, inputRef, enabled, maxLength }: {
  value: string; onChange: (value: string) => void; token?: string | null;
  inputRef: RefObject<HTMLTextAreaElement | null>; enabled: boolean; maxLength: number;
}) {
  const id = useId();
  const [selection, setSelection] = useState({ start: -1, end: -1 });
  const [dismissed, setDismissed] = useState('');
  const [composing, setComposing] = useState(false);
  const [result, setResult] = useState<{ key: string; token: string; items: Suggestion[]; status: 'ready' | 'error' } | null>(null);
  const [index, setIndex] = useState(0);
  const current = composerTokenAtCaret(value, selection.start, selection.end);
  const key = current ? current.kind + ':' + current.start + ':' + current.query : '';
  const open = Boolean(enabled && token && key && !composing && dismissed !== key);
  const scope = useRef({ token, key, open });
  scope.current = { token, key, open };
  const currentResult = result?.key === key && result.token === token ? result : null;
  const matches = open && currentResult ? currentResult.items : [];
  const loading = open && !currentResult;
  const error = open && currentResult?.status === 'error';
  const activeIndex = Math.min(index, Math.max(0, matches.length - 1));

  const sync = useCallback((input: HTMLTextAreaElement) => {
    setSelection({ start: input.selectionStart, end: input.selectionEnd });
    const next = composerTokenAtCaret(input.value, input.selectionStart, input.selectionEnd);
    const nextKey = next ? next.kind + ':' + next.start + ':' + next.query : '';
    setDismissed(previous => previous === nextKey ? previous : '');
  }, []);
  const close = useCallback(() => { setDismissed(key); }, [key]);
  const reset = useCallback(() => { setSelection({ start: -1, end: -1 }); setDismissed(''); setResult(null); setComposing(false); }, []);

  useEffect(() => {
    if (!open || !current || !token) return;
    let live = true;
    const controller = new AbortController();
    const requestedToken = token;
    const requestedKey = key;
    setResult(null); setIndex(0);
    const timer = window.setTimeout(() => {
      const stillCurrent = () => live && scope.current.token === requestedToken && scope.current.key === requestedKey && scope.current.open;
      void apiGet<{ hashtags?: { tag: string; count: number }[]; users?: MentionUser[] }>(
        `/api/search/composer?kind=${current.kind}&q=${encodeURIComponent(current.query)}`,
        token, { skipCache: true, signal: controller.signal }
      ).then(data => {
        if (!stillCurrent()) return;
        const items: Suggestion[] = current.kind === 'hashtag'
          ? (Array.isArray(data.hashtags) ? data.hashtags : []).filter(item => /^[a-z0-9_]{2,30}$/.test(item.tag) && Number.isFinite(item.count)).map(item => ({ ...item, kind: 'hashtag' }))
          : (Array.isArray(data.users) ? data.users : []).filter(item => /^[a-zA-Z0-9_]{2,30}$/.test(item.username)).map(item => ({ ...item, kind: 'mention' }));
        setResult({ key, token: requestedToken, items: items.slice(0, 12), status: 'ready' });
      }).catch(() => { if (stillCurrent()) setResult({ key, token: requestedToken, items: [], status: 'error' }); });
    }, 180);
    return () => { live = false; controller.abort(); window.clearTimeout(timer); };
  }, [key, open, token]);

  const pick = (item: Suggestion) => {
    if (!open || !current || current.kind !== item.kind) return;
    const next = insertComposerToken(value, current, item.kind === 'hashtag' ? item.tag : item.username, maxLength);
    if (!next) { close(); return; }
    onChange(next.value);
    reset();
    window.requestAnimationFrame(() => { inputRef.current?.focus({ preventScroll: true }); inputRef.current?.setSelectionRange(next.caret, next.caret); });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || event.nativeEvent.isComposing || composing || event.keyCode === 229) return false;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return true; }
    if (!matches.length) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); setIndex((activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length); return true;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault(); pick(matches[activeIndex]); return true;
    }
    return false;
  };
  useEffect(() => {
    if (open && matches.length) document.getElementById(id + '-option-' + activeIndex)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, matches.length, id]);
  return { id, current, open, matches, loading, error, activeIndex, setIndex, sync, close, reset, setComposing, pick, onKeyDown };
}

export default function ComposerSuggestions({ suggestions }: { suggestions: ReturnType<typeof useComposerSuggestions> }) {
  if (!suggestions.open) return null;
  const hashtag = suggestions.current?.kind === 'hashtag';
  const trending = hashtag && !suggestions.current?.query;
  return <section className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--background)]">
    <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2 text-xs font-semibold text-[var(--text-muted)]">
      {trending && <TrendingUp size={16} className="text-theme-accent-base" />}
      {hashtag ? trending ? 'Trending hashtags' : 'Matching hashtags' : 'Mention accounts'}
    </div>
    <div id={suggestions.id} role="listbox" aria-label={hashtag ? 'Hashtag suggestions' : 'Account suggestions'} className="max-h-[min(32dvh,280px)] overflow-y-auto overscroll-contain">
      {suggestions.loading && <p role="status" className="flex items-center gap-2 p-3 text-sm"><Loader2 size={16} className="animate-spin" /> Searching…</p>}
      {suggestions.error && <p role="status" className="p-3 text-xs text-[var(--text-muted)]">Suggestions unavailable. You can continue typing.</p>}
      {!suggestions.loading && !suggestions.error && !suggestions.matches.length && <p role="status" className="p-3 text-xs text-[var(--text-muted)]">No matching {hashtag ? 'hashtags' : 'accounts'}.</p>}
      {suggestions.matches.map((item, index) => <button key={item.kind === 'hashtag' ? item.tag : item.id} id={suggestions.id + '-option-' + index} type="button" role="option" aria-selected={index === suggestions.activeIndex}
        onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()} onMouseEnter={() => suggestions.setIndex(index)} onClick={() => suggestions.pick(item)}
        className={'flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left ' + (index === suggestions.activeIndex ? 'bg-[var(--surface)]' : '')}>
        {item.kind === 'hashtag' ? <><span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-theme-accent-base/10 text-theme-accent-base"><Hash size={22} /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-theme-accent-base">#{item.tag}</span><span className="block text-xs text-[var(--text-muted)]">{item.count} recent {item.count === 1 ? 'post or reel' : 'posts and reels'}</span></span></> :
          <><Avatar userId={item.id} name={item.fullName || item.username} src={item.avatar} alt={item.username} size="md" /><span className="min-w-0 flex-1"><span className="flex items-center gap-1 text-sm font-semibold"><span className="truncate">{item.fullName || item.username}</span>{item.verified && item.verificationType && <VerificationBadge type={item.verificationType} size="xs" />}</span><span className="block truncate text-xs text-theme-accent-base">@{item.username}{item.following ? ' · Following' : ''}</span></span></>}
      </button>)}
    </div>
  </section>;
}
