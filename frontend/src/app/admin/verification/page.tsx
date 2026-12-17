'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '@/context/AuthContext';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/apiClient';
import {
  ShieldCheck, Crown, Check, X, Clock, Loader2, Search,
  Users, BadgeCheck, Ban, AlertCircle, ChevronRight, Eye,
  Filter, RefreshCw, UserCheck, UserX, DollarSign, Calendar, History
} from 'lucide-react';
import { cn } from '@/lib/utils';
import Button from '@/components/ui/Button';

interface AdminBadge {
  id: string;
  userId: string;
  badgeType: string;
  status: string;
  grantedAt: string;
  expiresAt: string | null;
  user: { id: string; username: string; fullName: string; email: string; avatar: string | null };
}

interface AdminMembership {
  id: string;
  userId: string;
  status: string;
  startDate: string;
  endDate: string;
  plan: { id: string; name: string; price: number; durationMonths: number };
  user: { id: string; username: string; fullName: string; email: string; avatar: string | null };
}

interface AdminRequest {
  id: string;
  userId: string;
  requestType: string;
  status: string;
  createdAt: string;
  user: { id: string; username: string; fullName: string; email: string; avatar: string | null };
}

interface AdminPurchase {
  id: string;
  userId: string;
  planId: string;
  amount: number;
  currency: string;
  network: string | null;
  status: string;
  providerOrderId: string | null;
  providerReference: string | null;
  paymentMode: string | null;
  expiresAt: string;
  confirmedAt: string | null;
  refundedAt: string | null;
  refundReason: string | null;
  createdAt: string;
  user: { id: string; username: string; email: string; fullName: string };
  plan: { id: string; name: string; badgeType: string; durationMonths: number };
}

interface AdminPlan {
  id: string;
  name: string;
  durationMonths: number;
  price: number;
  currency: string;
  badgeType: string;
  description: string | null;
  isActive: boolean;
  needsReview: boolean;
}

type Tab = 'requests' | 'badges' | 'memberships' | 'plans' | 'purchases';

