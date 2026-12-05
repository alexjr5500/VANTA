// ============================================================================
// VANTA ACCOUNT-STATUS SECURITY
// ----------------------------------------------------------------------------
// Single source of truth for how account moderation states (ACTIVE,
// SUSPENDED, BANNED, DEACTIVATED, LOCKED) translate into HTTP responses and
// what a restricted account is still allowed to do.
//
// Machine-readable `code` values let the frontend route suspended users to the
// dedicated suspended screen and banned users to the banned/appeal screen
// instead of a generic error — while the backend remains the enforcement
// point for every protected mutation.
// ============================================================================
import jwt from 'jsonwebtoken';
import { config } from './config';

/** Machine-readable account-status error codes returned with HTTP 403. */
export const ACCOUNT_STATUS_CODES = {
  ACTIVE: 'ACCOUNT_ACTIVE',
  SUSPENDED: 'ACCOUNT_SUSPENDED',
  BANNED: 'ACCOUNT_BANNED',
  DEACTIVATED: 'ACCOUNT_DEACTIVATED',
  LOCKED: 'ACCOUNT_LOCKED',
} as const;

export type AccountStatusCode =
  (typeof ACCOUNT_STATUS_CODES)[keyof typeof ACCOUNT_STATUS_CODES];

export interface AccountStatusErrorBody {
  status: number;
  error: string;
  code: AccountStatusCode | string;
}

const STATUS_ERROR_BODIES: Record<string, AccountStatusErrorBody> = {
  SUSPENDED: { status: 403, error: 'Account suspended', code: 'ACCOUNT_SUSPENDED' },
  BANNED: { status: 403, error: 'Account banned', code: 'ACCOUNT_BANNED' },
  DEACTIVATED: { status: 403, error: 'Account deactivated', code: 'ACCOUNT_DEACTIVATED' },
  SCHEDULED_FOR_DELETION: { status: 403, error: 'Account scheduled for deletion', code: 'ACCOUNT_DEACTIVATED' },
  LOCKED: { status: 423, error: 'Account locked', code: 'ACCOUNT_LOCKED' },
};

/** HTTP status + error + machine-readable code for a restricted account. */
/** True for account states that may only enter the recovery allowlist. */
export function isDeactivatedAccountStatus(status: string): boolean {
  return status === 'DEACTIVATED' || status === 'SCHEDULED_FOR_DELETION';
}

export function accountStatusError(status: string): AccountStatusErrorBody {
  return STATUS_ERROR_BODIES[status] || {
    status: 403,
    error: 'Account restricted',
    code: 'ACCOUNT_STATUS_RESTRICTED',
  };
}

// ----------------------------------------------------------------------------
// Suspended-account restricted allowlist
// ----------------------------------------------------------------------------
// A suspended account keeps a valid session so it can sign in, read the
// suspension notice, submit/track an appeal, sign out and browse approved resources.
// Every other authenticated endpoint (posts, likes, comments, messages,
// follows, profile edits, admin, ...) is denied with 403 ACCOUNT_SUSPENDED,
// so restrictions cannot be bypassed by calling the API directly.
//
// Entries are `METHOD pathname` pairs. Pathnames are matched against the
// absolute request path (query string stripped), exactly.
// ----------------------------------------------------------------------------
const SUSPENDED_ALLOWED_ROUTES: readonly string[] = [
  // Session/account introspection + sign-out
  'GET /api/auth/me',
  'POST /api/auth/logout',
  // Read-only own profile (suspended screen / own profile may render, never write)
  // Appeal submission + status (restricted scope, no admin data)
  'POST /api/appeals',
  'GET /api/appeals/mine',
  'GET /api/appeals/account',
];

/** Strip query string + hash from an absolute request URL/path. */
function normalizeRequestPath(path: string): string {
  const withoutQuery = path.split('?')[0].split('#')[0];
  return withoutQuery.length > 1 && withoutQuery.endsWith('/')
    ? withoutQuery.slice(0, -1)
    : withoutQuery;
}

/**
 * True when a SUSPENDED account may perform this exact request. Deny by
 * default: anything not explicitly allowlisted is a restricted mutation or
 * protected resource and must be rejected.
 */
// ----------------------------------------------------------------------------
// Deactivated-account recovery allowlist
// ----------------------------------------------------------------------------
// Deactivation intentionally blocks normal application use, but must not
// strand an authenticated owner outside the recovery endpoints. Keep this
// allowlist separate from the suspended-account routes and deny by default.
// ----------------------------------------------------------------------------
const DEACTIVATED_ALLOWED_ROUTES: readonly string[] = [
  'GET /api/auth/me',
  'POST /api/auth/logout',
  'GET /api/compliance/account/deactivation-status',
  'POST /api/compliance/account/cancel-deletion',
  'POST /api/compliance/account/recover',
];

export function isDeactivatedAllowedRequest(method: string, path: string): boolean {
  const normalizedMethod = (method || 'GET').toUpperCase();
  const normalizedPath = normalizeRequestPath(path);
  return DEACTIVATED_ALLOWED_ROUTES.some((route) => {
    const [routeMethod, routePath] = route.split(' ');
    return routeMethod === normalizedMethod && normalizedPath === routePath;
  });
}

