// ============================================================================
// VANTA Analytics React Hook
// Provides real-time and historical analytics data to components
// ============================================================================

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  analyticsApi,
  FunnelStep, CohortAnalysis, PredictiveForecast,
  TopContentItem, TrafficSources,
} from '../analyticsApi';

interface AnalyticsState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

type RefreshCallback = () => Promise<void>;

function useAnalyticsData<T>(fetcher: () => Promise<T>, enabled = true): AnalyticsState<T> & { refresh: RefreshCallback } {
  const [state, setState] = useState<AnalyticsState<T>>({ data: null, loading: true, error: null });
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const requestId = useRef(0);
  const fetch = useCallback(async () => {
    if (!enabled) return;
    const id = ++requestId.current;
    setState(prev => ({ ...prev, loading: true, error: null }));
    try {
      const data = await fetcherRef.current();
      if (id === requestId.current) setState({ data, loading: false, error: null });
    } catch (err: any) {
      if (id === requestId.current) setState(prev => ({ ...prev, loading: false, error: err?.message || 'Unable to load analytics data.' }));
    }
  }, [enabled]);

  useEffect(() => {
    if (enabled) void fetch();
    return () => { requestId.current += 1; };
  }, [enabled, fetch]);

  return { ...state, refresh: fetch };
}

// ============================================================================
// HOOKS
// ============================================================================

export function useRealtimeMetrics(): AnalyticsState<any> & { subscribe: () => () => void; metrics: any | null } {
  const [metrics, setMetrics] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // The backend exposes an authenticated realtime snapshot and also broadcasts
  // the same metrics over Socket.IO. Polling this canonical endpoint keeps the
  // dashboard connected even when a browser/proxy drops a WebSocket connection.
  const subscribe = useCallback(() => {
    let active = true;
    let inFlight = false;

    const refresh = async () => {
      if (!active || inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const nextMetrics = await analyticsApi.getRealtimeMetrics();
        if (active) {
          setMetrics(nextMetrics);
          setError(null);
        }
      } catch (e: any) {
        if (active) setError(e?.message || 'Unable to refresh live platform metrics.');
      } finally {
        inFlight = false;
        if (active) setLoading(false);
      }
    };

    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 5000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => subscribe(), [subscribe]);

  return { data: metrics, metrics, loading, error, subscribe };
}

export function useGoMineSummary() {
  return useAnalyticsData(() => analyticsApi.getGoMineSummary());
}

export function useAndroidLaunchSummary() {
  return useAnalyticsData(() => analyticsApi.getAndroidLaunchSummary());
}

export function useExecutiveDashboard(enabled = true): AnalyticsState<any> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getDashboardExecutive(), enabled);
}

export function useRevenueDashboard(enabled = true): AnalyticsState<any> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getDashboardRevenue(), enabled);
}

export function useGrowthDashboard(enabled = true): AnalyticsState<any> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getDashboardGrowth(), enabled);
}

export function useOperationsDashboard(enabled = true): AnalyticsState<any> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getDashboardOperations(), enabled);
}

export function useCreatorDashboard(enabled = true): AnalyticsState<any> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getDashboardCreator(), enabled);
}

export function useProductDashboard(enabled = true): AnalyticsState<any> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getDashboardProduct(), enabled);
}

export function useFunnel(steps?: { name: string; eventPattern: string }[], enabled = true): AnalyticsState<FunnelStep[]> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getFunnelSteps(), enabled);
}

export function useCohorts(period?: string, periodsCount?: number, enabled = true): AnalyticsState<CohortAnalysis[]> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getCohortAnalysis(), enabled);
}

export function useTopContent(metric?: string, period?: string, limit?: number, enabled = true): AnalyticsState<TopContentItem[]> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getTopContent(), enabled);
}

export function useTrafficSources(period?: string, enabled = true): AnalyticsState<TrafficSources> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getTrafficSources(), enabled);
}

export function usePredictions(metric: string, period?: string, enabled = true): AnalyticsState<PredictiveForecast> & { refresh: RefreshCallback } {
  return useAnalyticsData(() => analyticsApi.getPredictiveForecast(), enabled);
}

// ============================================================================
// AUTO-REFRESH HOOK
// ============================================================================

export function useAutoRefresh(refresh: RefreshCallback, intervalMs: number = 30000, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, intervalMs);
    return () => clearInterval(timer);
  }, [refresh, intervalMs, enabled]);
}

// ============================================================================
// UTILITY: Format numbers for display
// ============================================================================

export function formatNumber(n: number): string {
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(2) + 'B';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return n.toLocaleString();
}

export function formatCurrency(n: number): string {
  return '$' + formatNumber(n);
}

export function formatPercentage(n: number): string {
  return n.toFixed(1) + '%';
}

export function formatDuration(minutes: number): string {
  if (minutes >= 60) {
    const hrs = Math.floor(minutes / 60);
    const mins = Math.round(minutes % 60);
    return `${hrs}h ${mins}m`;
  }
  return `${Math.round(minutes)}m`;
}