export default function AdminVerificationPage() {
  const { user, token } = useAuth();
  const [activeTab, setActiveTab] = useState<Tab>('requests');
  const [requests, setRequests] = useState<AdminRequest[]>([]);
  const [badges, setBadges] = useState<AdminBadge[]>([]);
  const [memberships, setMemberships] = useState<AdminMembership[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [purchases, setPurchases] = useState<AdminPurchase[]>([]);
  const [purchaseTotal, setPurchaseTotal] = useState(0);
  const [plans, setPlans] = useState<AdminPlan[]>([]);

  const loadData = useCallback(async () => {
    if (!token) {
      setError('Your admin session is unavailable. Please sign in again.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (activeTab === 'requests') {
        const data = await apiGet<AdminRequest[]>('/api/verification/admin/requests', token);
        setRequests(Array.isArray(data) ? data : []);
      } else if (activeTab === 'badges') {
        const data = await apiGet<AdminBadge[]>('/api/verification/admin/badges', token);
        setBadges(Array.isArray(data) ? data : []);
      } else if (activeTab === 'memberships') {
        const data = await apiGet<AdminMembership[]>('/api/verification/admin/memberships', token);
        setMemberships(Array.isArray(data) ? data : []);
      } else if (activeTab === 'purchases') {
        const data = await apiGet<{ purchases: AdminPurchase[]; total: number }>(
          '/api/verification/admin/purchases?limit=100',
          token
        );
        setPurchases(data.purchases || []);
        setPurchaseTotal(data.total || 0);
      } else if (activeTab === 'plans') {
        const data = await apiGet<AdminPlan[]>('/api/verification/admin/plans', token);
        setPlans(Array.isArray(data) ? data : []);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, [token, activeTab]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAction = async (action: string, body: any) => {
    if (!token) {
      setError('Your admin session is unavailable. Please sign in again.');
      return;
    }
    setActionLoading(`${action}-${body.userId}`);
    setError(null);
    setSuccess(null);
    try {
      await apiPost(`/api/verification/admin/${action}`, body, token);
      await loadData();
      setSuccess('Action completed successfully!');
    } catch (err: any) {
      setError(err.message || 'Action failed');
    } finally {
      setActionLoading(null);
    }
  };

  const handleRefund = async (purchaseId: string) => {
    if (!token) {
      setError('Your admin session is unavailable. Please sign in again.');
      return;
    }
    const reasonInput = window.prompt('Reason for reversing this Verified Badge purchase:');
    if (reasonInput === null) return;
    const reason = reasonInput.trim();
    if (!reason) {
      setError('A reason is required for the purchase reversal audit record.');
      return;
    }
    if (reason.length > 500) {
      setError('The reason must be 500 characters or fewer.');
      return;
    }
    if (!window.confirm('This will mark the purchase as refunded and revoke the active badge or membership entitlement created by this exact purchase. It does not send a cash, card or crypto payment-provider refund. Continue?')) return;
    setActionLoading(`refund-${purchaseId}`);
    setError(null);
    setSuccess(null);
    try {
      await apiPost(`/api/verification/admin/purchases/${purchaseId}/refund`, { reason }, token);
      await loadData();
      setSuccess('Purchase marked refunded. Any active entitlement created by this purchase was revoked. No payment-provider refund was sent.');
    } catch (err: any) {
      setError(err.message || 'Refund failed');
    } finally {
      setActionLoading(null);
    }
  };

  const tabs: { id: Tab; label: string; icon: any }[] = [
    { id: 'requests', label: 'Verification Requests', icon: UserCheck },
    { id: 'badges', label: 'Badges', icon: ShieldCheck },
    { id: 'memberships', label: 'Memberships', icon: Crown },
    { id: 'purchases', label: 'Purchases', icon: History },
    { id: 'plans', label: 'Plans', icon: DollarSign },
  ];

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredRequests = requests.filter((r) =>
    !normalizedSearch ||
    r.user?.username?.toLowerCase().includes(normalizedSearch) ||
    r.user?.email?.toLowerCase().includes(normalizedSearch)
  );

  const filteredPurchases = purchases.filter((p) =>
    !normalizedSearch ||
    p.user?.username?.toLowerCase().includes(normalizedSearch) ||
    p.user?.email?.toLowerCase().includes(normalizedSearch)
  );

  const filteredBadges = badges.filter(b =>
    b.user?.username?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    b.user?.email?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredMemberships = memberships.filter(m =>
    m.user?.username?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    m.user?.email?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-[var(--background)]">
      <div className="max-w-6xl mx-auto min-w-0 py-4 sm:py-8">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-between mb-8"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#151517]0 to-[#c8c8cc] flex items-center justify-center shadow-lg">
              <ShieldCheck size={18} className="text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white">Verification Management</h1>
              <p className="text-sm text-gray-400">Administer badges, memberships, and verification requests</p>
            </div>
          </div>
          <button
            onClick={loadData}
            className="p-2 rounded-xl hover:bg-white/5 text-gray-400 transition-colors"
          >
            <RefreshCw size={18} />
          </button>
        </motion.div>

        {/* Error / Success */}
        {error && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm flex items-center gap-2">
            <AlertCircle size={14} /> {error}
          </motion.div>
        )}
        {success && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-sm flex items-center gap-2">
            <Check size={14} /> {success}
          </motion.div>
        )}

        {/* Tabs */}
        <div className="flex flex-wrap gap-1 mb-6 p-1 rounded-2xl bg-white/[0.03] border border-white/[0.06]">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)} aria-pressed={activeTab === tab.id}
              className={cn(
                'flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap',
                activeTab === tab.id
                  ? 'bg-white/10 text-white shadow-sm'
                  : 'text-gray-400 hover:text-white hover:bg-white/5'
              )}
            >
              <tab.icon size={14} />
              {tab.label}
            </button>
          ))}
        </div>

        {/* Search */}
        {activeTab !== 'plans' && <div className="relative mb-6">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
          <input
            type="text"
            placeholder="Search by username or email..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-white/5 border border-white/10 rounded-2xl pl-9 pr-4 py-2.5 text-sm text-white outline-none transition-colors"
          />
        </div>}

        {/* Content */}
        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 size={32} className="text-[#c8c8cc] animate-spin" />
          </div>
        ) : activeTab === 'requests' ? (
          <div className="space-y-3">
            {filteredRequests.length === 0 ? (
              <div className="text-center py-16 text-gray-500">
                <UserCheck size={40} className="mx-auto mb-3 opacity-30" />
                <p className="text-sm">No pending verification requests match this search</p>
              </div>
            ) : (
              filteredRequests.map((req) => (
                <motion.div
                  key={req.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="glass rounded-2xl border border-white/[0.06] p-4"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#151517]0/20 to-[#151517]0/20 flex items-center justify-center">
                        <span className="text-sm font-bold text-white">
                          {req.user.username?.[0]?.toUpperCase() || '?'}
                        </span>
                      </div>
                      <div>
                        <p className="text-sm font-medium text-white">{req.user.username}</p>
                        <p className="text-[10px] text-gray-400">{req.user.email} • {req.requestType}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 text-[10px] font-medium">
                        Pending
                      </span>
                      <button
                        onClick={() => handleAction('approve', { userId: req.userId })}
                        disabled={actionLoading === `approve-${req.userId}`}
                        className="p-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 transition-colors"
                      >
                        {actionLoading === `approve-${req.userId}` ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                      </button>
                      <button
                        onClick={() => {
                          const reason = prompt('Rejection reason:');
                          if (reason) handleAction('reject', { userId: req.userId, reason });
                        }}
                        disabled={actionLoading === `reject-${req.userId}`}
                        className="p-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors"
                      >
                        {actionLoading === `reject-${req.userId}` ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />}
                      </button>
                    </div>
                  </div>
                </motion.div>
              ))
            )}
          </div>
        ) : activeTab === 'badges' ? (
          <div className="grid grid-cols-1  gap-3">
            {filteredBadges.length === 0 ? (
              <div className="col-span-full text-center py-16 text-gray-500">
                <ShieldCheck size={40} className="mx-auto mb-3 opacity-30" />
                <p className="text-sm">No badges found</p>
              </div>
            ) : (
              filteredBadges.map((badge) => (
                <motion.div
                  key={badge.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="glass rounded-2xl border border-white/[0.06] p-4"
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <div className={cn(
                        'w-8 h-8 rounded-full flex items-center justify-center',
                        badge.badgeType === 'BLUE'
                          ? 'bg-gradient-to-br from-[#151517]0 to-[#68686c]'
                          : 'bg-gradient-to-br from-theme-accent-bright to-theme-accent-deep'
                      )}>
                        {badge.badgeType === 'BLUE' ? <ShieldCheck size={12} className="text-white" /> : <Crown size={12} className="text-white" />}
                      </div>
                      <div>
                        <p className="text-sm font-medium text-white">{badge.badgeType} Badge</p>
                        <p className="text-[10px] text-gray-400">{badge.user.username}</p>
                      </div>
                    </div>
                    <span className={cn(
                      'px-2 py-0.5 rounded-full text-[10px] font-medium',
                      badge.status === 'ACTIVE' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'
                    )}>
                      {badge.status}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        const reason = prompt('Revoke reason:');
                        if (reason) handleAction('revoke-badge', { userId: badge.userId, reason });
                      }}
                      disabled={actionLoading === `revoke-badge-${badge.userId}`}
                      className="text-[10px] px-3 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors flex items-center gap-1"
                    >
                      {actionLoading === `revoke-badge-${badge.userId}` ? <Loader2 size={10} className="animate-spin" /> : <Ban size={10} />}
                      Revoke
                    </button>
                    {badge.expiresAt && (
                      <span className="text-[10px] text-gray-500">
                        Expires: {new Date(badge.expiresAt).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </motion.div>
              ))
            )}
          </div>
        ) : activeTab === 'memberships' ? (
          <div className="space-y-3">
            {filteredMemberships.length === 0 ? (
              <div className="text-center py-16 text-gray-500">
                <Crown size={40} className="mx-auto mb-3 opacity-30" />
                <p className="text-sm">No memberships found</p>
              </div>
            ) : (
              filteredMemberships.map((m) => (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="glass rounded-2xl border border-white/[0.06] p-4"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-theme-accent-bright/20 to-theme-accent-base/20 flex items-center justify-center">
                        <Crown size={16} className="text-amber-400" />
                      </div>
                      <div>
                        <p className="text-sm font-medium text-white">{m.user.username}</p>
                        <p className="text-[10px] text-gray-400">{m.plan.name} • ${m.plan.price}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <p className={cn(
                          'text-[10px] font-medium',
                          m.status === 'ACTIVE' ? 'text-emerald-400' : 'text-red-400'
                        )}>
                          {m.status}
                        </p>
                        <p className="text-[10px] text-gray-500">
                          Ends: {new Date(m.endDate).toLocaleDateString()}
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          const reason = prompt('Suspend reason:');
                          if (reason) handleAction('suspend', { userId: m.userId, reason });
                        }}
                        disabled={actionLoading === `suspend-${m.userId}`}
                        className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors"
                      >
                        {actionLoading === `suspend-${m.userId}` ? <Loader2 size={12} className="animate-spin" /> : <Ban size={12} />}
                      </button>
                    </div>
                  </div>
                </motion.div>
              ))
            )}
          </div>
        ) : activeTab === 'purchases' ? (
          <div className="space-y-3">
            <p className="text-xs text-gray-500">Showing {purchases.length} of {purchaseTotal.toLocaleString()} purchases</p>
            {filteredPurchases.length === 0 ? (
              <div className="text-center py-16 text-gray-500">
                <History size={40} className="mx-auto mb-3 opacity-30" />
                <p className="text-sm">No Verified Badge purchases match this search</p>
              </div>
            ) : (
              <div className="space-y-2">
                {filteredPurchases.map((p) => (
                  <motion.div
                    key={p.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="glass rounded-2xl border border-white/[0.06] p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-white">
                          {p.plan?.name || 'Verified Badge'} — ${p.amount.toFixed(2)} {p.currency}
                        </p>
                        <p className="text-[10px] text-gray-400">
                          @{p.user?.username || p.userId} · {new Date(p.createdAt).toLocaleDateString()}
                        </p>
                        <p className="text-[10px] text-gray-500 font-mono truncate">
                          {p.network ? `${p.network.toUpperCase()} · ` : ''}
                          {p.providerReference ? `tx ${p.providerReference.slice(0, 18)}…` : 'no tx reference'}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <span className={cn(
                            'text-[10px] font-semibold uppercase tracking-wide',
                            p.status === 'COMPLETED' ? 'text-emerald-400'
                              : p.status === 'REFUNDED' || p.status === 'FAILED' || p.status === 'CANCELLED' ? 'text-red-300'
                              : p.status === 'PENDING' || p.status === 'PROCESSING' || p.status === 'PAID' ? 'text-amber-300'
                              : 'text-gray-400'
                          )}>
                            {p.status}
                          </span>
                          {p.status === 'COMPLETED' && (
                            <button
                              onClick={() => handleRefund(p.id)}
                              disabled={actionLoading === `refund-${p.id}`}
                              className="ml-1 p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors"
                              title="Reverse purchase entitlement (no provider refund)"
                            >
                              {actionLoading === `refund-${p.id}` ? <Loader2 size={12} className="animate-spin" /> : <Ban size={12} />}
                            </button>
                          )}
                        </div>
                        {p.confirmedAt && (
                          <p className="text-[10px] text-gray-500">
                            Paid: {new Date(p.confirmedAt).toLocaleDateString()}
                          </p>
                        )}
                        {p.refundedAt && (
                          <p className="text-[10px] text-gray-500">
                            Refunded: {new Date(p.refundedAt).toLocaleDateString()}
                          </p>
                        )}
                      </div>
                    </div>
                  </motion.div>
                ))}
              </div>
            )}
          </div>
        ) : activeTab === 'plans' ? (
          <PlanManager plans={plans} setPlans={setPlans} token={token} onNotice={(m, t) => {
            setError(null); setSuccess(null);
            if (t === 'error') setError(m); else setSuccess(m);
          }} />
        ) : null}
      </div>
    </div>
  );
}
// ============================================================================
// Plan Manager (real SubscriptionPlan CRUD via /api/verification)
// ============================================================================

