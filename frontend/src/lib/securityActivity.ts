export interface AccountSession {
  id: string;
  userAgent?: string | null;
  ipAddress?: string | null;
  createdAt: string;
  lastActiveAt?: string | null;
  expiresAt?: string | null;
  isCurrent: boolean;
}
export interface SecurityActivity {
  id: string;
  action: string;
  createdAt: string;
  userAgent?: string | null;
  ipAddress?: string | null;
}

export function describeDevice(ua?: string | null): string {
  if (!ua) return 'Unknown device';
  if (/VANTAAndroid/i.test(ua)) return 'VANTA app on Android';
  const browser = /Edg(?:A|iOS)?\//i.test(ua) ? 'Microsoft Edge'
    : /OPR\//i.test(ua) ? 'Opera'
    : /Firefox\/|FxiOS\//i.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//i.test(ua) ? 'Chrome'
    : /Safari\//i.test(ua) ? 'Safari' : 'Browser';
  const platform = /Android/i.test(ua) ? 'Android'
    : /iPad/i.test(ua) ? 'iPad'
    : /iPhone|iPod/i.test(ua) ? 'iPhone'
    : /Windows/i.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/i.test(ua) ? 'Mac'
    : /Linux/i.test(ua) ? 'Linux' : 'unknown device';
  return browser + ' on ' + platform;
}

export const isMobileDevice = (ua?: string | null) => /Android|iPhone|iPad|iPod|Mobile/i.test(ua || '');

export function displayNetwork(ip?: string | null): string {
  const value = ip?.trim().replace(/^::ffff:/i, '') || '';
  if (!value || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|127\.|169\.254\.|0\.)/.test(value)
    || /^(::1?$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i.test(value)) return 'Network address unavailable';
  if (!/^[0-9a-f:.]+$/i.test(value)) return 'Network address unavailable';
  return value;
}

export const isLoginActivity = (action: string) =>
  /^(LOGIN|LOGOUT|SESSION_CREATED|SESSION_REVOKED|REMEMBER_ME_SESSION_CREATED|OAUTH_LOGIN|OAUTH_ACCOUNT_LINKED|OAUTH_ACCOUNT_UNLINKED|TRUSTED_DEVICE_REMOVED|SESSION_REMOVED_OLDEST|PASSWORD_CHANGED|PASSWORD_RESET|TWO_FACTOR_ENABLED|TWO_FACTOR_DISABLED|2FA_ENABLED|2FA_DISABLED|REFRESH_TOKEN_REUSE_DETECTED)(_|$)/i.test(action);

export function describeActivity(action: string): string {
  const key = action.toUpperCase();
  const labels: Record<string, string> = {
    LOGIN: 'Signed in', LOGIN_SUCCESS: 'Signed in', LOGIN_FAILED: 'Failed sign-in attempt',
    LOGIN_BLOCKED_LOCKED: 'Sign-in blocked', LOGIN_SUSPENDED_SESSION: 'Sign-in restricted',
    LOGIN_2FA_SUCCESS: 'Signed in with two-factor authentication',
    LOGOUT: 'Signed out', LOGOUT_ALL_DEVICES: 'Signed out of all devices',
    SESSION_CREATED: 'New session started', REMEMBER_ME_SESSION_CREATED: 'New remembered session started',
    SESSION_REVOKED: 'Session ended', SESSION_REVOKED_OTHERS: 'Other sessions ended',
    SESSION_REMOVED_OLDEST: 'Older session ended automatically',
    OAUTH_ACCOUNT_LINKED: 'External sign-in account connected', OAUTH_ACCOUNT_UNLINKED: 'External sign-in account disconnected',
    TRUSTED_DEVICE_REMOVED: 'Trusted device removed', PASSWORD_CHANGED: 'Password changed',
    PASSWORD_RESET: 'Password reset', PASSWORD_RESET_REQUESTED: 'Password reset requested',
    '2FA_ENABLED': 'Two-factor authentication enabled', '2FA_DISABLED': 'Two-factor authentication disabled',
    TWO_FACTOR_ENABLED: 'Two-factor authentication enabled', TWO_FACTOR_DISABLED: 'Two-factor authentication disabled',
    REFRESH_TOKEN_REUSE_DETECTED: 'Suspicious session activity blocked',
  };
  return labels[key] || (key.startsWith('OAUTH_LOGIN') ? 'External sign-in activity' : 'Account security event');
}
export function securityDate(value?: string | null): string {
  if (!value) return 'Time unavailable';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}
