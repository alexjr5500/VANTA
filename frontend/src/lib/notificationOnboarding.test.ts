import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  hasSeenNotificationOnboarding, notificationPresetPreferences, preferencesConfirmed,
  rememberNotificationOnboarding, shouldOfferNotificationOnboarding,
} from './notificationOnboarding';

afterEach(() => vi.unstubAllGlobals());

const eligible = { authenticated: true, active: true, eligible: true, pathname: '/reels',
  nativePrompt: true, permission: 'default', status: 'permission-pending', seen: false };

describe('notification onboarding', () => {
  it('offers only after authentication, on a feed route, with an updated APK and unrequested permission', () => {
    expect(shouldOfferNotificationOnboarding(eligible)).toBe(true);
    expect(shouldOfferNotificationOnboarding({ ...eligible, pathname: '/home' })).toBe(true);
    for (const patch of [
      { pathname: '/login' }, { pathname: '/register' }, { pathname: '/chat' },
      { pathname: '/account/age-eligibility' }, { authenticated: false },
      { active: false }, { eligible: false }, { nativePrompt: false }, { permission: 'granted' },
      { permission: 'denied' }, { status: 'disabled' }, { seen: true },
    ]) expect(shouldOfferNotificationOnboarding({ ...eligible, ...patch })).toBe(false);
  });

  it('maps both presets to existing account preferences, without changing email or mute filters', () => {
    const all = notificationPresetPreferences('all');
    const important = notificationPresetPreferences('important');
    expect(Object.values(all).every(Boolean)).toBe(true);
    expect(important).toMatchObject({ pushAlerts: true, chatAlerts: true, chatRequestAlerts: true,
      mentionsAlerts: true, likesAlerts: false, followersAlerts: false, commentsAlerts: false,
      groupAlerts: false, channelAlerts: false, liveAlerts: false, liveInteractionsAlerts: false,
      birthdayAlerts: false, anniversaryAlerts: false });
    expect(important).not.toHaveProperty('emailAlerts');
    expect(important).not.toHaveProperty('muteSocialAlerts');
    expect(important).not.toHaveProperty('followingOnlySocialAlerts');
    expect(preferencesConfirmed(important, important)).toBe(true);
    expect(preferencesConfirmed(important, { ...important, likesAlerts: true })).toBe(false);
    expect(preferencesConfirmed(important, undefined)).toBe(false);
  });

  it('remembers skip or completion per account, and avoids loops when storage fails', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
    expect(hasSeenNotificationOnboarding('a')).toBe(false);
    rememberNotificationOnboarding('a', 'skipped');
    expect(hasSeenNotificationOnboarding('a')).toBe(true);
    expect(hasSeenNotificationOnboarding('b')).toBe(false);
    rememberNotificationOnboarding('b', 'important');
    expect(hasSeenNotificationOnboarding('b')).toBe(true);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('unavailable'); } });
    expect(hasSeenNotificationOnboarding('c')).toBe(true);
  });

  it('keeps Android startup passive and the explicit permission bridge nonce-gated', () => {
    const activity = readFileSync(resolve(process.cwd(), '../android/app/src/main/java/com/vanta/app/MainActivity.kt'), 'utf8');
    const startup = activity.slice(activity.indexOf('override fun onCreate('), activity.indexOf('private var liveAppForeground'));
    expect(startup).not.toContain('requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS)');
    expect(activity).toContain('fun requestNotificationPermission(nonce: String?): Boolean');
    expect(activity).toContain('nonce != nativeSettingsNonce || !galleryPageTrusted');
    expect(activity).toContain('requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATION_PERMISSION_REQUEST)');
    expect(activity).toContain('if (notificationPermissionInFlight) return "default"');
    expect(activity).toContain('notificationPermissionInFlight = false\n                publishNativeFcmToken()');
    const push = readFileSync(resolve(process.cwd(), 'src/context/PushContext.tsx'), 'utf8');
    expect(push).toContain("if (intent === 'enable')");
    expect(push).toContain('requestNotificationPermission?.(nonce)');
    expect(push).toContain("reason: 'native-permission-requested'");
    expect(push).toContain("latest.current.native.permission !== 'granted'");
    const screen = readFileSync(resolve(process.cwd(), 'src/components/notifications/NotificationOnboarding.tsx'), 'utf8');
    const permissionBranch = screen.slice(screen.indexOf("if (registration.reason === 'native-permission-requested')"), screen.indexOf("} else if (registration.ok"));
    expect(permissionBranch).toContain('setAwaitingPermission(true)');
    expect(permissionBranch).not.toContain('complete(choice)');
    expect(screen).toContain("push.permission === 'granted' || push.permission === 'denied'");
    expect(screen).toContain('Waiting for Android…');
    expect(screen).toContain('disabled={saving || (awaitingPermission && !permissionTimedOut)}');
  });
});
