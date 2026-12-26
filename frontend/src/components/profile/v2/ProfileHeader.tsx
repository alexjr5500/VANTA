'use client';

import Link from 'next/link';
import { apiGet } from '@/lib/apiClient';
import { useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useCelebrations } from '@/components/celebrations/CelebrationProvider';
import { useAccessibility } from '@/context/AccessibilityContext';
import { deviceAccountsEligible, openDeviceAccounts } from '@/lib/deviceAccountApi';
import { ChevronDown } from 'lucide-react';
import { CalendarDays, Gift, Link2, MapPin, MessageCircle, Pencil, Share2, UserCheck, UserPlus } from 'lucide-react';
import VerificationBadge from '@/components/ui/VerificationBadge';
import Avatar from '@/components/ui/Avatar';
import ImageViewer from '@/components/ui/ImageViewer';
import { resolveMediaUrl, resolveAvatarUrl } from '@/lib/mediaUrl';
import type { ProfileData } from './profileTypes';
import { finite, formatCount, joinedDate, safeWebsite } from './profileTypes';

type Props = {
  profile: ProfileData;
  own: boolean;
  onFollow: () => void;
  onMessage: () => void;
  onGift: () => void;
  onShare: () => void;
  onPeople: (_kind: 'followers' | 'following') => void;
  followPending?: boolean;
};

