// Admin Dashboard API Service
// Every call maps to a real, role-protected backend endpoint. There are no
// mocks or fabricated values — all numbers come from the database.

import { apiGet, apiPost, apiPut, apiDelete } from './apiClient';
import type {
  DashboardStats,
  CreatorRecord,
  CommunityRecord,
  FinancialTransaction,
  GiftDefinition,
  CoinPaymentsDashboard,
  CoinPurchaseRecord,
} from '@/types/admin';

/** Omit unset filters rather than sending the literal string "undefined". */
export function adminQuery(params?: Record<string, string | number | boolean | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  return query.toString();
}

// ============================================================================
// DASHBOARD
// ============================================================================

/** Full real-data dashboard snapshot (includes userGrowth/recentUsers/recentReports). */
export const getDashboardStats = (token: string): Promise<DashboardStats & {
  userGrowth: {
    '7d': { date: string; count: number }[];
    '30d': { date: string; count: number }[];
    '90d': { date: string; count: number }[];
    '12m': { month: string; count: number }[];
  };
  recentUsers: any[];
  recentReports: any[];
  newUsersToday: number;
  newUsersThisWeek: number;
  newUsersThisMonth: number;
  newUsersThisYear: number;
  activeUsersToday: number;
  activeUsersThisWeek: number;
  activeUsersThisMonth: number;
  activeUsersLast30d: number;
  onlineUsers: number;
  inactiveUsers: number;
  suspendedUsers: number;
  bannedUsers: number;
  verifiedUsers: number;
}> => {
  return apiGet<DashboardStats & any>('/api/admin/stats', token);
};

// ============================================================================
// USER MANAGEMENT
// ============================================================================

