'use client';

import { blockSuspendedAction } from '@/lib/suspensionActions';

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   Notifications Settings â€” redesigned
   Logical groups, a single master control, short descriptions and
   quiet toggles. Changes save immediately with a subtle inline
   confirmation â€” no modals, no noise.
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

import { useEffect, useRef, useState } from 'react';
import {
  AtSign,
  BellRing,
  Heart,
  Info,
  Mail,
  MessageSquare,
  Radio,
  RefreshCw,
  UserPlus,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { useAuth } from '@/context/AuthContext';
import { apiGet, apiPost, apiPut } from '@/lib/apiClient';
import { usePush } from '@/context/PushContext';
import { useToast } from '@/components/ui/Toast';
import {
  SettingsGroup,
  SettingsLink,
  ToggleRow,
} from '@/components/settings/SettingsUI';

/* Backend persisted channels (existing /api/settings/notifications contract).
   Every category below is a real column on NotificationPreferences and is
   enforced by notificationService.shouldDeliver when events are created. */
interface BackendPrefs {
  pushAlerts: boolean;
  emailAlerts: boolean;
  chatAlerts: boolean;
  liveAlerts: boolean;
  likesAlerts: boolean;
  commentsAlerts: boolean;
  mentionsAlerts: boolean;
  followersAlerts: boolean;
  groupAlerts: boolean;
  channelAlerts: boolean;
  liveInteractionsAlerts: boolean;
  followingOnlySocialAlerts: boolean;
  chatRequestAlerts: boolean;
  muteSocialAlerts: boolean;
  birthdayAlerts: boolean;
  anniversaryAlerts: boolean;
}

const BACKEND_DEFAULTS: BackendPrefs = {
  pushAlerts: true,
  emailAlerts: true,
  chatAlerts: true,
  liveAlerts: true,
  likesAlerts: true,
  commentsAlerts: true,
  mentionsAlerts: true,
  followersAlerts: true,
  groupAlerts: true,
  channelAlerts: true,
  liveInteractionsAlerts: true,
  followingOnlySocialAlerts: false,
  chatRequestAlerts: true,
  muteSocialAlerts: false,
  birthdayAlerts: true,
  anniversaryAlerts: true,
};

type BackendKey = keyof BackendPrefs;

export default function NotificationSettingsPage() {
  const { token, user } = useAuth();
  const accountRef = useRef(user?.id);
  accountRef.current = user?.id;
  const toast = useToast();

  const [backend, setBackend] = useState<BackendPrefs>(BACKEND_DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const deviceActionLock = useRef(false);
  const testLock = useRef(false);
  const [testBusy, setTestBusy] = useState(false);
  const [savedKey, setSavedKey] = useState<string | null>(null);

  const pendingKeys = useRef(new Set<BackendKey>());
  const [saving, setSaving] = useState<BackendKey[]>([]);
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
    setLoading(true); setLoadError(false); setBackend(BACKEND_DEFAULTS);
    if (!token) { setLoading(false); setLoadError(true); return; }
    let cancel = false;
    const controller = new AbortController();
    apiGet<BackendPrefs>('/api/settings/notifications', token, { skipCache: true, signal: controller.signal })
      .then((data) => {
        if (cancel) return;
        setBackend({ ...BACKEND_DEFAULTS, ...(data || {}) });
      })
      .catch(() => {
        if (!cancel) setLoadError(true);
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true; controller.abort();
    };
  }, [token, revision]);

  /* Persist the requested field and use the server's confirmed value. */
  const toggleBackend = async (key: BackendKey, value: boolean) => {
    if (blockSuspendedAction()) return;
    const account = user?.id;
    if (!token || !account || loading || loadError || pendingKeys.current.has(key)) return;
    pendingKeys.current.add(key);
    setSaving((prev) => [...prev, key]);
    try {
      const result = await apiPut<{ preferences: BackendPrefs }>('/api/settings/notifications', { [key]: value }, token);
      if (accountRef.current !== account) return;
      const confirmed = result.preferences?.[key];
      if (typeof confirmed !== 'boolean' || confirmed !== value) throw new Error('Preference not confirmed');
      setBackend((prev) => ({ ...prev, [key]: confirmed }));
      flagSaved(key);
    } catch {
      if (accountRef.current === account) {
        toast.error('Could not save', 'Please try again.');
        setRevision(current => current + 1);
      }
    } finally {
      pendingKeys.current.delete(key);
      setSaving((prev) => prev.filter((item) => item !== key));
    }
  };

  const paused = !backend.pushAlerts;
// OS-level push for THIS device (Web Push subscription registration).
  const push = usePush();
  const pushOnThisDevice = push.status === 'enabled' && push.permission === 'granted' && Boolean(push.deviceId);
  const nativeAndroid = typeof navigator !== 'undefined' && /VANTAAndroid/i.test(navigator.userAgent);
  const pushDescription =
    push.busy ? 'Checking this device…' : push.status === 'disabled' ? 'Notifications are turned off on this device.' : push.status === 'unsupported' || !push.supported
      ? (typeof navigator !== 'undefined' && /VANTAAndroid/i.test(navigator.userAgent)
          ? "Native notification registration is not available in this session. Check Android notification permission and reopen the app."
          : "OS notifications aren't available in this browser context. Try a supported browser or the VANTA Android app.")
      : push.status === 'unconfigured'
        ? (nativeAndroid ? 'Android push is not configured on the VANTA server yet.' : 'Web push is not configured on the VANTA server yet.')
        : push.status === 'network-error'
          ? "We couldn't reach the VANTA server to check notifications. Check your connection and try again."
          : push.status === 'permission-denied'
            ? (nativeAndroid ? 'Android notifications are blocked. Tap to open Android notification settings.' : 'Notifications are blocked in your browser settings. Enable them, then tap to retry.')
            : push.status === 'permission-pending'
              ? (nativeAndroid ? 'Tap to allow Android notifications on this device. Registration completes after permission is granted.' : 'Tap to allow notifications on this browser.')
              : push.status === 'enabled'
                ? 'This device receives notifications even when VANTA is closed or locked.'
                : 'Push status unknown — tap to re-check.';
  const changeDevicePush = async (action: 'enable' | 'disable' | 'refresh') => {
    if (deviceActionLock.current || push.busy) return;
    deviceActionLock.current = true;
    try {
      const result = await (action === 'enable' ? push.enablePush() : action === 'disable' ? push.disablePush() : push.refresh());
      if (!result.ok && !['permission-denied', 'permission-pending', 'native-state-pending', 'native-permission-requested', 'native-token-pending', 'in-flight', 'state-changed'].includes(result.reason || '')) {
        toast.error('Could not update device notifications', 'Check your connection and try again.');
      }
      // The persisted toggle and inline description are the sole success
      // confirmation. Passive refreshes never produce a second success toast.
    } finally {
      deviceActionLock.current = false;
    }
  };
  const testNotification = async () => {
    if (!token || !push.deviceId || !pushOnThisDevice || paused || loadError || testLock.current) return;
    testLock.current = true; setTestBusy(true);
    try {
      await apiPost(`/api/push/devices/${encodeURIComponent(push.deviceId)}/test`, {}, token, undefined, { noRetry: true });
      toast.success('Test notification sent', 'Check your Android notification panel.');
    } catch {
      toast.error('Could not send test notification', 'Check device permissions and server configuration.');
    } finally {
      testLock.current = false; setTestBusy(false);
    }
  };
  const showPushRetry = push.status === 'network-error' || push.status === 'permission-denied' || push.status === 'error' || push.status === 'unconfigured';

  return (
    <div className="space-y-8 pb-24">
      <PageHeader
        sticky
        bleed
        title="Notifications"
        back="/settings"
      />

      {/* Intro */}
      <div className="-mt-2">
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          Choose what you want to be notified about. Changes save
          automatically.
        </p>
      </div>
{loading ? (
        <div className="space-y-4">
          <div className="skeleton h-24 w-full rounded-[var(--radius-md)]" />
          <div className="skeleton h-52 w-full rounded-[var(--radius-md)]" />
          <div className="skeleton h-44 w-full rounded-[var(--radius-md)]" />
        </div>
      ) : (
        <div className="space-y-6">
          {/* â”€â”€ Push Notifications â€” master control â”€â”€ */}
          <SettingsGroup
            icon={BellRing}
            title="Push Notifications"
            description="Delivery channels"
          >
            <ToggleRow
              icon={BellRing}
              title="Social and general alerts"
              description="Controls device push delivery and new social/general activity notifications. Chat and live in-app preferences are separate."
              checked={backend.pushAlerts}
              onChange={(v) => toggleBackend('pushAlerts', v)}
              disabled={loadError || saving.includes('pushAlerts')}
              saved={savedKey === 'pushAlerts'}
            />
            {paused && (
              <div className="flex items-center gap-2.5 bg-[var(--settings-accent-softer)] px-4 py-3">
                <Info size={13} className="shrink-0 text-[var(--settings-accent-text)]" aria-hidden="true" />
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  Device push is paused for this account, including chat and live push. Their in-app categories have separate controls.
                </p>
              </div>
            )}
            <ToggleRow
              icon={BellRing}
              title="This device"
              description={pushDescription}
              checked={pushOnThisDevice}
              disabled={push.busy || push.status === 'unconfigured' || push.status === 'unsupported'}
              onChange={(enabled) => {
                void changeDevicePush(enabled ? 'enable' : 'disable');
              }}
            />
            {nativeAndroid && pushOnThisDevice && <div className="px-4 pb-3">
              <button type="button" disabled={testBusy || paused || loadError} onClick={() => void testNotification()}
                className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-primary)] disabled:opacity-50">
                <BellRing size={14} aria-hidden="true" /> {testBusy ? 'Sending…' : 'Send test notification'}
              </button>
            </div>}
            {showPushRetry && (
              <div className="px-4 pb-3">
                <button
                  type="button"
                  disabled={push.busy}
                  onClick={() => void changeDevicePush(push.status === 'permission-denied' ? 'enable' : 'refresh')}
                  className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--surface-hover)]"
                >
                  <RefreshCw size={13} aria-hidden="true" /> Try again
                </button>
              </div>
            )}
            <ToggleRow
              icon={Mail}
              title="Email Notifications"
              description="Save your email notification preference. Security and transactional emails are separate."
              checked={backend.emailAlerts}
              onChange={(v) => toggleBackend('emailAlerts', v)}
              disabled={loadError || saving.includes('emailAlerts')}
              saved={savedKey === 'emailAlerts'}
            />
          </SettingsGroup>

          {/* â”€â”€ Social Activity â”€â”€ */}
          <SettingsGroup title="Celebrations" description="Private cards and reminders follow your last active device's time zone. Device push remains controlled by your push preference.">
            <ToggleRow icon={BellRing} title="Birthday cards and reminders" description="Private countdowns and birthday wishes from VANTA." checked={backend.birthdayAlerts} onChange={v => toggleBackend('birthdayAlerts', v)} disabled={loadError || saving.includes('birthdayAlerts')} saved={savedKey === 'birthdayAlerts'} />
            <ToggleRow icon={BellRing} title="VANTA anniversaries" description="Celebrate another year with VANTA." checked={backend.anniversaryAlerts} onChange={v => toggleBackend('anniversaryAlerts', v)} disabled={loadError || saving.includes('anniversaryAlerts')} saved={savedKey === 'anniversaryAlerts'} />
          </SettingsGroup>
          <SettingsGroup title="Filters" description="Control new social notifications">
            <ToggleRow icon={UserPlus} title="Only accounts you follow" description="Only receive new likes, comments, mentions and follower notifications from accounts you follow. Does not affect chats, payments or security alerts."
              checked={backend.followingOnlySocialAlerts}
              onChange={(value) => toggleBackend('followingOnlySocialAlerts', value)}
              disabled={loadError || saving.includes('followingOnlySocialAlerts')}
              saved={savedKey === 'followingOnlySocialAlerts'} />
            <ToggleRow icon={UserPlus} title="Mute social alerts from muted accounts" description="Suppress new likes, follows, comments and mentions from muted accounts. Chats and financial alerts are unaffected." checked={backend.muteSocialAlerts} disabled={loadError || saving.includes('muteSocialAlerts')} onChange={value => void toggleBackend('muteSocialAlerts',value)} />
            <SettingsLink href="/settings/privacy" title="Mute and block accounts" description="Manage accounts you have muted or blocked" />
          </SettingsGroup>
          <SettingsGroup
            icon={Heart}
            title="Social Activity"
            description="Be part of the conversation"
          >
            <ToggleRow
              icon={Heart}
              title="Likes & Reactions"
              description="When someone likes or reacts to your content."
              checked={backend.likesAlerts}
              onChange={(v) => toggleBackend('likesAlerts', v)}
              disabled={paused || loadError || saving.includes('likesAlerts')}
              saved={savedKey === 'likesAlerts'}
            />
            <ToggleRow
              icon={MessageSquare}
              title="Comments"
              description="When someone comments on your posts."
              checked={backend.commentsAlerts}
              onChange={(v) => toggleBackend('commentsAlerts', v)}
              disabled={paused || loadError || saving.includes('commentsAlerts')}
              saved={savedKey === 'commentsAlerts'}
            />
            <ToggleRow
              icon={AtSign}
              title="Mentions"
              description="When someone mentions you."
              checked={backend.mentionsAlerts}
              onChange={(v) => toggleBackend('mentionsAlerts', v)}
              disabled={paused || loadError || saving.includes('mentionsAlerts')}
              saved={savedKey === 'mentionsAlerts'}
            />
            <ToggleRow
              icon={UserPlus}
              title="New Followers"
              description="When someone follows you."
              checked={backend.followersAlerts}
              onChange={(v) => toggleBackend('followersAlerts', v)}
              disabled={paused || loadError || saving.includes('followersAlerts')}
              saved={savedKey === 'followersAlerts'}
            />
          </SettingsGroup>
{/* â”€â”€ Messages â”€â”€ */}
          <SettingsGroup
            icon={MessageSquare}
            title="Messages"
            description="Direct chats and group spaces"
          >
            <ToggleRow
              icon={MessageSquare}
              title="New Messages"
              description="When someone sends you a message."
              checked={backend.chatAlerts}
              onChange={(v) => toggleBackend('chatAlerts', v)}
              disabled={loadError || saving.includes('chatAlerts')}
              saved={savedKey === 'chatAlerts'}
            />
            <ToggleRow icon={MessageSquare} title="Message request alerts" description="Notify me about new contact requests and acceptances." checked={backend.chatRequestAlerts} disabled={!backend.chatAlerts || loadError || saving.includes('chatRequestAlerts')} onChange={value => void toggleBackend('chatRequestAlerts',value)} />
            <ToggleRow
              icon={UserPlus}
              title="Group Messages"
              description="Notifications from groups you're a member of."
              checked={backend.groupAlerts}
              onChange={(v) => toggleBackend('groupAlerts', v)}
              disabled={!backend.chatAlerts || loadError || saving.includes('groupAlerts')}
              saved={savedKey === 'groupAlerts'}
            />
            <ToggleRow
              icon={Radio}
              title="Channel Updates"
              description="Notifications from channels you follow."
              checked={backend.channelAlerts}
              onChange={(v) => toggleBackend('channelAlerts', v)}
              disabled={!backend.chatAlerts || loadError || saving.includes('channelAlerts')}
              saved={savedKey === 'channelAlerts'}
            />
          </SettingsGroup>

          {/* â”€â”€ Live â”€â”€ */}
          <SettingsGroup icon={Radio} title="Live" description="Streaming moments">
            <ToggleRow
              icon={Radio}
              title="Live Notifications"
              description="When creators you follow go live."
              checked={backend.liveAlerts}
              onChange={(v) => toggleBackend('liveAlerts', v)}
              disabled={loadError || saving.includes('liveAlerts')}
              saved={savedKey === 'liveAlerts'}
            />
            <ToggleRow
              icon={BellRing}
              title="Live Interactions"
              description="Important interactions involving your live streams."
              checked={backend.liveInteractionsAlerts}
              onChange={(v) => toggleBackend('liveInteractionsAlerts', v)}
              disabled={!backend.liveAlerts || loadError || saving.includes('liveInteractionsAlerts')}
              saved={savedKey === 'liveInteractionsAlerts'}
            />
          </SettingsGroup>
        </div>
      )}

      {loadError && (
        <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          Could not load your notification settings. <button type="button" onClick={() => setRevision(value => value + 1)} className="ml-1 font-semibold underline">Try again</button>
        </div>
      )}
    </div>
  );
}



