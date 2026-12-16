'use client';

import React, { useState, type ReactNode } from 'react';
import { ImageOff, Play, Radio, Users } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import { cn } from '@/lib/utils';

/** Channel-only presentation; callers own all data and authorization. */
export function ChannelIdentity({name, avatar, description, count, handle, badge, compact = false}: {
  name: string; avatar?: string | null; description?: string | null; count?: number; handle?: string | null; badge?: ReactNode; compact?: boolean;
}) {
  return <div className={cn('vanta-channel-identity flex min-w-0 items-center gap-3 rounded-2xl border p-3', !compact && 'p-4 sm:p-5')}>
    <Avatar src={avatar || undefined} alt={name} size="xl" wrapperClassName={compact ? '!h-12 !w-12' : '!h-[72px] !w-[72px]'} className={compact ? '!h-12 !w-12' : '!h-[72px] !w-[72px]'}/>
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 items-center gap-1.5"><h3 className={cn('break-words font-semibold leading-tight [overflow-wrap:anywhere]', compact ? 'text-sm' : 'text-lg')}>{name}</h3>{badge}<Radio size={15} className="vanta-channel-accent shrink-0" aria-label="Broadcast channel"/></div>
      {description?.trim() && <p className={cn('vanta-channel-muted mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed', compact && 'line-clamp-2')}>{description}</p>}
      <div className="vanta-channel-muted mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"><span className="inline-flex items-center gap-1.5"><Users size={14} className="vanta-channel-accent"/>{count === undefined ? 'Broadcast channel' : count.toLocaleString() + ' subscribers'}</span>{handle && !compact && <span className="vanta-channel-accent break-all">@{handle}</span>}</div>
    </div>
  </div>;
}

export function ChannelAction({children, onClick, primary = false, pressed}: {children: ReactNode; onClick: () => void; primary?: boolean; pressed?: boolean}) {
  return <button type="button" onClick={onClick} aria-pressed={pressed} className={cn('vanta-channel-action flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-center text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2', primary && 'vanta-channel-primary')}>{children}</button>;
}

/** The parent remains the viewer button. Broken previews never render a blank tile. */
export function ChannelMediaPreview({url, type, name, contain = false}: {url?: string; type: string; name?: string; contain?: boolean}) {
  const [failedUrl, setFailedUrl] = useState<string | undefined>();
  if (!url || failedUrl === url) return <span className="flex h-full min-h-20 w-full flex-col items-center justify-center gap-2 bg-[var(--surface-secondary)] px-3 text-center text-xs text-[var(--text-secondary)]"><ImageOff size={23}/><span>Preview unavailable</span>{url && <span className="text-[10px] text-[var(--text-muted)]">Open media to try again</span>}</span>;
  if (type === 'VIDEO') return <>{/* Preview is muted; the existing viewer handles full playback. */}<video src={url} muted playsInline preload="metadata" onError={() => setFailedUrl(url)} className={cn("h-full w-full", contain ? "object-contain" : "object-cover")}/><span className="pointer-events-none absolute inset-0 grid place-items-center"><span className="grid h-11 w-11 place-items-center rounded-full bg-black/65 text-white ring-1 ring-white/30"><Play size={18} className="ml-0.5 fill-current"/></span></span></>;
  return <img src={url} alt={name || 'Channel image'} loading="lazy" decoding="async" onError={() => setFailedUrl(url)} className={cn("h-full w-full", contain ? "object-contain" : "object-cover")}/>;
}