// Only audited browsing endpoints are admitted. Never allow all GET requests:
 // some GET handlers issue credentials or perform privileged operations.
const SUSPENDED_BROWSE_PATHS: readonly RegExp[] = [
  /^\/api\/feed(?:\/(?:home|trending|explore|saved|followers|following))?$/,
  /^\/api\/feed\/[A-Za-z0-9_-]+(?:\/comments(?:\/[A-Za-z0-9_-]+\/replies)?)?$/,
  /^\/api\/reels(?:\/[A-Za-z0-9_-]+(?:\/comments)?)?$/,
  /^\/api\/search(?:\/(?:suggestions|trending))?$/,
  /^\/api\/profiles\/public\/[A-Za-z0-9_.-]+(?:\/(?:posts|media|reels|reposts|livestreams))?$/,
  /^\/api\/profiles\/discover$/,
  /^\/api\/profiles\/[A-Za-z0-9_.-]+\/(?:followers|following)$/,
  /^\/api\/messages(?:\/unread\/count|\/[A-Za-z0-9_-]+(?:\/search)?|\/message\/[A-Za-z0-9_-]+\/comments)?$/,
  /^\/api\/notifications(?:\/unread-count|\/unread\/count)?$/,
  /^\/api\/profiles\/me(?:\/(?:posts|media|replies|likes|reels|reposts|livestreams|followers|following|pinned|wallet-preview))?$/,
  /^\/api\/stories(?:\/[A-Za-z0-9_-]+(?:\/comments)?)?$/,
  /^\/api\/groups(?:\/[A-Za-z0-9_-]+(?:\/messages)?)?$/,
  /^\/api\/channels(?:\/[A-Za-z0-9_-]+(?:\/messages)?)?$/,
  /^\/api\/communities(?:\/discover(?:\/[A-Za-z0-9_-]+)?|\/[A-Za-z0-9_-]+(?:\/posts)?)?$/,
  /^\/api\/homes(?:\/(?:property-types|rent-periods|mine|saved))?$/,
  /^\/api\/settings\/(?:privacy|notifications|sessions|blocked|muted|security-logs)$/,
  /^\/api\/wallets\/(?:me|balance|packages|shop-capabilities)$/,
  /^\/api\/monetization\/(?:wallet|wallet\/transactions|gift-history|earnings|gifts|packages|premium\/plans)$/,
  /^\/api\/live(?:\/(?:categories|discover|trending|recently-ended|popular-creators|history|scheduled|following))?$/,
  /^\/api\/live\/[A-Za-z0-9_-]+(?:\/(?:chat|viewer-token|replay|guests))?$/,

];

export function isSuspendedBrowseRequest(method: string, path: string): boolean {
  return method.toUpperCase() === 'GET' &&
    SUSPENDED_BROWSE_PATHS.some(pattern => pattern.test(normalizeRequestPath(path)));
}

export function isSuspendedAllowedRequest(method: string, path: string): boolean {
  const normalizedMethod = (method || 'GET').toUpperCase();
  const normalizedPath = normalizeRequestPath(path);
  return isSuspendedBrowseRequest(normalizedMethod, normalizedPath) || SUSPENDED_ALLOWED_ROUTES.some((route) => {
    const [routeMethod, routePath] = route.split(' ');
    if (routeMethod !== normalizedMethod) return false;
    if (routePath.endsWith('/*')) {
      const prefix = routePath.slice(0, -2);
      return normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`);
    }
    return normalizedPath === routePath;
  });
}

// ----------------------------------------------------------------------------
// Banned-account appeal token
// ----------------------------------------------------------------------------
// A banned user never receives an application session. After credential
// verification at login we issue a short-lived, narrowly-scoped JWT that ONLY
// the appeal endpoints accept. It carries no role, no sessionId and cannot be
// refreshed or exchanged for an access token.
// ----------------------------------------------------------------------------
export const APPEAL_TOKEN_TYPE = 'vanta-appeal';
export const APPEAL_TOKEN_EXPIRES_IN = process.env.APPEAL_TOKEN_EXPIRES_IN || '30m';

export interface AppealTokenPayload {
  userId: string;
  type: typeof APPEAL_TOKEN_TYPE;
}

/** Issue the short-lived appeal token handed to a banned user at login. */
export function signAppealToken(userId: string): string {
  return jwt.sign({ userId, type: APPEAL_TOKEN_TYPE }, config.jwt.accessToken.secret(), {
    expiresIn: APPEAL_TOKEN_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

/**
 * Verify an appeal token. Returns the userId on success, null otherwise.
 * The token is only honored while the referenced account is still BANNED —
 * callers must re-check account status against the database.
 */
export function verifyAppealToken(token: string): string | null {
  try {
    const decoded = jwt.verify(token, config.jwt.accessToken.secret()) as AppealTokenPayload;
    if (!decoded || decoded.type !== APPEAL_TOKEN_TYPE || !decoded.userId) return null;
    return decoded.userId;
  } catch {
    return null;
  }
}
