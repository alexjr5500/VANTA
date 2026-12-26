'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { BellRing, Heart, MessageCircle, UserPlus, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { usePush } from '@/context/PushContext';
import { apiPut } from '@/lib/apiClient';
import VantaLogo from '@/components/ui/VantaLogo';
import {
  hasSeenNotificationOnboarding, notificationPresetPreferences, preferencesConfirmed,
  rememberNotificationOnboarding, shouldOfferNotificationOnboarding, type NotificationPreset,
} from '@/lib/notificationOnboarding';
import './notification-onboarding.css';

export default function NotificationOnboarding() {
  const { user, token, isLoading } = useAuth();
  const push = usePush();
  const pathname = usePathname();
  // Never overlay auth, deep links, account recovery, chat or payment flows.
  if (!user?.id || !token || isLoading || user.status !== 'ACTIVE' ||
      user.ageEligibility !== 'adult' ||
      (pathname !== '/home' && pathname !== '/reels')) return null;
  return <AccountNotificationOnboarding key={user.id} accountId={user.id} token={token} push={push} pathname={pathname} />;
}

function AccountNotificationOnboarding({ accountId, token, push, pathname }: {
  accountId: string;
  token: string;
  push: ReturnType<typeof usePush>;
  pathname: string;
}) {
  const [offered, setOffered] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [choice, setChoice] = useState<NotificationPreset>('all');
  const [saving, setSaving] = useState(false);
  const [awaitingPermission, setAwaitingPermission] = useState(false);
  const [permissionTimedOut, setPermissionTimedOut] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const mounted = useRef(false);
  const latest = useRef({ push, token });
  latest.current = { push, token };
  const visible = offered && !dismissed;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (shouldOfferNotificationOnboarding({
      authenticated: true, active: true, eligible: true, pathname,
      nativePrompt: push.nativePermissionPromptAvailable, permission: push.permission,
      status: push.status, seen: hasSeenNotificationOnboarding(accountId),
    })) setOffered(true);
  }, [accountId, pathname, push.nativePermissionPromptAvailable, push.permission, push.status]);

  useEffect(() => {
    if (!visible || !dialog.current) return;
    const element = dialog.current;
    if (!element.open) element.showModal();
    return () => { if (element.open) element.close(); };
  }, [visible]);

  const complete = (selection: NotificationPreset | 'skipped') => {
    rememberNotificationOnboarding(accountId, selection);
    setAwaitingPermission(false);
    setDismissed(true);
  };

  // The bridge acknowledgement means the request was queued, not answered.
  // Keep this screen underneath Android's system dialog until an OS decision.
  useEffect(() => {
    if (!awaitingPermission) return;
    if (push.permission === 'granted' || push.permission === 'denied') {
      rememberNotificationOnboarding(accountId, choice);
      lock.current = false;
      setAwaitingPermission(false);
      setDismissed(true);
      return;
    }
    // A failed bridge must not leave the onboarding permanently locked.
    // Do not auto-dismiss or re-request while the system dialog could be open.
    const timeout = window.setTimeout(() => {
      lock.current = false;
      setPermissionTimedOut(true);
      setError('If Android did not ask for permission, choose Not now. You can enable notifications later in Settings.');
    }, 60000);
    return () => window.clearTimeout(timeout);
  }, [accountId, awaitingPermission, choice, push.permission]);

  const skip = () => { if (!lock.current) complete('skipped'); };

  const next = async () => {
    if (lock.current || push.busy) return;
    lock.current = true;
    setSaving(true);
    setError('');
    let waitingForAndroid = false;
    try {
      // Apply the preset before registering this device so important-only
      // accounts do not receive a brief window of unwanted social push.
      const expected = notificationPresetPreferences(choice);
      const result = await apiPut<{ preferences: Record<string, unknown> }>(
        '/api/settings/notifications', expected, latest.current.token,
      );
      if (!mounted.current) return;
      if (!preferencesConfirmed(expected, result.preferences)) throw new Error('Preferences not confirmed');
      const registration = await latest.current.push.enablePush();
      if (!mounted.current) return;
      // An issued Android permission request isn't a successful registration.
      // Settings continue to show the actual permission/device state.
      if (registration.reason === 'native-permission-requested') {
        waitingForAndroid = true;
        setPermissionTimedOut(false);
        setAwaitingPermission(true);
      } else if (registration.ok || registration.reason === 'native-token-pending') {
        complete(choice);
      } else if (registration.reason === 'permission-denied') {
        complete(choice);
      } else {
        setError('Your preferences are saved, but notifications could not be enabled. Try again or choose Not now.');
      }
    } catch {
      if (mounted.current) setError('We could not save your preferences. Please try again or choose Not now.');
    } finally {
      if (!waitingForAndroid) lock.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  if (!visible) return null;
  return (
    <dialog ref={dialog} className="vanta-notification-onboarding" aria-labelledby="notification-onboarding-heading"
      onCancel={event => { event.preventDefault(); skip(); }}>
      <div className="vanta-notification-onboarding-inner">
        <header className="vanta-notification-onboarding-heading">
          <VantaLogo size={48} />
          <h1 id="notification-onboarding-heading">Never miss a moment</h1>
          <p>Stay connected to the people and conversations that matter to you.</p>
        </header>

        <div className="vanta-notification-preview" aria-hidden="true">
          <div className="vanta-notification-preview-card vanta-notification-preview-back">
            <span className="vanta-notification-preview-icon"><Heart size={21} /></span>
            <div><strong>Someone liked your post</strong><small>Just now</small></div>
          </div>
          <div className="vanta-notification-preview-card vanta-notification-preview-middle">
            <span className="vanta-notification-preview-icon"><MessageCircle size={21} /></span>
            <div><strong>New message</strong><small>You've got a message waiting.</small></div>
          </div>
          <div className="vanta-notification-preview-card vanta-notification-preview-front">
            <span className="vanta-notification-preview-icon"><UserPlus size={22} /></span>
            <div><small>VANTA · now</small><strong>Alex started following you.</strong></div>
          </div>
        </div>

        <fieldset className="vanta-notification-onboarding-choices" disabled={saving || awaitingPermission}>
          <legend>Choose your notifications</legend>
          <label className="vanta-notification-choice">
            <span className="vanta-notification-choice-icon"><BellRing size={21} aria-hidden="true" /></span>
            <span><strong>All notifications</strong><small>Messages, follows, post activity and other updates.</small></span>
            <input type="radio" name="notification-preset" value="all" checked={choice === 'all'} onChange={() => setChoice('all')} />
          </label>
          <label className="vanta-notification-choice">
            <span className="vanta-notification-choice-icon"><ShieldCheck size={21} aria-hidden="true" /></span>
            <span><strong>Only important</strong><small>Direct messages, mentions and essential alerts. Other categories are paused.</small></span>
            <input type="radio" name="notification-preset" value="important" checked={choice === 'important'} onChange={() => setChoice('important')} />
          </label>
        </fieldset>

        <footer className="vanta-notification-onboarding-actions">
          <p>Android will ask for permission next. You can change your preferences in Settings anytime.</p>
          {error && <p role="alert" className="vanta-notification-onboarding-error">{error}</p>}
          <button type="button" className="vanta-notification-onboarding-next" disabled={saving || awaitingPermission || push.busy} onClick={() => void next()}>
            {awaitingPermission ? 'Waiting for Android…' : saving ? 'Saving…' : 'Next'}
          </button>
          <button type="button" className="vanta-notification-onboarding-skip" disabled={saving || (awaitingPermission && !permissionTimedOut)} onClick={skip}>Not now</button>
        </footer>
      </div>
    </dialog>
  );
}