function PlanManager({
  plans, setPlans, token, onNotice,
}: {
  plans: AdminPlan[];
  setPlans: (p: AdminPlan[]) => void;
  token: string | null;
  onNotice: (message: string, type: 'success' | 'error') => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [durationMonths, setDurationMonths] = useState('1');
  const [price, setPrice] = useState('');
  const [badgeType, setBadgeType] = useState('');
  const [description, setDescription] = useState('');
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  const reset = () => {
    setEditingId(null); setName(''); setDurationMonths('1'); setPrice('');
    setBadgeType(''); setDescription(''); setActive(false);
  };
  const edit = (p: AdminPlan) => {
    setEditingId(p.id); setName(p.name); setDurationMonths(String(p.durationMonths));
    setPrice(String(p.price)); setBadgeType(p.badgeType);
    setDescription(p.description || ''); setActive(p.isActive);
    formRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
  };
  const submit = async () => {
    if (!token || busy) return;
    const n = Number(durationMonths);
    const usd = Number(price);
    const cents = Math.round(usd * 100);
    if (!name.trim() || name.trim().length > 120 || !Number.isInteger(n) || n < 1 || n > 120
      || !Number.isSafeInteger(cents) || cents <= 0 || cents > 100000000 || Math.abs(cents / 100 - usd) > 1e-8
      || !['BLUE', 'GOLD'].includes(badgeType)
      || (/\bblue\b/i.test(name) && badgeType !== 'BLUE') || (/\bgold\b/i.test(name) && badgeType !== 'GOLD')
      || description.trim().length > 2000) {
      onNotice('Enter a matching badge and plan name, 1–120 whole months, and a positive USD price with up to two decimal places.', 'error');
      return;
    }
    if (active && !window.confirm('Make this plan available for new badge purchases at the displayed price and duration?')) return;
    setBusy(true);
    try {
      const saved = await apiPost<AdminPlan>('/api/verification/admin/plan', {
        ...(editingId ? { id: editingId } : {}),
        name: name.trim(), durationMonths: n, price: usd, badgeType,
        description: description.trim() || null, isActive: active,
      }, token);
      setPlans(plans.some(p => p.id === saved.id) ? plans.map(p => p.id === saved.id ? saved : p) : [...plans, saved]);
      onNotice(editingId ? 'Plan updated.' : 'Plan created.', 'success');
      reset();
    } catch (err: any) {
      onNotice(err.message || 'Failed to save plan.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (p: AdminPlan) => {
    if (!token || busy) return;
    const enable = !p.isActive;
    if (!window.confirm(enable ? `Enable "${p.name}" for new purchases?` : `Disable "${p.name}" for new purchases? Existing orders and entitlements remain valid.`)) return;
    setBusy(true);
    try {
      const updated = await apiPatch<AdminPlan>(`/api/verification/admin/plan/${encodeURIComponent(p.id)}/status`, { isActive: enable }, token);
      setPlans(plans.map(row => row.id === p.id ? updated : row));
      if (editingId === p.id) reset();
      onNotice(enable ? 'Plan enabled.' : 'Plan disabled.', 'success');
    } catch (err: any) { onNotice(err.message || 'Failed to change availability.', 'error'); }
    finally { setBusy(false); }
  };

  const remove = async (p: AdminPlan) => {
    if (!token || busy) return;
    if (!window.confirm(`Delete "${p.name}" from the plan catalog? The plan will be archived and removed from new purchases. Existing orders, entitlements and payment history will be retained.`)) return;
    setBusy(true);
    try {
      await apiDelete(`/api/verification/admin/plan/${encodeURIComponent(p.id)}`, token);
      setPlans(plans.filter(row => row.id !== p.id));
      if (editingId === p.id) reset();
      onNotice('Plan deleted from the catalog.', 'success');
    } catch (err: any) { onNotice(err.message || 'Failed to delete plan.', 'error'); }
    finally { setBusy(false); }
  };

  const actionClass = 'min-h-10 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-white hover:bg-white/5 focus-visible:outline focus-visible:outline-2 disabled:opacity-40';
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {plans.map(p => (
          <div key={p.id} className="glass rounded-2xl border border-white/[0.06] p-4">
            <div className="flex items-start justify-between gap-3 mb-2">
              <p className="min-w-0 break-words text-sm font-bold text-white">{p.name}</p>
              <span className={`shrink-0 text-[10px] px-2 py-0.5 rounded-full ${p.needsReview ? 'bg-amber-500/15 text-amber-300' : p.isActive ? 'bg-emerald-500/15 text-emerald-400' : 'bg-gray-500/15 text-gray-400'}`}>
                {p.needsReview ? 'Needs review' : p.isActive ? 'Active' : 'Disabled'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-gray-400">
              <span>${Number(p.price || 0).toFixed(2)} {p.currency || 'USD'}</span>
              <span>{p.durationMonths} mo</span>
              <span className={p.badgeType === 'BLUE' ? 'text-blue-400' : p.badgeType === 'GOLD' ? 'text-[var(--badge-gold-bright)]' : 'text-gray-400'}>{p.badgeType === 'BLUE' || p.badgeType === 'GOLD' ? p.badgeType : 'Unspecified'}</span>
            </div>
            {p.description && <p className="text-[11px] text-gray-400 mt-2">{p.description}</p>}
            {p.needsReview && <p className="mt-2 text-xs text-amber-300">Not available for purchase. Edit and review the badge details before enabling.</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={busy} className={actionClass} onClick={() => edit(p)}>Edit</button>
              <button type="button" disabled={busy || (p.needsReview && !p.isActive)} className={actionClass} onClick={() => void toggle(p)}>{p.isActive ? 'Disable' : 'Enable'}</button>
              <button type="button" disabled={busy} className={`${actionClass} text-red-300 border-red-400/20`} onClick={() => void remove(p)}>Delete</button>
            </div>
          </div>
        ))}
        {plans.length === 0 && <div className="col-span-full py-10 text-center text-gray-500 text-sm">No subscription plans configured yet.</div>}
      </div>
      <div ref={formRef} className="glass scroll-mt-24 rounded-2xl border border-white/[0.06] p-4">
        <h3 className="text-sm font-bold text-white mb-3">{editingId ? 'Edit Plan' : 'Create Plan'}</h3>
        <fieldset disabled={busy} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Plan name" value={name} onChange={setName} placeholder="e.g. Blue Verified — 1 Month" />
          <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-2">
            <LabeledInput label="Months" type="number" value={durationMonths} onChange={setDurationMonths} />
            <LabeledInput label="Price (USD)" type="number" value={price} onChange={setPrice} />
            <div>
              <label htmlFor="plan-badge" className="text-[10px] uppercase tracking-wider text-gray-500">Badge</label>
              <select id="plan-badge" value={badgeType} onChange={e => setBadgeType(e.target.value)} className="w-full glass rounded-xl px-2 py-2 text-sm text-white border border-white/[0.06] outline-none focus-visible:ring-2 focus-visible:ring-white/30">
                <option value="">Select badge</option><option value="BLUE">BLUE</option><option value="GOLD">GOLD</option>
              </select>
            </div>
          </div>
          <div className="sm:col-span-2"><Input label="Description" value={description} onChange={setDescription} placeholder="Benefits, notes..." /></div>
          <label className="flex items-center gap-2 text-sm text-gray-300 sm:col-span-2">
            <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} className="accent-theme-accent-classic" />
            Active (available for purchase)
          </label>
          {editingId && <p className="sm:col-span-2 text-xs text-gray-400">Plans with purchase or entitlement history cannot change price, duration or badge type. Disable the old plan and create a replacement instead.</p>}
        </fieldset>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" size="sm" loading={busy} onClick={() => void submit()}>{editingId ? 'Save changes' : 'Create plan'}</Button>
          {editingId && <button type="button" disabled={busy} className={actionClass} onClick={reset}>Cancel edit</button>}
        </div>
      </div>
    </div>
  );
}

function Input({ label, value, onChange, placeholder, type = 'text' }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string;
}) {
  return (
    <div>
      <label className="text-[10px] uppercase tracking-wider text-gray-500">{label}</label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-theme-accent-classic/50"
      />
    </div>
  );
}

function LabeledInput({ label, type, value, onChange }: { label: string; type: string; value: any; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="text-[10px] uppercase tracking-wider text-gray-500">{label}</label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-theme-accent-classic/50"
      />
    </div>
  );
}