export default function ProfileHeader({ profile, own, onFollow, onMessage, onGift, onShare, onPeople, followPending = false }: Props) {
  const { user, token } = useAuth();
  const { events } = useCelebrations();
  const { highContrast } = useAccessibility();
  const festiveFrame = own && !highContrast && events.some(event => event.kind === 'christmas');
  const avatar = resolveAvatarUrl(profile.profile?.avatarUrl || profile.avatarUrl || profile.avatar || '');
  const cover = resolveMediaUrl(profile.bannerUrl || profile.profile?.bannerUrl || '' ) || '';
  const stats = {
    following: finite(profile.stats?.following ?? profile.stats?.totalFollowing ?? profile.counts?.following ?? profile._count?.following),
    followers: finite(profile.stats?.followers ?? profile.stats?.totalFollowers ?? profile.counts?.followers ?? profile._count?.followers),
    posts: finite(profile.stats?.posts ?? profile.stats?.totalPosts ?? profile.counts?.posts ?? profile._count?.posts),
    likes: finite(profile.stats?.likes ?? profile.stats?.totalLikes ?? profile.counts?.likes ?? profile._count?.likes),
  };

  const displayName = profile.fullName || profile.displayName || profile.username;
  // Reusable image viewer state — one viewer serves both the avatar and the
  // cover so behaviour (close, aspect ratio, scroll-lock) is identical.
  const [viewer, setViewer] = useState<{ src: string; alt: string } | null>(null);

  return <header className="profile-header">
    <div className="profile-cover-region">
      <div
        aria-hidden="true"
        className="profile-cover-art"
        style={cover ? { backgroundImage: `url("${cover.replace(/"/g, '%22')}")` } : undefined}
      />
      {/* Cover photo — clicking opens it in the shared image viewer. The viewer
          is a plain button so it never navigates or opens the profile editor. */}
      <button
        type="button"
        onClick={() => cover && setViewer({ src: cover, alt: `${displayName}'s cover photo` })}
        aria-label={cover ? `View ${displayName}'s cover photo` : undefined}
        disabled={!cover}
        className={`profile-cover ${cover ? 'has-image cursor-zoom-in' : 'cover-fallback'}`}
      >
      </button>

      <div className="profile-overview">
        {/* The avatar keeps its existing overlap while the artwork fades behind the identity. */}
        <div className="profile-avatar" data-festive-avatar-frame={festiveFrame ? "christmas" : undefined}>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); if (avatar) setViewer({ src: avatar, alt: `${displayName}'s profile picture` }); }}
            aria-label={avatar ? `View ${displayName}'s profile picture` : undefined}
            disabled={!avatar}
            className="block cursor-zoom-in rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:cursor-default"
          >
            <Avatar userId={profile.id} src={avatar} alt={`${displayName}'s profile photo`} size="xl" name={displayName} verified={Boolean(profile.verified && profile.verificationType)} verificationType={profile.verificationType} />
          </button>
        </div>



        <div className="profile-identity">
          <div className="name-line">
            <h1>{displayName}</h1>
            {profile.verified && <VerificationBadge type={profile.verificationType || 'GOLD'} size="md" />}
          </div>
          {own && user?.id === profile.id && deviceAccountsEligible(user) ? <button type="button" aria-label="Switch account" onClick={openDeviceAccounts} className="profile-handle inline-flex items-center gap-1">@{profile.username}<ChevronDown size={15} aria-hidden="true" /></button> : <p className="profile-handle">@{profile.username}</p>}
          {profile.bio && <p className="profile-bio">{profile.bio}</p>}
          <div className="profile-meta">
            {(profile.location || profile.city || profile.country) && <span><MapPin size={14} />{profile.location || [profile.city, profile.country].filter(Boolean).join(', ')}</span>}
            {safeWebsite(profile.website) && <a href={safeWebsite(profile.website)} target="_blank" rel="noreferrer"><Link2 size={14} />{profile.website!.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a>}
            {joinedDate(profile) && <span><CalendarDays size={14} />Joined {joinedDate(profile)}</span>}
          </div>
        </div>

      </div>
    </div>

    <div className="profile-overview">
      <div className="profile-stats" aria-label="Profile statistics">
        {/* One clean horizontal row: count above its label, four equal columns.
            1.2K   Followers / 532   Following / 87   Posts / 4.8K Likes. */}
        <button onClick={() => onPeople('followers')}><strong>{formatCount(stats.followers)}</strong><span>Followers</span></button>
        <button onClick={() => onPeople('following')}><strong>{formatCount(stats.following)}</strong><span>Following</span></button>
        <div><strong>{formatCount(stats.posts)}</strong><span>Posts</span></div>
        <div><strong>{formatCount(stats.likes)}</strong><span>Likes</span></div>
      </div>

      <div className={own ? 'profile-owner-actions' : 'profile-actions visitor-actions'}>
        {own ? (
          <>
            <Link href="/profile/editprofile" aria-label="Edit profile"><Pencil size={16} aria-hidden="true" /><span>Edit profile</span></Link>
            <button type="button" onClick={onShare} aria-label="Share profile"><Share2 size={16} aria-hidden="true" /><span>Share profile</span></button>
          </>
        ) : (
          <>
            <button className={`profile-pill ${profile.isFollowing ? '' : 'primary'}`} onClick={onFollow} disabled={followPending} aria-busy={followPending}>
              {profile.isFollowing ? <><UserCheck size={14} /><span>{followPending ? 'Updating' : 'Following'}</span></> : <><UserPlus size={14} /><span>{followPending ? 'Updating' : 'Follow'}</span></>}
            </button>
            <button className="profile-icon message" onClick={onMessage} aria-label="Message"><MessageCircle size={16} /></button>
            <button className="profile-icon share-action" onClick={onShare} aria-label="Share profile"><Share2 size={16} /></button>
            <button className="profile-icon gift-action" onClick={onGift} aria-label="Send gift"><Gift size={16} /></button>
          </>
        )}
      </div>
    </div>

    {!own && token && user && <MemberLink key={user.id + ':' + profile.id} id={profile.id} token={token} />}
    <ImageViewer src={viewer?.src ?? null} alt={viewer?.alt} onClose={() => setViewer(null)} />
  </header>;
}

function MemberLink({ id, token }: { id: string; token: string }) {
  const [label, setLabel] = useState('');
  useEffect(() => {
    let active = true;
    apiGet<{ available: boolean; member: boolean }>('/api/monetization/members/space/' + encodeURIComponent(id) + '?summary=1', token, { skipCache: true })
      .then(data => { if (active) setLabel(data.member ? 'Subscriber posts' : data.available ? 'View subscription plan' : ''); })
      .catch(() => { if (active) setLabel(''); });
    return () => { active = false; };
  }, [id, token]);
  return label ? <Link className="block px-4 py-3 text-center text-sm font-semibold text-[var(--vanta-gold)]" href={'/members/' + encodeURIComponent(id)}>{label}</Link> : null;
}
