'use client';

// ============================================================================
// linkify
// ----------------------------------------------------------------------------
// Safe, reusable URL detection + rendering for every VANTA text surface
// (private/group/channel messages, replies, comments, live chat, stories).
//
// Security:
//  - We parse the raw text into plain segments (never trust HTML).
//  - Each URL is rendered as a React <a> element via createElement — React
//    escapes all content so arbitrary message text can never become executable
//    HTML/JS.
//  - All external links open in a new tab with `rel="noopener noreferrer"`.
//  - Only http(s) and `www.` (prefixed with https) are treated as links, so
//    javascript:/data: URIs and other dangerous schemes are never rendered.
//
// Mentions:
//  - When the `mentions` option is enabled, an `@username` token (start of the
//    text or after whitespace, 2-30 chars of [a-zA-Z0-9_]) is rendered as a
//    link to that user's VANTA profile (`/profile/<username>`). This mirrors
//    the backend mention matcher in feed.service.ts, so comment mentions are
//    detected and remain clickable. The `@` stays visible but is never treated
//    as part of the username; the profile target uses the canonical lowercase
//    username, matching VANTA's mention lookup rules. `@` inside a word
//    ("a@b.com") is left untouched.
// ============================================================================

import { createElement, Fragment, useEffect, useRef, useState, type ReactNode, type MouseEvent as ReactMouseEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { apiGet } from '@/lib/apiClient';
import LinkPreviewContent from '@/components/social/LinkPreviewContent';
import {readWebLinkMode,shouldUseSameTab} from './externalLinkPreferences';

// Matches http(s)://host/path or bare www.host/path. The match is permissive on
// the trailing boundary (whitespace, punctuation, end-of-line) so embedded URLs
// in normal sentences are still detected.
const URL_PATTERN =
  /((?:https?:\/\/|www\.)[^\s<>"']+)/gi;

// A URL must follow a safe scheme. We only ever assemble `http://`, `https://`
// or `https://` for bare `www.` — never javascript:, data: etc.
const SAFE_SCHEME = /^(https?:\/\/)/i;

// Mirrors the backend mention matcher (`mentionNames` in feed.service.ts):
// an `@username` token at the start of the text or after whitespace, using the
// same charset/length limits VANTA stores usernames with (2-30 of \w).
const TEXT_TOKEN_PATTERN = /(?:^|[\s([{])([@#])([a-zA-Z0-9_]{2,30})\b/g;

export interface LinkifyOptions {
  /** Render @username tokens as links to the user's VANTA profile. */
  mentions?: boolean;
  /** Render #hashtag tokens as links to matching VANTA content. */
  hashtags?: boolean;
  /** Set false for tiny text-only surfaces or private/sensitive links. */
  richPreviews?: boolean;
  /** Keep the complete typed URL as an inline link (channel captions). */
  preserveUrlText?: boolean;
}

/** Normalise a detected URL token into a safe, openable href. */
export function safeUrlHref(match: string): string {
  if (SAFE_SCHEME.test(match)) return match;
  // Bare `www.` (or a bare host) gets an explicit https:// prefix.
  return `https://${match}`;
}

/** Validate on activation, not while rendering a feed of untrusted mentions. */
export function ValidatedMention({ username, children }: { username: string; children: ReactNode }) {
  const router = useRouter();
  const { token } = useAuth();
  const toast = useToast();
  const pending = useRef<AbortController | null>(null);
  const scope = useRef({ username, token });
  if (scope.current.username !== username || scope.current.token !== token) scope.current = { username, token };
  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, [username, token]);
  const activate = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
    if (pending.current) return;
    const controller = new AbortController();
    const requestScope = scope.current;
    pending.current = controller;
    const isCurrent = () => !controller.signal.aborted && scope.current === requestScope && pending.current === controller;
    try {
      await apiGet('/api/profiles/public/' + encodeURIComponent(username), token || undefined, { skipCache: true, signal: controller.signal });
      if (isCurrent()) router.push('/profile/' + encodeURIComponent(username));
    } catch (error: any) {
      if (isCurrent()) {
        if (error?.statusCode === 404) toast.error('User not found', 'This username does not exist or is no longer available.');
        else toast.error('Profile unavailable', 'Unable to open this user right now.');
      }
    } finally { if (pending.current === controller) pending.current = null; }
  };
  return createElement('button', { type: 'button', className: 'vanta-inline-tag', style: { color: 'var(--vanta-gold-bright, #dfbd55)', WebkitTextFillColor: 'var(--vanta-gold-bright, #dfbd55)', display: 'inline', padding: 0, border: 0, background: 'none', font: 'inherit' }, onClick: activate }, children);
}

/** Split a plain text segment into React nodes, linking mentions and hashtags. */
function renderTextTokens(
  text: string,
  options: LinkifyOptions | undefined,
  keyRef: { current: number },
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  TEXT_TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TEXT_TOKEN_PATTERN.exec(text)) !== null) {
    const prefix = match[0].slice(0, match[0].length - match[2].length - 1);
    const tokenStart = match.index + prefix.length;
    const marker = match[1];
    const value = match[2];
    const enabled = marker === '@' ? Boolean(options?.mentions) : options?.hashtags !== false;
    if (!enabled) continue;

    if (tokenStart > lastIndex) {
      nodes.push(createElement(Fragment, { key: keyRef.current++ }, text.slice(lastIndex, tokenStart)));
    }
    if (marker === '@') {
      nodes.push(createElement(ValidatedMention, { key: keyRef.current++, username: value.toLowerCase(), children: `${marker}${value}` }));
      lastIndex = tokenStart + value.length + 1;
      continue;
    }
    const href = `/discover?q=%23${encodeURIComponent(value)}`;
    nodes.push(createElement('a', {
      key: keyRef.current++,
      href,
      className: 'vanta-inline-tag',
      style: { color: 'var(--vanta-gold-bright, #dfbd55)', WebkitTextFillColor: 'var(--vanta-gold-bright, #dfbd55)' },
      onClick: (event: ReactMouseEvent) => event.stopPropagation(),
    }, `${marker}${value}`));
    lastIndex = tokenStart + value.length + 1;
  }
  if (lastIndex < text.length) {
    nodes.push(createElement(Fragment, { key: keyRef.current++ }, text.slice(lastIndex)));
  }
  if (!nodes.length) return [createElement(Fragment, { key: keyRef.current++ }, text)];
  return nodes;
}

/** A safe URL-derived label, not scraped metadata. No external network requests. */
export function linkPreviewLabel(href: string): string {
  try {
    const url = new URL(href);
    return url.hostname || 'Open link';
  } catch { return 'Open link'; }
}

/** Compact text inside an already-clickable notification/quote; avoid nested links. */
export function previewExcerpt(text: string): ReactNode[] {
  return text.split(/((?:https?:\/\/|www\.)[^\s<>"']+|[@#][a-zA-Z0-9_]{2,30}\b)/gi).map((part, i) => {
    if (/^(?:https?:\/\/|www\.)/i.test(part)) return createElement('span', { key: i, className: 'vanta-inline-tag' }, '↗ ' + linkPreviewLabel(safeUrlHref(part)));
    if (/^[@#][a-zA-Z0-9_]{2,30}$/i.test(part)) return createElement('span', { key: i, className: 'vanta-inline-tag' }, part);
    return part;
  });
}

/** Split a string into linkable pieces. Returns an array of React nodes. */
export function renderTextWithLinks(text: string, linkClassName?: string, options?: LinkifyOptions): ReactNode[] {
  if (!text) return [];
  const result: ReactNode[] = [];
  const keyRef = { current: 0 };
  let lastIndex = 0;

  URL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_PATTERN.exec(text)) !== null) {
    const urlToken = match[0];
    const start = match.index;

    // Leading text before this URL (plain, unlinked — mentions opt-in).
    if (start > lastIndex) {
      result.push(...renderTextTokens(text.slice(lastIndex, start), options, keyRef));
    }

    const href = safeUrlHref(urlToken);
    result.push(
      createElement(
        'a',
        {
          key: keyRef.current++,
          href,
          target: '_blank',
          rel: 'noopener noreferrer',
          onClick: (event: ReactMouseEvent) => {
            event.stopPropagation();
            if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
            if(shouldUseSameTab(readWebLinkMode(),href,window.location.origin,/VANTAAndroid/.test(navigator.userAgent))){
              event.preventDefault();window.location.assign(href);
            }
          },
          className: [linkClassName, options?.preserveUrlText ? 'vanta-inline-tag break-all' : 'vanta-link-preview'].filter(Boolean).join(' '),
          title: href,
          'aria-label': `Open link to ${linkPreviewLabel(href)}`,
        },
        options?.preserveUrlText ? urlToken : options?.richPreviews === false ? `↗ ${linkPreviewLabel(href)}` : createElement(LinkPreviewContent, { href, children: `↗ ${linkPreviewLabel(href)}` })
      ),
    );

    lastIndex = start + urlToken.length;
  }

  // Trailing plain text after the last URL.
  if (lastIndex < text.length) {
    result.push(...renderTextTokens(text.slice(lastIndex), options, keyRef));
  }

  return result;
}

/** First HTTP(S) URL in a channel caption; keep query strings intact. */
export function channelPreviewHref(text: string): string | undefined {
  for (const match of text.matchAll(new RegExp(URL_PATTERN.source, 'gi'))) {
    try {
      const href = safeUrlHref(match[0]);
      const url = new URL(href);
      if (['http:', 'https:'].includes(url.protocol) && url.hostname && !url.username && !url.password) return href;
    } catch { /* Ignore incomplete URLs. */ }
  }
  return undefined;
}

export type ChannelPreviewMode = 'above-large' | 'above-small' | 'below-large' | 'below-small' | 'off';
export function channelPreviewMode(value: unknown): ChannelPreviewMode {
  return value === 'above-large' || value === 'above-small' || value === 'below-small' || value === 'off' ? value : 'below-large';
}

/** Limited, safe formatting: React escapes all text and URLs retain existing navigation policy. */
export function ChannelCaption({ text }: { text: string }) {
  return <>{text.split(/((?:https?:\/\/|www\.)[^\s<>"']+|\*\*[^*\n]+\*\*|_[^_\n]+_|~~[^~\n]+~~)/g).map((part, i) => {
    const options = { mentions: true, hashtags: true, preserveUrlText: true };
    if (/^\*\*[^*\n]+\*\*$/.test(part)) return <strong key={i}>{renderTextWithLinks(part.slice(2,-2), 'linkify', options)}</strong>;
    if (/^_[^_\n]+_$/.test(part)) return <em key={i}>{renderTextWithLinks(part.slice(1,-1), 'linkify', options)}</em>;
    if (/^~~[^~\n]+~~$/.test(part)) return <s key={i}>{renderTextWithLinks(part.slice(2,-2), 'linkify', options)}</s>;
    return <Fragment key={i}>{renderTextWithLinks(part, 'linkify', options)}</Fragment>;
  })}</>;
}

/** Preview card remains separate from the original caption URL. */
export function ChannelLinkCard({ text, draft = false, mode = 'below-large', onMode }: { text: string; draft?: boolean; mode?: ChannelPreviewMode; onMode?: (mode: ChannelPreviewMode) => void }) {
  const href = channelPreviewHref(text);
  const [settled, setSettled] = useState<string>();
  useEffect(() => {
    if (!draft || !href || mode === 'off') return;
    const timer = window.setTimeout(() => setSettled(href), 600);
    return () => window.clearTimeout(timer);
  }, [draft, href, mode]);
  if (!href) return null;
  if (!draft && mode === 'off') return null;
  const small = mode.endsWith('small');
  const above = mode.startsWith('above');
  return <div className={['vanta-channel-link-card min-w-0', small ? 'vanta-channel-link-small' : '', draft ? 'mb-2 rounded-xl border border-theme-accent-classic/25 bg-[var(--surface-secondary)] p-2' : 'w-full px-1 pb-1'].join(' ')}>
    {draft && onMode && <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-primary)]">
      <span className="mr-auto font-medium">Link preview</span>
      {mode === 'off' ? <button type="button" className="min-h-8 rounded px-2 text-theme-accent-classic" onClick={() => onMode('below-large')}>Restore</button> : <>
        <button type="button" className="min-h-8 rounded border border-theme-accent-classic/25 px-2" onClick={() => onMode(above ? (small ? 'below-small' : 'below-large') : (small ? 'above-small' : 'above-large'))}>{above ? 'Move below' : 'Move above'}</button>
        <button type="button" className="min-h-8 rounded border border-theme-accent-classic/25 px-2" onClick={() => onMode(above ? (small ? 'above-large' : 'above-small') : (small ? 'below-large' : 'below-small'))}>{small ? 'Enlarge' : 'Shrink'}</button>
        <button type="button" className="min-h-8 rounded px-2 text-[var(--text-secondary)]" onClick={() => onMode('off')}>Remove</button>
      </>}
    </div>}
    {mode !== 'off' && (draft ? settled === href && <div className="max-h-36 overflow-y-auto" aria-label="Draft link preview"><LinkPreviewContent href={href} children={linkPreviewLabel(href)} /></div> : renderTextWithLinks(href, undefined, { hashtags: false, richPreviews: true }))}
  </div>;
}
