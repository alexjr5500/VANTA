'use client';


import { blockSuspendedAction } from '@/lib/suspensionActions';
/* ═══════════════════════════════════════════════════════════════
   Privacy Settings — redesigned
   Account privacy + messaging/follow rules, presence toggles and
   account management (blocked / muted). Changes save immediately.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  MessageSquare,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { useAuth } from '@/context/AuthContext';
import { apiDelete, apiGet, apiPost, apiPut } from '@/lib/apiClient';
import { useToast } from '@/components/ui/Toast';
import {
  SelectRow,
  SettingsGroup,
  SettingsLink,
  ToggleRow,
} from '@/components/settings/SettingsUI';

interface PrivacySettings {
  privacyProfile: string;
  privacyMessages: string;
  privacyFollows: string;
  activityStatus: boolean;
  readReceipts: boolean;
  onlineStatus?: string;
  lastSeen?: string;
  privacyReadReceipts?: string;
}

const PRIVACY_DEFAULTS: PrivacySettings = {
  privacyProfile: 'public',
  privacyMessages: 'everyone',
  privacyFollows: 'everyone',
  activityStatus: true,
  readReceipts: true,
};

interface UserReference {
  id: string;
  username: string;
}

export default function PrivacySettingsPage() {
  const { token } = useAuth();
  const toast = useToast();

  const [privacy, setPrivacy] = useState<PrivacySettings>(PRIVACY_DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [savedKey, setSavedKey] = useState<string | null>(null);

  const [blocked, setBlocked] = useState<UserReference[]>([]);
  const [muted, setMuted] = useState<UserReference[]>([]);
  const [blockTarget, setBlockTarget] = useState('');
  const [muteTarget, setMuteTarget] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const pendingKeys = useRef(new Set<keyof PrivacySettings>());
  const [saving, setSaving] = useState<(keyof PrivacySettings)[]>([]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flagSaved = (key: string) => {
    setSavedKey(key);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => setSavedKey(null), 1400);
  };

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    []
  );

  useEffect(() => {
    setLoading(true); setLoadError(false); setPrivacy(PRIVACY_DEFAULTS); setBlocked([]); setMuted([]);
    if (!token) return;
    let cancel = false;
    const controller = new AbortController();
    Promise.all([
      apiGet<PrivacySettings>('/api/settings/privacy', token, { skipCache: true, signal: controller.signal }),
      apiGet<{ blocked: UserReference[] }>('/api/settings/blocked', token, { skipCache: true, signal: controller.signal }),
      apiGet<{ muted: UserReference[] }>('/api/settings/muted', token, { skipCache: true, signal: controller.signal }),
    ])
      .then(([p, b, m]) => {
        if (cancel) return;
        setPrivacy({ ...PRIVACY_DEFAULTS, ...p });
        setBlocked(b?.blocked || []);
        setMuted(m?.muted || []);
      })
      .catch(() => {
        if (!cancel) { setLoadError(true); toast.error('Could not load privacy settings'); }
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true; controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- toast identity churns on each render; load-once behaviour is intentional
  }, [token]);

  const updatePrivacy = async (key: keyof PrivacySettings, value: string | boolean) => {
    if (blockSuspendedAction()) return;
    if (!token || loadError || pendingKeys.current.has(key)) return;
    pendingKeys.current.add(key);
    setSaving((prev) => [...prev, key]);
    try {
      const result = await apiPut<{settings?: Partial<PrivacySettings>}>('/api/settings/privacy', { [key]: value }, token);
      setPrivacy(prev => {
        const confirmed = result.settings;
        const related: (keyof PrivacySettings)[] = key === 'activityStatus' ? [key,'onlineStatus','lastSeen'] : key === 'readReceipts' ? [key,'privacyReadReceipts'] : [key];
        return {...prev,...Object.fromEntries(related.map(field=>[field,confirmed?.[field] ?? (field===key?value:prev[field])]))};
      });
      flagSaved(key);
    } catch {
      toast.error('Could not save', 'Please try again.');
    } finally {
      pendingKeys.current.delete(key);
      setSaving((prev) => prev.filter((item) => item !== key));
    }
  };

  const addBlocked = async () => {
    if (blockSuspendedAction()) return;
    const username = blockTarget.trim();
    if (!username || !token || loadError || busy) return;
    setBusy('block');
    try {
      await apiPost('/api/settings/blocked', { targetUsername: username }, token);
      setBlockTarget('');
      const res = await apiGet<{ blocked: UserReference[] }>(
        '/api/settings/blocked',
        token, { skipCache: true }
      );
      setBlocked(res?.blocked || []);
      toast.success('Account blocked');
    } catch (err) {
      toast.error('Could not block', (err as Error)?.message);
    } finally {
      setBusy(null);
    }
  };

  const unblock = async (id: string) => {
    if (!token || loadError || busy) return;
    setBusy(`unblock-${id}`);
    try {
      await apiDelete(`/api/settings/blocked/${id}`, token);
      setBlocked((prev) => prev.filter((u) => u.id !== id));
      toast.success('Account unblocked');
    } catch {
      toast.error('Could not unblock', 'Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const addMuted = async () => {
    const username = muteTarget.trim();
    if (!username || !token || loadError || busy) return;
    setBusy('mute');
    try {
      await apiPost('/api/settings/muted', { targetUsername: username }, token);
      setMuteTarget('');
      const res = await apiGet<{ muted: UserReference[] }>(
        '/api/settings/muted',
        token, { skipCache: true }
      );
      setMuted(res?.muted || []);
      toast.success('Account muted');
    } catch (err) {
      toast.error('Could not mute', (err as Error)?.message);
    } finally {
      setBusy(null);
    }
  };

  const unmute = async (id: string) => {
    if (!token || loadError || busy) return;
    setBusy(`unmute-${id}`);
    try {
      await apiDelete(`/api/settings/muted/${id}`, token);
      setMuted((prev) => prev.filter((u) => u.id !== id));
      toast.success('Account unmuted');
    } catch {
      toast.error('Could not unmute', 'Please try again.');
    } finally {
      setBusy(null);
    }
  };
return (
    <div className="space-y-8 pb-24">
      <PageHeader
        sticky
        bleed
        title="Privacy and safety"
        back="/settings"
      />

      <div className="-mt-2">
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          Control who can see your profile, reach you and interact with
          your content.
        </p>
      </div>

      {loading ? (
        <div className="space-y-4">
          <div className="skeleton h-40 w-full rounded-[var(--radius-md)]" />
          <div className="skeleton h-40 w-full rounded-[var(--radius-md)]" />
        </div>
      ) : (
        <div className="space-y-6">
          {/* ── Account privacy ── */}
          <SettingsGroup icon={Lock} title="Audience and interactions" description="Profile and audience">
            <SelectRow
              icon={Lock}
              title="Account privacy"
              value={privacy.privacyProfile}
              disabled={loadError || saving.includes('privacyProfile')}
              saved={savedKey === 'privacyProfile'}
              onSelect={(v) => updatePrivacy('privacyProfile', v)}
              options={[
                { value: 'public', label: 'Public', description: 'Anyone can see your profile and content.' },
                { value: 'private', label: 'Private', description: 'Only your followers can see your profile.' },
              ]}
            />
            <SelectRow
              icon={MessageSquare}
              title="Who can message me"
              value={privacy.privacyMessages}
              disabled={loadError || saving.includes('privacyMessages')}
              saved={savedKey === 'privacyMessages'}
              onSelect={(v) => updatePrivacy('privacyMessages', v)}
              options={[
                { value: 'everyone', label: 'Everyone', description: 'Anyone on VANTA can send you a message.' },
                { value: 'following', label: 'People I follow', description: 'Only accounts you follow can message you.' },
                { value: 'followers', label: 'People who follow me', description: 'Only your followers can send you a message.' },
                { value: 'noone', label: 'No one', description: 'Nobody can send you direct messages.' },
              ]}
            />
            <SelectRow
              icon={UserCheck}
              title="Who can follow me"
              value={privacy.privacyFollows}
              disabled={loadError || saving.includes('privacyFollows')}
              saved={savedKey === 'privacyFollows'}
              onSelect={(v) => updatePrivacy('privacyFollows', v)}
              options={[
                { value: 'everyone', label: 'Everyone', description: 'Any account can follow you.' },
                { value: 'followers', label: 'People I follow', description: 'Only accounts you follow can follow you.' },
                { value: 'noone', label: 'No one', description: 'Followers are disabled for your account.' },
              ]}
            />
          </SettingsGroup>

          <SettingsGroup title="Privacy and data">
            <SettingsLink href="/settings/privacy/audience" icon={Users} title="Audience, invitations and discoverability" description="Manage mentions, calls, stories, invites, presence and receipts" />
            <SettingsLink href="/settings/content" icon={Eye} title="Content you see" description="Media playback and data preferences" />
            <SettingsLink href="/privacy-center?tab=consent" icon={Lock} title="Data sharing and consent" description="Manage and review your consent preferences" />
          </SettingsGroup>
          {loadError && <p role="alert" className="text-sm text-red-400">Could not load privacy settings. Return and try again before making changes.</p>}

          {/* ── Presence ── */}
          <SettingsGroup icon={Users} title="Presence" description="How you appear to others">
            <ToggleRow
              icon={Eye}
              title="Public activity status"
              description="Allow online and last active visibility for everyone. For a narrower audience, open Audience settings."
              checked={privacy.onlineStatus !== undefined && privacy.lastSeen !== undefined ? privacy.onlineStatus === 'everyone' && privacy.lastSeen === 'everyone' : privacy.activityStatus}
              onChange={(v) => updatePrivacy('activityStatus', v)}
              disabled={loadError || saving.includes('activityStatus')}
              saved={savedKey === 'activityStatus'}
            />
            <ToggleRow
              icon={EyeOff}
              title="Public read receipts"
              description="Allow read receipts for everyone. Use Audience settings for follower-only receipts."
              checked={privacy.privacyReadReceipts !== undefined ? privacy.readReceipts && privacy.privacyReadReceipts === 'everyone' : privacy.readReceipts}
              onChange={(v) => updatePrivacy('readReceipts', v)}
              disabled={loadError || saving.includes('readReceipts')}
              saved={savedKey === 'readReceipts'}
            />
          </SettingsGroup>
{/* ── Blocked accounts ── */}
          <SettingsGroup
            icon={Ban}
            title="Blocked Accounts"
            description="People you've blocked can't see or contact you"
          >
            <div className="px-4 pt-3">
              <div className="flex gap-2">
                <input
                  value={blockTarget}
                  onChange={(e) => setBlockTarget(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addBlocked()}
                  placeholder="Enter username to block"
                  className="settings-input min-w-0 flex-1"
                  aria-label="Username to block"
                />
                <button
                  type="button"
                  onClick={addBlocked}
                  disabled={loadError || !!busy || !blockTarget.trim()}
                  className="btn-accent-ghost shrink-0 disabled:opacity-40"
                >
                  {busy === 'block' ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Ban size={14} aria-hidden="true" />
                  )}
                  Block
                </button>
              </div>
            </div>
            <div className="px-4 pb-3 pt-2">
              {blocked.length === 0 ? (
                <p className="px-1 py-2 text-xs text-[var(--text-secondary)]">
                  No blocked accounts.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {blocked.map((user) => (
                    <div
                      key={user.id}
                      className="flex items-center justify-between gap-3 min-h-14 px-2 py-2.5"
                    >
                      <span className="truncate text-sm text-[var(--text-primary)]">
                        @{user.username}
                      </span>
                      <button
                        type="button"
                        onClick={() => unblock(user.id)}
                        disabled={loadError || !!busy}
                        className="flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                      >
                        {busy === `unblock-${user.id}` ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <X size={12} aria-hidden="true" />
                        )}
                        Unblock
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </SettingsGroup>

          {/* ── Muted accounts ── */}
          <SettingsGroup
            icon={UserPlus}
            title="Muted Accounts"
            description="You'll stop seeing content from these accounts"
          >
            <div className="px-4 pt-3">
              <div className="flex gap-2">
                <input
                  value={muteTarget}
                  onChange={(e) => setMuteTarget(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addMuted()}
                  placeholder="Enter username to mute"
                  className="settings-input min-w-0 flex-1"
                  aria-label="Username to mute"
                />
                <button
                  type="button"
                  onClick={addMuted}
                  disabled={loadError || !!busy || !muteTarget.trim()}
                  className="btn-accent-ghost shrink-0 disabled:opacity-40"
                >
                  {busy === 'mute' ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <UserPlus size={14} aria-hidden="true" />
                  )}
                  Mute
                </button>
              </div>
            </div>
            <div className="px-4 pb-3 pt-2">
              {muted.length === 0 ? (
                <p className="px-1 py-2 text-xs text-[var(--text-secondary)]">
                  No muted accounts.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {muted.map((user) => (
                    <div
                      key={user.id}
                      className="flex items-center justify-between gap-3 min-h-14 px-2 py-2.5"
                    >
                      <span className="truncate text-sm text-[var(--text-primary)]">
                        @{user.username}
                      </span>
                      <button
                        type="button"
                        onClick={() => unmute(user.id)}
                        disabled={loadError || !!busy}
                        className="flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                      >
                        {busy === `unmute-${user.id}` ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <X size={12} aria-hidden="true" />
                        )}
                        Unmute
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </SettingsGroup>
        </div>
      )}
    </div>
  );
}