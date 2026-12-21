'use client';


import { blockSuspendedAction } from '@/lib/suspensionActions';
import MonetizationGate from '@/components/wallet/MonetizationGate';

import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Search, Loader2, Check, AlertCircle, User, ArrowRight, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { apiGet, apiPost } from '@/lib/apiClient';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import VantaCoinIcon from '@/components/ui/VantaCoinIcon';
import VerificationBadge from '@/components/ui/VerificationBadge';
import type { VerificationType } from '@/types/verification';
import { calculateTransferFee, maxTransferableCoins } from '@/lib/wallet';
import { useWalletDialog } from './useWalletDialog';
import { readWalletReceipt, downloadWalletReceipt, type WalletReceipt } from '@/lib/walletReceipt';
import { parseReceivingLink, receivingOrigins } from '@/lib/walletReceivingLink';
import ReceivingScanner from './ReceivingScanner';

interface UserResult {
  id: string;
  username: string;
  fullName?: string;
  avatar?: string;
  verified?: boolean;
  verificationType?: VerificationType | null;
}

interface SendCoinsModalProps {
  open: boolean;
  balance: number;
  hideBalance?: boolean;
  transferBudget?: number;
  dailyRemaining?: number;
  initialRecipientId?: string | null;
  onClose: () => void;
  onSuccess: () => void;
}

