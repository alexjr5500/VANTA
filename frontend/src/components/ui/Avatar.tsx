'use client';

import React, { memo, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { resolveAvatarUrl } from '@/lib/mediaUrl';
import { avatarColor, avatarInitials } from '@/lib/avatarFallback';
import { mediaUrlsMatch, PROFILE_MEDIA_EVENT, ProfileMediaUpdate } from '@/lib/profileMedia';
import VerificationBadge from '@/components/ui/VerificationBadge';
import type { VerificationType } from '@/types/verification';

export interface AvatarProps {
  src?: string | null;
  userId?: string | null;
  /** Public display name or username, separate from accessible image text. */
  name?: string | null;
  alt?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  status?: 'online' | 'offline' | 'away' | 'busy' | 'none';
  className?: string;
  /** Applied to the OUTER positioning wrapper so the whole avatar can be made
   *  to fill a fixed-size parent (rings, story circles, bezels). Without this
   *  the image can only ever be as large as the built-in size variant. */
  wrapperClassName?: string;
  onClick?: () => void;
  fallback?: string;
  /** Active verification entitlement to display on the avatar circle. */
  verified?: boolean;
  verificationType?: VerificationType | null;
}

const sizeStyles = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-[13px]',
  md: 'w-10 h-10 text-base',
  lg: 'w-12 h-12 text-lg',
  xl: 'w-16 h-16 text-2xl',
  '2xl': 'w-20 h-20 text-3xl',
};

const statusStyles = {
  online: 'bg-emerald-500',
  offline: 'bg-gray-500',
  away: 'bg-amber-500',
  busy: 'bg-red-500',
  none: 'hidden',
};

const statusSizes = {
  xs: 'w-1.5 h-1.5 ring-1',
  sm: 'w-2 h-2 ring-1',
  md: 'w-2.5 h-2.5 ring-2',
  lg: 'w-3 h-3 ring-2',
  xl: 'w-3.5 h-3.5 ring-2',
  '2xl': 'w-4 h-4 ring-2',
};

function Avatar({
  src,
  userId,
  name,
  alt = 'User',
  size = 'md',
  status = 'none',
  className,
  wrapperClassName,
  onClick,
  fallback,
  verified = false,
  verificationType,
}: AvatarProps) {
  const canonical = resolveAvatarUrl(src);
  const [override, setOverride] = useState<{ source: string; owner?: string | null; url: string } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  // Resolve synchronously on every source change. No placeholder frame or
  // extra state update is needed, and URLs stay stable for browser caching.
  const resolvedSrc = override?.source === canonical && override.owner === userId ? override.url : canonical;
  useEffect(() => {
    const handleUpdate = (event: Event) => {
      const detail = (event as CustomEvent<ProfileMediaUpdate>).detail;
      if (!detail || (userId ? detail.userId !== userId : !mediaUrlsMatch(resolvedSrc, detail.previousAvatar))) return;
      if (detail.avatar === undefined) return;
      setOverride({ source: canonical, owner: userId, url: resolveAvatarUrl(detail.avatar) });
      setFailedSrc(null);
    };
    window.addEventListener(PROFILE_MEDIA_EVENT, handleUpdate);
    return () => window.removeEventListener(PROFILE_MEDIA_EVENT, handleUpdate);
  }, [canonical, resolvedSrc, userId]);
  const hasImage = Boolean(resolvedSrc && failedSrc !== resolvedSrc);
  const identity = [name, fallback, alt].find(value => typeof value === 'string' && value.trim()) || '';

  return (
    <div
      data-vanta-avatar=""
      className={cn('relative inline-flex shrink-0 overflow-visible', sizeStyles[size], wrapperClassName, onClick && 'cursor-pointer rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--active)]')}
      onClick={onClick}
      onKeyDown={onClick ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick(); } } : undefined}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={alt}
    >
      <div
        className={cn(
          'aspect-square rounded-full flex items-center justify-center overflow-hidden',
          hasImage && 'bg-[#161616] border border-white/[0.08]',
          sizeStyles[size],
          className
        )}
        style={!hasImage ? { backgroundColor: avatarColor(userId, identity), color: '#fff', containerType: 'inline-size' } : undefined}
        role={!hasImage && !onClick && alt ? 'img' : undefined}
        aria-label={!hasImage && !onClick && alt ? alt : undefined}
      >
        {hasImage ? (
          <img
            key={resolvedSrc}
            src={resolvedSrc}
            alt={alt}
            className="w-full h-full object-cover"
            decoding="async"
            loading="lazy"
            onError={() => setFailedSrc(resolvedSrc)}
          />
        ) : (
          <span data-avatar-initials="" aria-hidden="true" className="font-semibold leading-none" style={{ fontSize: '40cqw' }}>
            {avatarInitials(identity)}
          </span>
        )}
      </div>

      {verified && verificationType && (
        <span className="pointer-events-none absolute -right-0.5 -top-0.5 z-10 rounded-full bg-[#050505] p-[1px] leading-none" aria-label={verificationType === 'BLUE' ? 'Blue verified' : 'Gold verified'}>
          <VerificationBadge type={verificationType} size={size === 'xs' || size === 'sm' ? 'xs' : 'sm'} />
        </span>
      )}

      {status !== 'none' && (
        <span
          className={cn(
            'absolute bottom-0 right-0 rounded-full ring-[#07070d]',
            statusStyles[status],
            statusSizes[size]
          )}
          aria-label={status}
        />
      )}
    </div>
  );
}

export default memo(Avatar);
