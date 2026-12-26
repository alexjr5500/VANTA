export type NotificationPreset = 'all' | 'important';

// These are the existing account-level settings, not a second notification
// system. Preserve email, mute/following filters, and unrelated preferences.
export function notificationPresetPreferences(preset: NotificationPreset) {
  const all = preset === 'all';
  return {
    pushAlerts: true,
    chatAlerts: true,
    chatRequestAlerts: true,
    mentionsAlerts: true,
    likesAlerts: all,
    commentsAlerts: all,
    followersAlerts: all,
    groupAlerts: all,
    channelAlerts: all,
    liveAlerts: all,
    liveInteractionsAlerts: all,
    birthdayAlerts: all,
    anniversaryAlerts: all,
  };
}

export function preferencesConfirmed(expected: Record<string, boolean>, actual?: Record<string, unknown>): boolean {
  return Boolean(actual && Object.entries(expected).every(([key, value]) => actual[key] === value));
}

export const notificationOnboardingKey = (userId: string) => 'vanta_notification_onboarding_v1:' + userId;

export function hasSeenNotificationOnboarding(userId: string): boolean {
  try {
    return localStorage.getItem(notificationOnboardingKey(userId)) !== null;
  } catch {
    // Do not repeatedly interrupt someone whose device cannot remember a choice.
    return true;
  }
}

export function rememberNotificationOnboarding(userId: string, choice: NotificationPreset | 'skipped'): void {
  try { localStorage.setItem(notificationOnboardingKey(userId), choice); } catch { /* session still dismisses */ }
}

export function shouldOfferNotificationOnboarding(input: {
  authenticated: boolean;
  active: boolean;
  eligible: boolean;
  pathname: string | null;
  nativePrompt: boolean;
  permission: string;
  status: string;
  seen: boolean;
}): boolean {
  return input.authenticated && input.active && input.eligible &&
    (input.pathname === '/home' || input.pathname === '/reels') &&
    input.nativePrompt && input.permission === 'default' &&
    input.status === 'permission-pending' && !input.seen;
}