function SendCoinsModalContent({ open, balance, hideBalance = false, transferBudget = balance, dailyRemaining, initialRecipientId, onClose, onSuccess }: SendCoinsModalProps) {
  const { token, user } = useAuth();
  const [step, setStep] = useState<'recipient' | 'amount' | 'review' | 'otp' | 'processing' | 'success'>('recipient');
  const [searchQuery, setSearchQuery] = useState('');
  const [paymentLink, setPaymentLink] = useState('');
  const [showScanner, setShowScanner] = useState(false);
  const [linkRecipientId, setLinkRecipientId] = useState<string | null>(null);
  const [resolvingLink, setResolvingLink] = useState(false);
  const [searchResults, setSearchResults] = useState<UserResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserResult | null>(null);
  const [amount, setAmount] = useState<number>(0);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState<WalletReceipt | null>(null);
  const [challengeId, setChallengeId] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [requiresTwoFactor, setRequiresTwoFactor] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [requestId, setRequestId] = useState('');
  const [resending, setResending] = useState(false);
  const searchTimer = useRef<NodeJS.Timeout | null>(null);

  const [searchFailed, setSearchFailed] = useState(false);
  const [searchRetry, setSearchRetry] = useState(0);
  const [notice, setNotice] = useState('');
  const submitLock = useRef(false);
  const dialogRef = useWalletDialog<HTMLDivElement>(open, onClose, sending || resending || step === 'processing' || step === 'success', step);
  const budget = Math.min(balance, transferBudget);
  const maxAmount = maxTransferableCoins(budget);
  const fee = calculateTransferFee(amount);
  const totalDeduction = amount + fee;

  // Reset state when opened
  useEffect(() => {
    if (open) {
      setStep('recipient');
      setSearchQuery('');
      setPaymentLink(''); setShowScanner(false); setLinkRecipientId(initialRecipientId || null); setResolvingLink(false);
      setSearchResults([]);
      setSelectedUser(null);
      setAmount(0);
      setNote('');
      setError('');
      setChallengeId('');
      setOtpCode('');
      setPinCode('');
      setRequiresTwoFactor(false);
      setTwoFactorCode('');
      setRequestId('');
      setSending(false);
      setReceipt(null);
      setResending(false);
      setNotice('');
      setSearchFailed(false);
      submitLock.current = false;
    }
  }, [open, initialRecipientId]);

  // Receiving links identify an exact account; never select a fuzzy username match.
  useEffect(() => {
    if (!open || !token || !linkRecipientId || step !== 'recipient') return;
    let current = true;
    setResolvingLink(true);
    apiGet<{ user: UserResult }>(`/api/wallets/receive-recipient?id=${encodeURIComponent(linkRecipientId)}`, token, { skipCache: true })
      .then(result => {
        if (!current) return;
        if (!result.user || result.user.id !== linkRecipientId || result.user.id === user?.id) throw new Error('Invalid recipient');
        setSelectedUser(result.user);
        setResolvingLink(false); setLinkRecipientId(null);
        setStep('amount');
      })
      .catch(() => { if (current) setError('Could not verify the receiving link. Search for a recipient instead.'); })
      .finally(() => { if (current) { setResolvingLink(false); setLinkRecipientId(null); } });
    return () => { current = false; };
  }, [open, token, linkRecipientId, user?.id, step]);

  // Normalize @username searches and ignore stale responses from earlier queries.
  const recipientQuery = searchQuery.trim().replace(/^@+/, '');
  useEffect(() => {
    let current = true;
    setSearchResults([]);
    setSearchFailed(false);
    if (!open || step !== 'recipient' || recipientQuery.length < 2) {
      setSearching(false);
      return;
    }
    setSearching(true);
    searchTimer.current = setTimeout(async () => {
      try {
        const data = await apiGet<any>(`/api/wallets/users/search?q=${encodeURIComponent(recipientQuery)}`, token || undefined);
        if (current) setSearchResults(Array.isArray(data) ? data : data?.users ?? []);
      } catch {
        if (current) { setSearchResults([]); setSearchFailed(true); }
      } finally {
        if (current) setSearching(false);
      }
    }, 300);
    return () => { current = false; if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, [recipientQuery, step, open, token, searchRetry]);

  const usePaymentLink = (value: string) => {
    const id = parseReceivingLink(value, receivingOrigins());
    setShowScanner(false); setError('');
    if (!id || id === user?.id) { setError('Use a valid VANTA receiving link belonging to another account.'); return; }
    setSearchQuery(''); setPaymentLink(value); setLinkRecipientId(id);
  };

  const handleSelectUser = (u: UserResult) => {
    if (resolvingLink || u.id === user?.id) return;
    setShowScanner(false); setError('');
    setSelectedUser(u);
    setStep('amount');
  };

  const handleAmountNext = () => {
    if (blockSuspendedAction()) return;
    if (!Number.isSafeInteger(amount) || amount <= 0) { setError('Enter a positive whole-coin amount.'); return; }
    if (totalDeduction > budget) { setError(`Insufficient spendable balance or transfer allowance. You need ${totalDeduction.toLocaleString()} VANTA including the fee.`); return; }
    setError('');
    setStep('review');
  };

  const handleSend = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !selectedUser || sending || submitLock.current) return;
    if (!requestId && totalDeduction > budget) { setError('Your spendable balance or transfer allowance is too low.'); return; }
    if (!/^\d{4,6}$/.test(pinCode)) { setError('Enter your 4-6 digit wallet PIN.'); return; }
    submitLock.current = true;
    setSending(true);
    setError('');
    setNotice('');
    setStep('processing');
    const intentRequestId = requestId || (typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `transfer-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    if (!requestId) setRequestId(intentRequestId);

    try {
      const result = await apiPost<any>('/api/wallets/transfer', {
        receiverId: selectedUser.id,
        amount,
        note: note || undefined,
        pinCode,
        requestId: intentRequestId,
      }, token);
      if (result?.requiresOTP) {
        setChallengeId(String(result.challengeId || ''));
        setRequiresTwoFactor(result.requiresTwoFactor === true);
        setTwoFactorCode('');
        setOtpCode('');
        setStep('otp');
        setSending(false);
        return;
      }
      if (!result?.transfer) throw new Error('The transfer was not confirmed by the server. Please try again.');
      setReceipt(readWalletReceipt(result.transfer));
      setPinCode('');
      setStep('success');
    } catch (err: any) {
      setError(err.message || 'Failed to send VANTA');
      setStep('review');
      setSending(false);
    } finally { submitLock.current = false; }
  };

  const handleVerifyOtp = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !selectedUser || !challengeId || !/^\d{6}$/.test(otpCode) || sending || resending || submitLock.current) return;
    submitLock.current = true;
    setSending(true);
    setError('');
    setNotice('');
    setStep('processing');
    try {
      const result = await apiPost<any>('/api/wallets/transfer', {
        receiverId: selectedUser.id,
        amount,
        note: note || undefined,
        otpCode,
        pinCode,
        twoFactorCode: requiresTwoFactor ? twoFactorCode : undefined,
        challengeId,
        requestId,
      }, token);
      if (result?.requiresOTP || !result?.transfer) {
        throw new Error('The transfer was not confirmed by the server. Please try again.');
      }
      setReceipt(readWalletReceipt(result.transfer));
      setPinCode('');
      setOtpCode('');
      setTwoFactorCode('');
      setStep('success');
    } catch (err: any) {
      setError(err.message || 'The code is invalid or expired. Check it and try again.');
      setStep('otp');
      setSending(false);
    } finally { submitLock.current = false; }
  };

  const handleResendOtp = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !selectedUser || resending || sending || submitLock.current) return;
    submitLock.current = true;
    setResending(true);
    setError('');
    try {
      const result = await apiPost<any>('/api/wallets/transfer', {
        receiverId: selectedUser.id,
        amount,
        note: note || undefined,
        pinCode,
        requestId,
      }, token);
      if (!result?.requiresOTP || !result?.challengeId) {
        throw new Error('A new verification code could not be requested. Please try again shortly.');
      }
      setChallengeId(String(result.challengeId));
      setOtpCode('');
      setNotice('A new verification code has been sent to your verified email address.');
    } catch (err: any) {
      setError(err.message || 'Unable to resend the code. Please wait and try again.');
    } finally {
      setResending(false);
      submitLock.current = false;
    }
  };

  if (!open) return null;

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-md"
            onClick={() => !sending && !resending && step !== 'processing' && step !== 'success' && onClose()}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 30 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 30 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="vanta-wallet-ui fixed inset-x-0 top-[max(12px,var(--vanta-edge-safe-top,env(safe-area-inset-top)))] bottom-[max(12px,var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom)))] z-[101] mx-auto flex min-h-0 w-[calc(100%-1.5rem)] max-w-[456px] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--background-secondary)]"
            role="dialog"
            aria-modal="true"
            aria-label="Send VANTA"
            ref={dialogRef}
            tabIndex={-1}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-4 sm:px-6 border-b border-white/[0.06] shrink-0">
              <div className="flex items-center gap-3">
                <div className="shrink-0">
                  <VantaCoinIcon size={28} decorative />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-[var(--text-primary)]">Send VANTA</h2>
                  <p className="text-[10px] text-[var(--text-secondary)]">
                    {step === 'recipient' && 'Who would you like to send to?'}
                    {step === 'amount' && 'How much VANTA?'}
                    {step === 'review' && 'Review and confirm your transfer'}
                    {step === 'otp' && 'Verify this transfer'}
                    {step === 'processing' && 'Processing transfer'}
                    {step === 'success' && 'Transfer complete'}
                  </p>
                </div>
              </div>
              <button onClick={() => !sending && !resending && step !== 'processing' && step !== 'success' && onClose()} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition" aria-label="Close" disabled={sending || resending || step === 'processing' || step === 'success'}>
                <X size={18} />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto scrollbar-hide p-4 sm:p-6">
              {/* Balance */}
              <div className="mb-5 border-b border-[var(--border)] pb-3 flex items-center justify-between gap-3">
                <span className="text-xs text-[var(--text-secondary)]">Available to spend</span>
                <span className="text-sm font-bold text-[var(--text-primary)]">{hideBalance ? '••••••' : balance.toLocaleString()} <VantaCoinIcon size={14} className="inline-block text-[var(--vanta-gold-bright)]" /></span>
              </div>

              {notice && <p role="status" className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--text-primary)]">{notice}</p>}
              {error && (
                <div role="alert" className="mb-4 flex items-center gap-2 text-red-400 text-xs bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3">
                  <AlertCircle size={14} className="shrink-0" />
                  {error}
                </div>
              )}

              {/* Step 1: Select Recipient */}
              {step === 'recipient' && (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="wallet-recipient" className="text-sm font-medium text-[var(--text-secondary)] mb-1.5 block">Search users</label>
                    <div className="relative">
                      <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
                      <input
                        id="wallet-recipient"
                        type="search"
                        autoComplete="off"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        placeholder="Search by username or display name..."
                                                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] px-10 py-3 text-sm text-[var(--text-primary)] placeholder-gray-500 outline-none transition-all"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 border-y border-[var(--border)] py-3">
                    <label htmlFor="wallet-payment-link" className="text-sm font-semibold">Receiving link</label>
                    <input id="wallet-payment-link" type="url" value={paymentLink} onChange={e=>setPaymentLink(e.target.value)} maxLength={2048} placeholder="Paste a VANTA receiving link" className="min-h-11 w-full rounded-lg bg-[var(--surface-secondary)] px-3 text-sm"/>
                    <div className="grid grid-cols-2 gap-2"><button type="button" disabled={!paymentLink.trim() || resolvingLink} onClick={()=>usePaymentLink(paymentLink)} className="min-h-11 rounded-lg bg-[var(--vanta-gold)] text-sm font-semibold text-black disabled:opacity-50">Verify link</button><button type="button" onClick={()=>setShowScanner(v=>!v)} disabled={resolvingLink} className="min-h-11 rounded-lg border border-[var(--border)] text-sm">Scan QR</button></div>
                    {resolvingLink && <p role="status" className="text-xs">Verifying recipient…</p>}
                    {showScanner && <ReceivingScanner onScan={usePaymentLink} onCancel={()=>setShowScanner(false)}/>}
                  </div>
                  {recipientQuery.length < 2 && <p className="text-sm text-[var(--text-secondary)]">Enter at least two characters to search.</p>}
                  {searching && (
                    <div role="status" aria-label="Searching users" className="flex items-center justify-center py-8">
                      <Loader2 size={20} className="animate-spin text-[var(--text-secondary)]" />
                    </div>
                  )}

                  {!searching && recipientQuery.length >= 2 && searchResults.length > 0 && (
                    <div className="space-y-2">
                      {searchResults.map((u, i) => (
                        <motion.button
                          key={u.id}
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: i * 0.03 }}
                          onClick={() => handleSelectUser(u)}
                          disabled={resolvingLink || u.id === user?.id}
                          className={cn(
                            'w-full flex items-center gap-3 p-3.5 rounded-2xl border transition-all text-left',
                            u.id === user?.id
                              ? 'border-white/[0.04] opacity-40 cursor-not-allowed'
                              : 'border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.05] hover:border-white/[0.12]'
                          )}
                        >
                          <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center overflow-hidden shrink-0">
                            {u.avatar ? (
                              <img src={resolveMediaUrl(u.avatar)} alt={u.username} className="w-full h-full object-cover" />
                            ) : (
                              <User size={16} className="text-[var(--text-secondary)]" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                              {u.fullName || u.username}
                              {u.verified && u.verificationType && <VerificationBadge verified type={u.verificationType} size="xs" className="ml-1" />}
                            </p>
                            <p className="text-[10px] text-[var(--text-secondary)]">@{u.username}</p>
                          </div>
                          <ArrowRight size={14} className="text-[var(--text-primary)]/20" />
                        </motion.button>
                      ))}
                    </div>
                  )}

                  {searchFailed && <div role="alert" className="rounded-xl bg-[var(--surface)] p-3 text-sm text-[var(--text-secondary)]">Search could not load. <button type="button" onClick={() => setSearchRetry(v => v + 1)} className="min-h-11 font-semibold text-[var(--vanta-gold-bright)]">Try again</button></div>}
                  {!searching && !searchFailed && recipientQuery.length >= 2 && searchResults.length === 0 && (
                    <div className="text-center py-8 text-sm text-[var(--text-secondary)]">No matching users found</div>
                  )}
                </div>
              )}

              {/* Step 2: Amount */}
              {step === 'amount' && selectedUser && (
                <div className="space-y-4">
                  <button type="button" onClick={() => { setStep('recipient'); setError(''); }} className="min-h-11 text-sm font-semibold text-[var(--vanta-gold-bright)]">Change recipient</button>
                  {/* Selected recipient */}
                  <div className="flex items-center gap-3 p-3 rounded-2xl bg-white/[0.03] border border-white/[0.08]">
                    <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center overflow-hidden shrink-0">
                      {selectedUser.avatar ? (
                        <img src={resolveMediaUrl(selectedUser.avatar)} alt={selectedUser.username} className="w-full h-full object-cover" />
                      ) : (
                        <User size={16} className="text-[var(--text-secondary)]" />
                      )}
                    </div>
                    <div>
                      <p className="text-sm font-medium text-[var(--text-primary)]">{selectedUser.fullName || selectedUser.username}</p>
                      <p className="text-[10px] text-[var(--text-secondary)]">@{selectedUser.username}</p>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="wallet-send-amount" className="text-sm font-medium text-[var(--text-secondary)] mb-1.5 block">Amount</label>
                    <div className="relative">
                      <input
                        id="wallet-send-amount"
                        type="number" inputMode="numeric" min={1} step={1}
                        value={amount || ''}
                        onChange={e => setAmount(Math.min(Math.max(0, parseInt(e.target.value) || 0), balance))}
                        placeholder="0"
                                                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] pl-4 pr-12 py-3.5 text-xl font-bold text-[var(--text-primary)] placeholder-gray-600 outline-none focus:border-[var(--vanta-gold)] transition-all"
                      />
                      <VantaCoinIcon size={20} className="absolute right-4 top-1/2 -translate-y-1/2 text-[var(--vanta-gold-bright)]" />
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-1.5">
                      {[10, 50, 100, 500, 1000, 5000, 10000].map(p => (
                        <button
                          key={p}
                          onClick={() => setAmount(Math.min(p, balance))}
                          disabled={p > maxAmount}
                          className={cn(
                            'min-h-11 rounded-lg text-xs font-medium transition-all border disabled:opacity-30 disabled:cursor-not-allowed',
                            amount === p ? 'border-[var(--active-border)] bg-[var(--active-soft)] text-[var(--vanta-gold-bright)]' : 'border-white/[0.06] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          )}
                        >
                          {p >= 1000 ? `${p / 1000}K` : p}
                        </button>
                      ))}
                      <button
                        onClick={() => setAmount(maxAmount)}
                        disabled={maxAmount <= 0}
                        className="min-h-11 rounded-lg border border-white/[0.06] text-xs font-medium text-[var(--text-secondary)] transition-all hover:text-[var(--text-primary)]"
                      >
                        Max
                      </button>
                    </div>

                  </div>

                  <div>
                    <label htmlFor="wallet-transfer-note" className="text-sm font-medium text-[var(--text-secondary)] mb-1.5 block">Note (optional)</label>
                    <input
                      id="wallet-transfer-note"
                      type="text"
                      value={note}
                      onChange={e => setNote(e.target.value)}
                      placeholder="e.g. Thanks for the content!"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] px-4 py-3 text-sm text-[var(--text-primary)] placeholder-gray-500 outline-none focus:border-[var(--vanta-gold)] transition-all"
                    />
                  </div>

                  <p className="text-xs text-[var(--text-secondary)]">Maximum including fees and limits: {hideBalance ? '••••••' : maxAmount.toLocaleString()} VANTA.</p>
                  {dailyRemaining !== undefined && <p className="text-xs text-[var(--text-secondary)]">Remaining daily allowance (including fees): {hideBalance ? '••••••' : dailyRemaining.toLocaleString()} VANTA.</p>}
                  {totalDeduction > budget && <p role="alert" className="text-sm text-red-300">The transfer and fee exceed your spendable balance or transfer allowance.</p>}
                  {/* Fee breakdown */}
                  {amount > 0 && (
                    <div className="border-y border-[var(--border)] py-3 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[var(--text-secondary)]">Amount</span>
                        <span className="text-[var(--text-primary)] font-medium">{amount.toLocaleString()} VANTA</span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[var(--text-secondary)]">Network fee (5%)</span>
                        <span className="text-[var(--text-secondary)]">{fee.toLocaleString()} VANTA</span>
                      </div>
                      <div className="flex items-center justify-between text-xs border-t border-white/[0.06] pt-2">
                        <span className="text-[var(--text-secondary)] font-semibold">Total deduction</span>
                        <span className="text-[var(--text-primary)] font-bold">{totalDeduction.toLocaleString()} VANTA</span>
                      </div>
                    </div>
                  )}

                  <button
                    onClick={handleAmountNext}
                    disabled={amount <= 0 || totalDeduction > budget}
                    className="min-h-11 w-full py-3 rounded-lg bg-[var(--vanta-gold)] text-black text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                  >
                    Continue
                  </button>
                </div>
              )}

              {/* Step 3: Review */}
              {step === 'review' && selectedUser && (
                <div className="space-y-4">
                  {!requestId && <button type="button" onClick={() => { setStep('amount'); setError(''); setPinCode(''); }} className="min-h-11 text-sm font-semibold text-[var(--vanta-gold-bright)]">Edit amount</button>}
                  <div className="text-center">
                    <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center mx-auto mb-3">
                      <Check size={22} className="text-emerald-400" />
                    </div>
                    <h3 className="text-base font-bold text-[var(--text-primary)] mb-1">Confirm transfer</h3>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Sending {amount.toLocaleString()} <VantaCoinIcon size={12} className="inline-block text-[var(--vanta-gold-bright)]" /> to @{selectedUser.username}
                    </p>
                  </div>

                  <div className="border-y border-[var(--border)] py-3 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[var(--text-secondary)]">Recipient</span>
                      <span className="font-medium text-[var(--text-primary)]">@{selectedUser.username}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[var(--text-secondary)]">Recipient receives</span>
                      <span className="font-medium text-[var(--text-primary)]">{amount.toLocaleString()} VANTA</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[var(--text-secondary)]">Transfer fee</span>
                      <span className="text-[var(--text-secondary)]">{fee.toLocaleString()} VANTA</span>
                    </div>
                    <div className="flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-xs">
                      <span className="font-semibold text-[var(--text-secondary)]">Total deduction</span>
                      <span className="font-bold text-[var(--text-primary)]">{totalDeduction.toLocaleString()} VANTA</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="wallet-transfer-pin" className="block text-xs font-medium text-[var(--text-secondary)]">Wallet PIN</label>
                    <input id="wallet-transfer-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6}
                      value={pinCode} onChange={e => setPinCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Enter your 4-6 digit PIN" aria-label="Wallet PIN"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] px-4 py-3 text-sm tracking-[0.3em] text-[var(--text-primary)] placeholder:tracking-normal placeholder:text-[var(--text-secondary)] outline-none focus:border-[var(--vanta-gold)]" />
                  </div>

                  <button
                    onClick={handleSend}
                    disabled={sending}
                    className="min-h-11 w-full py-3 rounded-lg bg-[var(--vanta-gold)] text-black text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                  >
                    {sending ? <Loader2 size={14} className="animate-spin mx-auto" /> : 'Confirm & Send'}
                  </button>
                </div>
              )}

              {/* Step 4: Email OTP verification */}
              {step === 'otp' && selectedUser && (
                <div className="space-y-5">
                  <div className="text-center">
                    <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-theme-accent-warm/25 bg-[var(--vanta-gold)]/10">
                      <AlertCircle size={23} className="text-theme-accent-warm" />
                    </div>
                    <h3 className="text-base font-bold text-[var(--text-primary)]">Verify your transfer</h3>
                    <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">We sent a six-digit verification code to your verified email address. Enter it to send {amount.toLocaleString()} VANTA Coins to @{selectedUser.username}.</p>
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4 space-y-2">
                    <div className="flex items-center justify-between text-xs"><span className="text-[var(--text-secondary)]">Recipient</span><span className="font-medium text-[var(--text-primary)]">@{selectedUser.username}</span></div>
                    <div className="flex items-center justify-between text-xs"><span className="text-[var(--text-secondary)]">Transfer amount</span><span className="font-semibold text-[var(--text-primary)]">{amount.toLocaleString()} VANTA</span></div>
                    <div className="flex items-center justify-between text-xs"><span className="text-[var(--text-secondary)]">Transfer fee</span><span className="text-[var(--text-primary)]/70">{fee.toLocaleString()} VANTA</span></div>
                    <div className="flex items-center justify-between border-t border-white/[0.07] pt-2 text-xs"><span className="text-[var(--text-secondary)]">Total deduction</span><span className="font-semibold text-[var(--text-primary)]">{totalDeduction.toLocaleString()} VANTA</span></div>
                  </div>
                  <div>
                    <label htmlFor="vanta-transfer-otp" className="mb-2 block text-xs font-medium text-[var(--text-secondary)]">6-digit email code</label>
                    <input id="vanta-transfer-otp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={6} value={otpCode} onChange={e => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))} onKeyDown={e => { if (e.key === 'Enter' && otpCode.length === 6) void handleVerifyOtp(); }} placeholder="000000" aria-describedby="vanta-transfer-otp-help" className="w-full rounded-2xl border border-theme-accent-warm/30 bg-white/[0.04] px-4 py-4 text-center text-2xl font-semibold tracking-[0.5em] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] outline-none focus:border-theme-accent-warm" />
                    <p id="vanta-transfer-otp-help" className="mt-2 text-[11px] text-[var(--text-primary)]/35">The code expires after 10 minutes and can only be used once.</p>
                  </div>
                  {requiresTwoFactor && (
                    <div>
                      <label htmlFor="vanta-transfer-2fa" className="mb-2 block text-xs font-medium text-[var(--text-secondary)]">Authenticator app code</label>
                      <input id="vanta-transfer-2fa" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={8}
                        value={twoFactorCode} onChange={e => setTwoFactorCode(e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8))}
                        placeholder="6-digit app code or backup code"
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-secondary)] px-4 py-3 text-center text-sm tracking-widest text-[var(--text-primary)] placeholder:tracking-normal placeholder:text-[var(--text-secondary)] outline-none focus:border-[var(--vanta-gold)]" />
                    </div>
                  )}
                  <button onClick={handleVerifyOtp} disabled={sending || resending || otpCode.length !== 6 || !challengeId || (requiresTwoFactor && !twoFactorCode)} className="min-h-11 w-full rounded-lg bg-[var(--vanta-gold)] py-3.5 text-sm font-bold text-black transition disabled:cursor-not-allowed disabled:opacity-45">{sending ? <Loader2 size={15} className="mx-auto animate-spin" /> : 'Verify and Continue'}</button>
                  <button type="button" onClick={handleResendOtp} disabled={resending || sending} className="w-full py-2 text-xs font-semibold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] disabled:opacity-40">{resending ? 'Sending new code…' : 'Resend verification code'}</button>
                </div>
              )}

              {/* Step 5: Processing */}
              {step === 'processing' && (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <motion.div
                    animate={{ rotate: 360 }}
                    transition={{ duration: 2, repeat: Infinity, ease: 'linear' }}
                    className="w-16 h-16 rounded-2xl bg-white/[0.06] border border-white/[0.1] flex items-center justify-center mb-4"
                  >
                    <Loader2 size={28} className="text-[var(--text-primary)]/70" />
                  </motion.div>
                  <h3 className="text-lg font-bold text-[var(--text-primary)] mb-2">Sending VANTA</h3>
                  <p className="text-sm text-[var(--text-secondary)] max-w-xs">
                    Your transaction is being processed securely...
                  </p>
                  <div className="mt-6 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <Sparkles size={12} />
                    Atomic & secure transfer
                  </div>
                </div>
              )}

              {/* Step 5: Success */}
              {step === 'success' && selectedUser && (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <motion.div
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: 'spring', stiffness: 200, damping: 15 }}
                    className="w-20 h-20 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mb-4"
                  >
                    <motion.span
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: 0.2 }}
                    >
                      <Check size={36} className="text-emerald-400" />
                    </motion.span>
                  </motion.div>
                  <motion.h3
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.3 }}
                    className="text-xl font-bold text-[var(--text-primary)] mb-2"
                  >
                    Transfer complete
                  </motion.h3>
                  <motion.p
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.4 }}
                    className="text-sm text-[var(--text-secondary)] max-w-xs"
                  >
                    {(receipt?.netAmount ?? amount).toLocaleString()} VANTA sent to @{selectedUser.username}
                  </motion.p>
                {receipt && <div className="mt-4 w-full space-y-2 border-y border-[var(--border)] py-3 text-left text-sm"><p>Reference: <span className="break-all font-mono text-xs">{receipt.id}</span></p><p>Status: {receipt.status}</p><p>Fee: {receipt.fee.toLocaleString()} VANTA</p><button type="button" onClick={()=>downloadWalletReceipt('transfer',receipt,'@'+selectedUser.username)} className="min-h-11 w-full rounded-lg border border-[var(--border)] text-[var(--vanta-gold-bright)]">Download transfer receipt</button></div>}
                <button type="button" onClick={() => { onClose(); onSuccess(); }} className="mt-5 min-h-11 w-full rounded-xl bg-[var(--vanta-gold)] px-4 font-semibold text-black">Done</button>
                </div>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
export default function SendCoinsModal(props: SendCoinsModalProps) {
  const { token } = useAuth();
  return <MonetizationGate open={props.open} token={token} onClose={props.onClose}><SendCoinsModalContent {...props} /></MonetizationGate>;
}
