'use client';
import { useEffect, useState } from 'react';
import { apiGet } from './apiClient';

export type AdmissionStatus = 'allowed' | 'paused' | 'unavailable' | 'checking';
export function admissionStatus(value: unknown): AdmissionStatus {
  if (!value || typeof value !== 'object' || !('monetizationPaused' in value)) return 'unavailable';
  return value.monetizationPaused === false ? 'allowed' : value.monetizationPaused === true ? 'paused' : 'unavailable';
}
export function admissionMessage(status: AdmissionStatus): string {
  if (status === 'checking') return 'Checking monetization availability…';
  if (status === 'paused') return 'Monetization is temporarily paused. Your existing balances and transactions are preserved.';
  return 'Monetization availability could not be verified. Reopen this screen to try again.';
}
/** Client presentation only; server-side admission checks remain authoritative. */
export function useMonetizationAdmission(token: string | null | undefined, open: boolean): AdmissionStatus {
  const [result, setResult] = useState<{ token: string; status: AdmissionStatus } | null>(null);
  useEffect(() => {
    setResult(null);
    if (!open || !token) return;
    let active = true;
    apiGet<unknown>('/api/wallets/shop-capabilities', token, { skipCache: true, noRetry: true })
      .then(data => { if (active) setResult({ token, status: admissionStatus(data) }); })
      .catch(() => { if (active) setResult({ token, status: 'unavailable' }); });
    return () => { active = false; };
  }, [token, open]);
  return !open || !token || result?.token !== token ? 'checking' : result.status;
}