export interface UserPage {
  users: UserRecord[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

export const getUsers = async (token: string, params?: {
  search?: string;
  status?: string;
  role?: string;
  verified?: string;
  page?: number;
  limit?: number;
}): Promise<UserPage> => {
  const query = adminQuery(params);
  const response = await apiGet<any>(`/api/admin/users/manage?${query}`, token, { skipCache: true });
  // Accept the direct API shape and common proxy/envelope shapes. This avoids
  // rendering a false empty state when the backend response is wrapped.
  let payload = response?.data?.users ? response.data : response?.result?.users ? response.result : response;
  let users = Array.isArray(payload) ? payload : Array.isArray(payload?.users) ? payload.users : [];
  // Compatibility fallback to the legacy list endpoint if the management
  // endpoint returns an empty collection unexpectedly with no filters.
  if (!users.length && !params?.search && (!params?.status || params.status === 'ALL') &&
      (!params?.role || params.role === 'ALL') && (!params?.verified || params.verified === 'ALL')) {
    const limit = Number(params?.limit || 25);
    const offset = Math.max(0, (Number(params?.page || 1) - 1) * limit);
    const legacy = await apiGet<any>(`/api/admin/users?limit=${limit}&offset=${offset}`, token, { skipCache: true });
    const legacyPayload = legacy?.data ?? legacy?.result ?? legacy;
    users = Array.isArray(legacyPayload) ? legacyPayload : Array.isArray(legacyPayload?.users) ? legacyPayload.users : [];
    payload = { ...payload, users, total: legacyPayload?.total ?? users.length };
  }
  return {
    users: users.map((user: any) => ({
      ...user,
      fullName: user.fullName ?? user.profile?.fullName ?? null,
      avatar: user.avatar ?? user.profile?.avatar ?? null,
      status: user.status ?? 'ACTIVE',
      role: user.role ?? 'USER',
      verified: Boolean(user.verified),
      premium: Boolean(user.premium),
      coins: Number(user.coins ?? 0),
      earnings: Number(user.earnings ?? 0),
      lastLoginAt: user.lastLoginAt ?? null,
      createdAt: user.createdAt ?? new Date(0).toISOString(),
    })),
    total: Number(payload?.total ?? users.length),
    page: Number(payload?.page ?? params?.page ?? 1),
    pageSize: Number(payload?.pageSize ?? params?.limit ?? users.length),
    pages: Number(payload?.pages ?? Math.max(1, Math.ceil(users.length / Math.max(1, Number(params?.limit || users.length || 1))))),
  };
};

export const suspendUser = (token: string, userId: string, reason?: string, until?: string): Promise<any> => {
  return apiPost<any>('/api/admin/users/suspend', { userId, reason: reason || 'Suspended by admin', until: until || undefined }, token);
};

export const banUser = (token: string, userId: string, reason?: string): Promise<any> => {
  return apiPost<any>('/api/admin/users/ban', { userId, reason: reason || 'Banned by admin' }, token);
};

export const restoreUser = (token: string, userId: string): Promise<any> => {
  return apiPost<any>('/api/admin/users/restore', { userId }, token);
};

export const verifyUser = (token: string, userId: string): Promise<any> => {
  return apiPost<any>('/api/admin/users/verify', { userId }, token);
};

export const unbanUser = (token: string, userId: string): Promise<any> => {
  return apiPost<any>('/api/admin/users/unban', { userId }, token);
};

export const deleteUser = (token: string, userId: string): Promise<any> => {
  return apiDelete<any>(`/api/admin/users/${userId}`, token);
};

export interface AdminVerificationPlan {
  key: string;
  badgeType: 'BLUE' | 'GOLD';
  label: string;
  durationLabel: string;
  durationMonths: number;
}

export interface AdminVerificationState {
  userId: string;
  username: string;
  fullName?: string | null;
  avatar?: string | null;
  isVerified: boolean;
  active: boolean;
  activePlan: string | null;
  plans: AdminVerificationPlan[];
  badge: {
    badgeType: 'BLUE' | 'GOLD';
    status: string;
    grantedAt: string;
    expiresAt: string | null;
    revokedAt: string | null;
    revokeReason?: string | null;
  } | null;
}

export const getVerificationState = (token: string, userId: string): Promise<AdminVerificationState> => {
  return apiGet<AdminVerificationState>(`/api/admin/users/verification/${encodeURIComponent(userId)}`, token);
};

export const assignVerification = (token: string, userId: string, plan: string): Promise<any> => {
  return apiPost<any>('/api/admin/users/verification', { userId, plan }, token);
};

export const removeVerification = (token: string, userId: string, reason?: string): Promise<any> => {
  return apiPost<any>('/api/admin/users/verification/remove', { userId, reason: reason || undefined }, token);
};

// ============================================================================
// APPEAL REVIEW
// ============================================================================

export interface AppealRecord {
  id: string;
  accountStatus: 'SUSPENDED' | 'BANNED';
  category: string;
  explanation: string;
  supportingInfo?: string | null;
  status: 'PENDING' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED';
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  decisionNote?: string | null;
  accountRestored?: boolean | null;
  createdAt: string;
  updatedAt: string;
  user?: {
    id: string;
    username: string;
    fullName?: string | null;
    avatar?: string | null;
    status: string;
    suspendedAt?: string | null;
    suspendedReason?: string | null;
    bannedAt?: string | null;
    bannedReason?: string | null;
  };
}

export interface AppealPage {
  appeals: AppealRecord[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

export const getAppeals = (token: string, params?: {
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<AppealPage> => {
  const query = adminQuery(params);
  return apiGet<AppealPage>(`/api/admin/appeals?${query}`, token);
};

export const getAppealsForUser = (token: string, userId: string): Promise<{ appeals: AppealRecord[] }> => {
  return apiGet<{ appeals: AppealRecord[] }>(`/api/admin/appeals/user/${encodeURIComponent(userId)}`, token);
};

export const markAppealUnderReview = (token: string, appealId: string): Promise<any> => {
  return apiPost<any>(`/api/admin/appeals/${encodeURIComponent(appealId)}/under-review`, {}, token);
};

export const decideAppeal = (
  token: string,
  appealId: string,
  decision: 'APPROVED' | 'REJECTED',
  options?: { note?: string; restoreAccount?: boolean },
): Promise<any> => {
  return apiPost<any>(`/api/admin/appeals/${encodeURIComponent(appealId)}/decision`, {
    decision,
    note: options?.note,
    restoreAccount: options?.restoreAccount === true,
  }, token);
};

// ============================================================================
// CREATOR MANAGEMENT
// ============================================================================

export const getCreators = async (token: string, params?: {
  search?: string;
  category?: string;
  page?: number;
  limit?: number;
}): Promise<{ creators: CreatorRecord[]; total: number }> => {
  const query = adminQuery(params);
  return apiGet<{ creators: CreatorRecord[]; total: number }>(`/api/admin/creators?${query}`, token);
};

export const verifyCreator = (token: string, creatorId: string, badgeType?: 'BLUE' | 'GOLD'): Promise<any> => {
  return apiPost<any>(`/api/admin/creators/${creatorId}/verify`, { badgeType: badgeType || 'GOLD' }, token);
};

export const toggleMonetization = (token: string, creatorId: string): Promise<any> => {
  return apiPost<any>(`/api/admin/creators/${creatorId}/monetization`, {}, token);
};

export const approveSubscription = (token: string, creatorId: string): Promise<any> => {
  return apiPost<any>(`/api/admin/creators/${creatorId}/subscription-approve`, {}, token);
};

export interface LiveStreamMonitor {
  id: string;
  title: string;
  creatorName: string;
  currentViewers: number;
  peakViewers: number;
  status: string;
  health: string;
  streamQuality: string;
  bitrate: number;
  fps: number;
  duration: string;
  startedAt: string;
  chatActivity: number;
  gifts: number;
  giftRevenue: number;
  reports: number;
  moderators: string[];
  tags: string[];
}
export interface UserRecord {
  id: string;
  uid?: string | null;
  username: string;
  email: string;
  fullName?: string | null;
  avatar?: string | null;
  role: string;
  status: string;
  verified: boolean;
  premium: boolean;
  coins: number;
  earnings: number;
  lastLoginAt: string | null;
  createdAt: string;
  // Account moderation metadata (present on /users/manage rows).
  suspendedAt?: string | null;
  suspendedReason?: string | null;
  suspendedUntil?: string | null;
  bannedAt?: string | null;
  bannedReason?: string | null;
  // Verification plan metadata. verificationType is 'BLUE' | 'GOLD' when an
  // active badge (or legacy verified flag) is present, otherwise null.
  verificationType?: 'BLUE' | 'GOLD' | null;
  verificationActive?: boolean;
  verificationExpiresAt?: string | null;
}
export interface AuditLog {
  id: string;
  adminId: string;
  adminName: string;
  action: string;
  resource: string;
  resourceId: string;
  timestamp: string;
  ip: string;
  device: string;
  previousValue?: any;
  newValue?: any;
  metadata?: Record<string, any>;
}
export interface ServerInfrastructure {
  cpu: { usage: number; cores: number };
  memory: { used: number; total: number; percentage: number };
  disk: { used: number; total: number; percentage: number };
  network: { incoming: number; outgoing: number };
  uptime: string;
  services: { name: string; status: 'healthy' | 'degraded' | 'down'; uptime: string }[];
  regions: { name: string; latency: number; status: string }[];
  overallHealth?: string;
  nodeVersion?: string;
  platform?: string;
}
// ============================================================================
// CONTENT MODERATION
// ============================================================================

export const getContentItems = (token: string): Promise<any> => {
  return apiGet<any>('/api/admin/content', token);
};

export const setContentSensitivity = (token: string, targetType: 'post' | 'reel', targetId: string, sensitive: boolean, reason: string): Promise<unknown> =>
  apiPost('/api/admin/content/sensitivity', { targetType, targetId, sensitive, reason }, token);

export const reviewContentItem = (token: string, queueId: string, action: 'APPROVED' | 'REMOVED', reason?: string): Promise<any> => {
  return apiPost<any>(`/api/admin/content/${queueId}/review`, { action, reason }, token);
};

export const resolveReport = (token: string, reportId: string, action: 'resolve' | 'dismiss'): Promise<any> => {
  return apiPost<any>(`/api/admin/reports/${reportId}/resolve`, { action }, token);
};

// ============================================================================
// LIVE STREAMS
// ============================================================================

export const getLiveStreams = (token: string, params?: {
  search?: string;
  status?: string;
  limit?: number;
}): Promise<LiveStreamMonitor[]> => {
  const query = adminQuery(params);
  return apiGet<LiveStreamMonitor[]>(`/api/admin/live?${query}`, token);
};

export const endLiveStream = (token: string, streamId: string): Promise<any> => {
  return apiPost<any>(`/api/admin/live/${streamId}/end`, {}, token);
};

export const suspendLiveStream = (token: string, streamId: string, reason?: string): Promise<any> => {
  return apiPost<any>(`/api/admin/live/${streamId}/suspend`, { reason }, token);
};

// ============================================================================
// COMMUNITIES
// ============================================================================

export const getCommunities = (token: string): Promise<CommunityRecord[]> => {
  return apiGet<CommunityRecord[]>('/api/admin/communities', token);
};

// ============================================================================
// WALLET / FINANCE
// ============================================================================

export const getWalletTransactions = (token: string, params?: {
  limit?: number;
  offset?: number;
  type?: string;
  status?: string;
}): Promise<{ transactions: any[]; total: number }> => {
  const query = adminQuery(params);
  return apiGet<any>(`/api/admin/wallet/transactions?${query}`, token);
};

/** Real finance ledger (wallet transactions), newest first. */
export const getTransactions = (token: string, params?: {
  page?: number;
  limit?: number;
  type?: string;
  status?: string;
  search?: string;
}): Promise<{ transactions: FinancialTransaction[]; total: number; summary: any }> => {
  const query = adminQuery(params);
  return apiGet<any>(`/api/admin/finance/transactions?${query}`, token);
};

export type AdminWithdrawal = {
  id: string;
  userId: string;
  user?: { id: string; username: string };
  amount: number;
  fee: number;
  netAmount: number;
  method: string;
  currency: string;
  cryptoNetwork: string | null;
  walletAddress: string | null;
  status: string;
  transactionHash: string | null;
  processedBy: string | null;
  processedAt: string | null;
  createdAt: string;
};

export const getWithdrawals = (token: string, limit = 50, status?: string, offset = 0): Promise<AdminWithdrawal[]> => {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (status) query.set('status', status);
  return apiGet<AdminWithdrawal[]>(`/api/admin/withdrawals?${query}`, token, { skipCache: true });
};

/** Reserve a reconciled, unsent withdrawal before any external settlement. No money is sent. */
export const reserveWithdrawalPayout = (token: string, withdrawalId: string, reconciledUnsent: boolean): Promise<any> => {
  return apiPost<{ message: string; withdrawal: AdminWithdrawal }>('/api/admin/withdrawals/reserve-payout', { withdrawalId, reconciledUnsent }, token, undefined, { noRetry: true });
};

/** Complete a reserved withdrawal only with independently verified on-chain evidence. */
export const approveWithdrawal = (token: string, withdrawalId: string, transactionHash: string): Promise<any> => {
  return apiPost<{ message: string; withdrawal: AdminWithdrawal }>('/api/admin/withdrawals/approve', { withdrawalId, transactionHash }, token, undefined, { noRetry: true });
};

export const rejectWithdrawal = (token: string, withdrawalId: string, reason: string): Promise<{ message: string; withdrawal: AdminWithdrawal }> => {
  return apiPost('/api/admin/withdrawals/reject', { withdrawalId, reason }, token, undefined, { noRetry: true });
};

export type WithdrawalRecoveryOutcome = 'UNKNOWN' | 'PAYOUT_PENDING' | 'PAYOUT_FAILED_REPORTED' | 'PAYOUT_FOUND' | 'NO_PAYOUT_FOUND';
export type WithdrawalRecoveryReview = {
  id: string; createdAt: string; withdrawalId: string; adminId: string;
  observedStatus: string; outcome: WithdrawalRecoveryOutcome; caseReference: string;
  notes: string; candidateHash: string | null; recordedHash: string | null;
  exactPendingLedgerCount: number; independentlyVerified: false; financialActionAuthorized: false;
};
export const getWithdrawalRecoveryHistory = (token: string, withdrawalId: string) =>
  apiGet<{ status: string; entries: WithdrawalRecoveryReview[]; more: boolean; financialActionAuthorized: false }>(
    '/api/admin/withdrawals/' + encodeURIComponent(withdrawalId) + '/recovery', token, { skipCache: true });
export const recordWithdrawalRecovery = (token: string, withdrawalId: string, input: {
  expectedStatus: string; outcome: WithdrawalRecoveryOutcome; caseReference: string; notes: string; candidateHash?: string;
}) => apiPost<{ review: WithdrawalRecoveryReview; message: string }>(
  '/api/admin/withdrawals/recovery', { withdrawalId, ...input }, token, undefined, { noRetry: true });

// ============================================================================
// GIFT CATALOG
// ============================================================================

export const getGifts = (token: string): Promise<GiftDefinition[]> => {
  return apiGet<GiftDefinition[]>('/api/admin/gifts', token);
};

export const toggleGiftActive = (token: string, giftId: string): Promise<any> => {
  return apiPost<any>(`/api/admin/gifts/${giftId}/toggle`, {}, token);
};

export const updateGift = (token: string, giftId: string, patch: Partial<GiftDefinition>): Promise<any> => {
  return apiPut<any>(`/api/admin/gifts/${giftId}`, patch, token);
};

// ============================================================================
// COIN PAYMENTS (VANTA Coin purchase dashboard)
// ============================================================================

export const getCoinPaymentsDashboard = (token: string): Promise<CoinPaymentsDashboard> => {
  return apiGet<CoinPaymentsDashboard>('/api/admin/coin-payments', token);
};

export const listCoinPurchases = (token: string, params?: {
  status?: string;
  limit?: number;
  offset?: number;
}): Promise<{ purchases: CoinPurchaseRecord[]; total: number }> => {
  const query = adminQuery(params);
  return apiGet<any>(`/api/admin/coin-payments/list?${query}`, token);
};

export const refundCoinPurchase = (token: string, orderId: string, reason: string): Promise<any> => {
  return apiPost<any>(`/api/admin/coin-payments/${orderId}/refund`, { reason }, token);
};

// ============================================================================
// AUDIT LOGS
// ============================================================================

export const getAuditLogs = (token: string, params?: {
  action?: string;
  admin?: string;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<{ logs: AuditLog[]; total: number }> => {
  const query = adminQuery(params);
  return apiGet<any>(`/api/admin/audit?${query}`, token);
};

// ============================================================================
// INFRASTRUCTURE
// ============================================================================

export const getInfrastructure = (token: string): Promise<ServerInfrastructure> => {
  return apiGet<ServerInfrastructure>('/api/admin/infrastructure', token);
};

// ============================================================================
// NOTIFICATIONS (Notification Center)
// ============================================================================

export const getNotificationCenter = (token: string, params?: {
  page?: number;
  limit?: number;
}): Promise<any> => {
  const query = adminQuery(params);
  return apiGet<any>(`/api/admin/notifications?${query}`, token);
};
/** One-time migration of previously public Cloudinary message attachments. */
export const securePrivateMediaAssets = (token: string): Promise<any> => {
  return apiPost<any>('/api/admin/security/secure-private-media', {}, token);
};
