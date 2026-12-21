"use client";

import { useState, useCallback } from 'react';
import AndroidLaunchMetrics from '@/components/analytics/AndroidLaunchMetrics';
import { motion } from 'framer-motion';
import {
  TrendingUp, BarChart3, Users, DollarSign, Activity, Target,
  ChevronDown, Download, Globe, Monitor, Clock, Zap,
  TrendingDown, UserPlus, Gift, MessageCircle, Eye,
} from 'lucide-react';

import Button from '@/components/ui/Button';
import {
  AnalyticsChart, MetricCard, FunnelChart, CohortTable, ProgressBar
} from '@/components/analytics/AnalyticsChart';
import {
  useExecutiveDashboard, useRealtimeMetrics, useRevenueDashboard,
  useGrowthDashboard, useOperationsDashboard, useCreatorDashboard,
  useProductDashboard, useFunnel, useCohorts, useTopContent,
  useTrafficSources, usePredictions, useAutoRefresh,
  formatNumber, formatCurrency, formatPercentage,
} from '@/lib/hooks/useAnalytics';

type TabType = 'executive' | 'revenue' | 'growth' | 'product' | 'operations' | 'creator' | 'content' | 'traffic';

export default function AnalyticsPage() {
  const [activeTab, setActiveTab] = useState<TabType>('executive');
  

  // Real-time metrics
  const realtime = useRealtimeMetrics();

  // Dashboard data
  const executive = useExecutiveDashboard(activeTab === 'executive');
  const revenue = useRevenueDashboard(activeTab === 'revenue');
  const growth = useGrowthDashboard(activeTab === 'growth');
  const operations = useOperationsDashboard(activeTab === 'operations');
  const creator = useCreatorDashboard(activeTab === 'creator');
  const product = useProductDashboard(activeTab === 'product' || activeTab === 'content');
  const funnel = useFunnel([
    { name: 'Visitors', eventPattern: 'page.visit' },
    { name: 'Registrations', eventPattern: 'user.register' },
    { name: 'Content Created', eventPattern: 'content.created' },
    { name: 'Engaged', eventPattern: 'reaction.like' },
  ], activeTab === 'product');
  const cohorts = useCohorts('month', 8, activeTab === 'growth');
  const topContent = useTopContent('reaction.like', 'weekly', 10, activeTab === 'content');
  const trafficSources = useTrafficSources('weekly', activeTab === 'traffic');
  const dauPredictions = usePredictions('dau', 'monthly', activeTab === 'executive');

  // Auto-refresh critical data
  useAutoRefresh(executive.refresh, 60000, activeTab === 'executive');

  const analyticsErrors = [
    ['Live metrics', realtime.error],
    ['Executive dashboard', (activeTab === 'executive') ? executive.error : null],
    ['Revenue dashboard', (activeTab === 'revenue') ? revenue.error : null],
    ['Growth dashboard', (activeTab === 'growth') ? growth.error : null],
    ['Operations dashboard', (activeTab === 'operations') ? operations.error : null],
    ['Creator dashboard', (activeTab === 'creator') ? creator.error : null],
    ['Product dashboard', (activeTab === 'product' || activeTab === 'content') ? product.error : null],
    ['Funnel', (activeTab === 'product') ? funnel.error : null],
    ['Cohort analysis', (activeTab === 'growth') ? cohorts.error : null],
    ['Top content', (activeTab === 'content') ? topContent.error : null],
    ['Traffic sources', (activeTab === 'traffic') ? trafficSources.error : null],
    ['DAU forecast', (activeTab === 'executive') ? dauPredictions.error : null],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));
  
  const activeData = { executive, revenue, growth, product, operations, creator, content: topContent, traffic: trafficSources }[activeTab];
  const tabs: { key: TabType; label: string; icon: any }[] = [
    { key: 'executive', label: 'Executive', icon: BarChart3 },
    { key: 'revenue', label: 'Revenue', icon: DollarSign },
    { key: 'growth', label: 'Growth', icon: TrendingUp },
    { key: 'product', label: 'Product', icon: Target },
    { key: 'operations', label: 'Operations', icon: Activity },
    { key: 'creator', label: 'Creator', icon: Users },
    { key: 'content', label: 'Content', icon: Eye },
    { key: 'traffic', label: 'Traffic', icon: Globe },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col   justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <BarChart3 size={14} className="text-theme-accent-classic" />
            <span className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold">Analytics</span>
          </div>
          <h1 className="vc-page-heading text-console-text">Analytics & Business Intelligence</h1>
          <p className="text-sm text-gray-400 mt-1">Real-time platform analytics and growth metrics</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 text-[10px] text-gray-500">
            <div className={`w-2 h-2 rounded-full ${realtime.metrics && !realtime.error ? 'bg-green-400' : 'bg-gray-600'}`} />
            {realtime.error ? 'Unavailable' : realtime.metrics ? 'Live' : 'Connecting'}
          </div>
          <Button variant="ghost" size="sm" icon={<Download size={14} />} disabled={activeData.data == null}
            onClick={() => {
              const data = activeData.data;
              if (data == null) return;
              const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a'); a.href = url; a.download = `analytics-${activeTab}-${new Date().toISOString().slice(0, 10)}.json`;
              a.click(); URL.revokeObjectURL(url);
            }}>
            Export
          </Button>
        </div>
      </div>

      {analyticsErrors.length > 0 && (
        <div role="alert" className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3">
          <p className="text-sm font-medium text-amber-300">Some analytics data could not be loaded.</p>
          <ul className="mt-2 space-y-1">
            {analyticsErrors.map(([label]) => (
              <li key={label} className="text-xs text-gray-400">{label}: Unable to retrieve data.</li>
            ))}
          </ul>
          <button type="button" className="vc-focus mt-3 min-h-10 text-xs font-semibold text-console-gold" onClick={() => { void activeData.refresh(); if (activeTab === 'executive') void dauPredictions.refresh(); if (activeTab === 'growth') void cohorts.refresh(); if (activeTab === 'product') void funnel.refresh(); }}>Retry dashboard</button>
        </div>
      )}

      {/* Real-time Bar */}
      <section className="vc-panel p-4">
        <div className="flex items-center gap-2 mb-3">
          <Zap size={14} className="text-theme-accent-award" />
          <h3 className="text-xs font-bold text-white uppercase tracking-wider">Real-Time Activity</h3>
        </div>
        <div className="grid grid-cols-2 min-[480px]:grid-cols-4 gap-3">
          {[
            { label: 'Active Users', value: (realtime.metrics?.activeUsers == null ? '—' : formatNumber(realtime.metrics?.activeUsers)), icon: Users, color: 'text-[#c8c8cc]' },
            { label: 'Active Streams', value: (realtime.metrics?.activeStreams == null ? '—' : formatNumber(realtime.metrics?.activeStreams)), icon: Eye, color: 'text-theme-accent-classic' },
            { label: 'New Today', value: (realtime.metrics?.newRegistrationsToday == null ? '—' : formatNumber(realtime.metrics?.newRegistrationsToday)), icon: UserPlus, color: 'text-green-400' },
            { label: 'Revenue Today', value: (realtime.metrics?.revenueToday == null ? '—' : formatCurrency(realtime.metrics?.revenueToday)), icon: DollarSign, color: 'text-theme-accent-award' },
            { label: 'Gifts Today', value: (realtime.metrics?.giftsToday == null ? '—' : formatNumber(realtime.metrics?.giftsToday)), icon: Gift, color: 'text-[#c8c8cc]' },
            { label: 'Messages/s', value: (realtime.metrics?.messagesPerSecond == null ? '—' : formatNumber(realtime.metrics?.messagesPerSecond)), icon: MessageCircle, color: 'text-[#c8c8cc]' },
            { label: 'Reactions', value: (realtime.metrics?.reactionsToday == null ? '—' : formatNumber(realtime.metrics?.reactionsToday)), icon: TrendingUp, color: 'text-orange-400' },
            { label: 'Viewers', value: (realtime.metrics?.totalConcurrentViewers == null ? '—' : formatNumber(realtime.metrics?.totalConcurrentViewers)), icon: Users, color: 'text-theme-accent-bright' },
          ].map((item, i) => (
            <div key={i} className="text-center">
              <div className={`text-lg font-bold ${item.color}`}>{item.value}</div>
              <div className="text-[9px] text-gray-500 uppercase tracking-wider mt-0.5">{item.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Tab Navigation */}
      <div className="vc-toolbar border-b border-console-border pb-2">
        {tabs.map(tab => (
          <button key={tab.key} onClick={() => setActiveTab(tab.key)} aria-pressed={activeTab === tab.key}
            className={`flex min-h-11 items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap transition-all ${
              activeTab === tab.key
                ? 'bg-console-gold-soft text-console-gold border border-console-border-strong'
                : 'bg-white/5 text-gray-400 hover:text-gray-300 border border-transparent'
            }`}>
            <tab.icon size={14} />
            {tab.label}
          </button>
        ))}
      </div>

      {/* ======================== EXECUTIVE DASHBOARD ======================== */}
      {activeTab === 'executive' && (
        <div className="space-y-6">
          <AndroidLaunchMetrics />
          {/* KPI Cards */}
          <div className="grid grid-cols-2  gap-3">
            <MetricCard label="Daily Active Users" value={(executive.data?.kpis?.dau == null ? '—' : formatNumber(executive.data?.kpis?.dau))} icon={<Users size={18} className="text-white" />} color="from-[#151517]0 to-[#68686c]" loading={executive.loading} />
            <MetricCard label="Weekly Active Users" value={(executive.data?.kpis?.wau == null ? '—' : formatNumber(executive.data?.kpis?.wau))} icon={<Users size={18} className="text-white" />} color="from-green-500 to-emerald-600" loading={executive.loading} />
            <MetricCard label="Monthly Active Users" value={(executive.data?.kpis?.mau == null ? '—' : formatNumber(executive.data?.kpis?.mau))} icon={<Users size={18} className="text-white" />} color="from-[#151517]0 to-theme-accent-dark" loading={executive.loading} />
            <MetricCard label="Platform Revenue" value={(executive.data?.kpis?.revenue == null ? '—' : formatCurrency(executive.data?.kpis?.revenue))} icon={<DollarSign size={18} className="text-white" />} color="from-theme-accent-award to-theme-accent-award-deep" loading={executive.loading} />
          </div>
          <div className="grid grid-cols-2  gap-3">
            <MetricCard label="New Users (Today)" value={(executive.data?.kpis?.newUsers == null ? '—' : formatNumber(executive.data?.kpis?.newUsers))} icon={<UserPlus size={18} className="text-white" />} color="from-teal-500 to-[#68686c]" loading={executive.loading} />
            <MetricCard label="Retention Rate" value={(executive.data?.kpis?.retention == null ? '—' : formatPercentage(executive.data?.kpis?.retention))} icon={<Target size={18} className="text-white" />} color="from-[#8a8a8a] to-[#c8c8cc]" loading={executive.loading} />
            <MetricCard label="Active Streams" value={(realtime.metrics?.activeStreams == null ? '—' : formatNumber(realtime.metrics?.activeStreams))} icon={<Eye size={18} className="text-white" />} color="from-theme-accent-classic to-theme-accent-dark" loading={realtime.loading} />
            <MetricCard label="Concurrent Viewers" value={(realtime.metrics?.totalConcurrentViewers == null ? '—' : formatNumber(realtime.metrics?.totalConcurrentViewers))} icon={<Users size={18} className="text-white" />} color="from-orange-500 to-red-600" loading={realtime.loading} />
          </div>

          {/* Trends */}
          <div className="grid grid-cols-1  gap-6">
            <AnalyticsChart title="DAU Trend" data={executive.data?.trends?.dau || []} icon={<Activity size={16} />} gradient="from-[#151517]0 to-[#68686c]" loading={executive.loading} />
            <AnalyticsChart title="MAU Trend" data={executive.data?.trends?.mau || []} icon={<Users size={16} />} gradient="from-[#151517]0 to-theme-accent-dark" loading={executive.loading} />
          </div>
          <div className="grid grid-cols-1  gap-6">
            <AnalyticsChart title="Revenue Trend" data={executive.data?.trends?.revenue || []} icon={<DollarSign size={16} />} gradient="from-green-500 to-emerald-600" loading={executive.loading} prefix="$" />
            <AnalyticsChart title="New Users" data={executive.data?.trends?.newUsers || []} icon={<UserPlus size={16} />} gradient="from-teal-500 to-[#68686c]" loading={executive.loading} />
          </div>

          {/* Predictions */}
          {dauPredictions.data && (
            <AnalyticsChart
              title={`DAU Forecast (${dauPredictions.data.metadata?.trend || 'stable'}) - ${dauPredictions.data.confidence}% confidence`}
              data={dauPredictions.data.predictions || []}
              icon={<TrendingUp size={16} />}
              gradient="from-theme-accent-award to-theme-accent-award-deep"
              type="line"
            />
          )}
        </div>
      )}

      {/* ======================== REVENUE DASHBOARD ======================== */}
      {activeTab === 'revenue' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2  gap-3">
            <MetricCard label="Total Revenue" value={(revenue.data?.summary?.totalRevenue == null ? '—' : formatCurrency(revenue.data?.summary?.totalRevenue))} icon={<DollarSign size={18} className="text-white" />} color="from-theme-accent-award to-theme-accent-award-deep" loading={revenue.loading} />
            <MetricCard label="ARPU" value={(revenue.data?.summary?.arpu == null ? '—' : formatCurrency(revenue.data?.summary?.arpu))} icon={<Users size={18} className="text-white" />} color="from-[#151517]0 to-[#68686c]" loading={revenue.loading} />
            <MetricCard label="Purchases" value={(revenue.data?.summary?.coinPurchases == null ? '—' : formatNumber(revenue.data?.summary?.coinPurchases))} icon={<DollarSign size={18} className="text-white" />} color="from-green-500 to-emerald-600" loading={revenue.loading} />
            <MetricCard label="Payment Success" value={(revenue.data?.summary?.paymentSuccessRate == null ? '—' : formatPercentage(revenue.data?.summary?.paymentSuccessRate))} icon={<Activity size={18} className="text-white" />} color="from-[#151517]0 to-theme-accent-dark" loading={revenue.loading} />
          </div>
          <AnalyticsChart title="Revenue by Day" data={revenue.data?.revenueByDay || []} icon={<DollarSign size={16} />} gradient="from-green-500 to-emerald-600" prefix="$" loading={revenue.loading} />
          {revenue.data?.predictions && (
            <AnalyticsChart
              title={`Revenue Forecast (${revenue.data.predictions.metadata?.trend || 'stable'})`}
              data={revenue.data.predictions.predictions || []}
              icon={<TrendingUp size={16} />}
              gradient="from-theme-accent-award to-theme-accent-award-deep"
              type="line"
            />
          )}
        </div>
      )}

      {/* ======================== GROWTH DASHBOARD ======================== */}
      {activeTab === 'growth' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2  gap-3">
            <MetricCard label="Growth Rate" value={(growth.data?.kpis?.growthRate == null ? '—' : formatPercentage(growth.data?.kpis?.growthRate))} icon={<TrendingUp size={18} className="text-white" />} color="from-green-500 to-emerald-600" loading={growth.loading} />
            <MetricCard label="Churn Rate" value={(growth.data?.kpis?.churnRate == null ? '—' : formatPercentage(growth.data?.kpis?.churnRate))} icon={<TrendingDown size={18} className="text-white" />} color="from-red-500 to-theme-accent-dark" loading={growth.loading} />
            <MetricCard label="Retention" value={(growth.data?.kpis?.retentionRate == null ? '—' : formatPercentage(growth.data?.kpis?.retentionRate))} icon={<Target size={18} className="text-white" />} color="from-[#151517]0 to-[#68686c]" loading={growth.loading} />
            <MetricCard label="Total Users" value={(growth.data?.kpis?.totalUsers == null ? '—' : formatNumber(growth.data?.kpis?.totalUsers))} icon={<Users size={18} className="text-white" />} color="from-[#151517]0 to-theme-accent-dark" loading={growth.loading} />
          </div>
          <div className="grid grid-cols-1  gap-6">
            <AnalyticsChart title="DAU" data={growth.data?.dau || []} icon={<Activity size={16} />} gradient="from-[#151517]0 to-[#68686c]" loading={growth.loading} />
            <AnalyticsChart title="New Users" data={growth.data?.newUsers || []} icon={<UserPlus size={16} />} gradient="from-green-500 to-emerald-600" loading={growth.loading} />
          </div>
          <CohortTable cohorts={(cohorts.data || []) as any} loading={cohorts.loading} />
        </div>
      )}

      {/* ======================== PRODUCT DASHBOARD ======================== */}
      {activeTab === 'product' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2  gap-3">
            <MetricCard label="Engagement Rate" value={(product.data?.engagementRate == null ? '—' : formatPercentage(product.data?.engagementRate))} icon={<Activity size={18} className="text-white" />} color="from-theme-accent-classic to-theme-accent-dark" loading={product.loading} />
            <MetricCard label="Posts" value={(product.data?.contentBreakdown?.posts == null ? '—' : formatNumber(product.data?.contentBreakdown?.posts))} icon={<Eye size={18} className="text-white" />} color="from-[#151517]0 to-[#68686c]" loading={product.loading} />
            <MetricCard label="Videos" value={(product.data?.contentBreakdown?.videos == null ? '—' : formatNumber(product.data?.contentBreakdown?.videos))} icon={<Eye size={18} className="text-white" />} color="from-[#151517]0 to-theme-accent-dark" loading={product.loading} />
            <MetricCard label="Live Streams" value={(product.data?.contentBreakdown?.liveStreams == null ? '—' : formatNumber(product.data?.contentBreakdown?.liveStreams))} icon={<Eye size={18} className="text-white" />} color="from-green-500 to-emerald-600" loading={product.loading} />
          </div>
          <AnalyticsChart title="Session Duration" data={product.data?.sessionDuration || []} icon={<Clock size={16} />} gradient="from-[#151517]0 to-[#68686c]" suffix=" min" loading={product.loading} />
          <FunnelChart steps={(funnel.data || []) as any} loading={funnel.loading} />
        </div>
      )}

      {/* ======================== OPERATIONS DASHBOARD ======================== */}
      {activeTab === 'operations' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2  gap-3">
            <MetricCard label="Avg API Latency" value={operations.data?.averageLatency == null ? '—' : `${operations.data.averageLatency.toFixed(0)}ms`} icon={<Zap size={18} className="text-white" />} color="from-theme-accent-award to-theme-accent-award-deep" loading={operations.loading} />
            <MetricCard label="Error Rate" value={(operations.data?.errorRate == null ? '—' : formatPercentage(operations.data?.errorRate))} icon={<Activity size={18} className="text-white" />} color="from-red-500 to-theme-accent-dark" loading={operations.loading} />
            <MetricCard label="Cache Hit Rate" value="--" icon={<Target size={18} className="text-white" />} color="from-green-500 to-emerald-600" />
          </div>
          <AnalyticsChart title="API Latency (ms)" data={operations.data?.apiLatency || []} icon={<Zap size={16} />} gradient="from-theme-accent-award to-theme-accent-award-deep" suffix=" ms" loading={operations.loading} />
        </div>
      )}

      {/* ======================== CREATOR DASHBOARD ======================== */}
      {activeTab === 'creator' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2  gap-3">
            <MetricCard label="Profile Views" value={(creator.data?.profileViews == null ? '—' : formatNumber(creator.data?.profileViews))} icon={<Eye size={18} className="text-white" />} color="from-[#151517]0 to-[#68686c]" loading={creator.loading} />
            <MetricCard label="Followers (Net)" value={(creator.data?.followers?.net == null ? '—' : formatNumber(creator.data?.followers?.net))} icon={<Users size={18} className="text-white" />} color="from-[#151517]0 to-theme-accent-dark" loading={creator.loading} />
            <MetricCard label="Earnings" value={(creator.data?.earnings == null ? '—' : formatCurrency(creator.data?.earnings))} icon={<DollarSign size={18} className="text-white" />} color="from-green-500 to-emerald-600" loading={creator.loading} />
            <MetricCard label="Followers Gained" value={(creator.data?.followers?.gained == null ? '—' : formatNumber(creator.data?.followers?.gained))} icon={<UserPlus size={18} className="text-white" />} color="from-teal-500 to-[#68686c]" loading={creator.loading} />
          </div>
          <AnalyticsChart title="Watch Time" data={creator.data?.watchTime || []} icon={<Clock size={16} />} gradient="from-[#151517]0 to-theme-accent-dark" suffix=" min" loading={creator.loading} />

          {/* Demographics */}
          {creator.data?.demographics && (
            <section className="vc-panel p-4">
              <div className="flex items-center gap-2 mb-4">
                <Globe size={16} className="text-[#c8c8cc]" />
                <h3 className="text-sm font-bold text-white">Audience Demographics</h3>
              </div>
              <div className="grid grid-cols-1  gap-6">
                <div>
                  <h4 className="text-xs text-gray-400 mb-2">Top Countries</h4>
                  <div className="space-y-2">
                    {(creator.data.demographics.countries || []).slice(0, 5).map(([country, count]: [string, number], i: number) => (
                      <ProgressBar key={i} label={country} value={count} max={creator.data.demographics.countries?.[0]?.[1] || 1} color="from-[#151517]0 to-[#68686c]" />
                    ))}
                  </div>
                </div>
                <div>
                  <h4 className="text-xs text-gray-400 mb-2">Devices</h4>
                  <div className="space-y-2">
                    {(creator.data.demographics.devices || []).map(([device, count]: [string, number], i: number) => (
                      <ProgressBar key={i} label={device} value={count} max={creator.data.demographics.devices?.[0]?.[1] || 1} color="from-[#151517]0 to-theme-accent-dark" />
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {/* ======================== CONTENT DASHBOARD ======================== */}
      {activeTab === 'content' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2  gap-3">
            <MetricCard label="Posts" value={(product.data?.contentBreakdown?.posts == null ? '—' : formatNumber(product.data?.contentBreakdown?.posts))} icon={<Eye size={18} className="text-white" />} color="from-[#151517]0 to-[#68686c]" loading={product.loading} />
            <MetricCard label="Videos" value={(product.data?.contentBreakdown?.videos == null ? '—' : formatNumber(product.data?.contentBreakdown?.videos))} icon={<Eye size={18} className="text-white" />} color="from-[#151517]0 to-theme-accent-dark" loading={product.loading} />
            <MetricCard label="Live Streams" value={(product.data?.contentBreakdown?.liveStreams == null ? '—' : formatNumber(product.data?.contentBreakdown?.liveStreams))} icon={<Eye size={18} className="text-white" />} color="from-green-500 to-emerald-600" loading={product.loading} />
            <MetricCard label="Stories" value={(product.data?.contentBreakdown?.stories == null ? '—' : formatNumber(product.data?.contentBreakdown?.stories))} icon={<Eye size={18} className="text-white" />} color="from-orange-500 to-red-600" loading={product.loading} />
          </div>

          {/* Top Content */}
          <section className="vc-panel p-4">
            <div className="flex items-center gap-2 mb-4">
              <Eye size={16} className="text-theme-accent-classic" />
              <h3 className="text-sm font-bold text-white">Top Performing Content</h3>
            </div>
            <div className="vc-table-scroll" role="region" aria-label="Analytics records" tabIndex={0}>
              <table className="vc-table w-full">
                <thead>
                  <tr className="text-gray-500 text-[11px] uppercase tracking-wider border-b border-white/[0.06]">
                    <th className="text-left py-3 px-2 font-medium">#</th>
                    <th className="text-left py-3 px-2 font-medium">Type</th>
                    <th className="text-right py-3 px-2 font-medium">Views</th>
                    <th className="text-right py-3 px-2 font-medium">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {(topContent.data || []).slice(0, 10).map((c, i) => (
                    <tr key={i} className="border-b border-white/[0.04] hover:bg-white/[0.02]">
                      <td className="py-3 px-2 text-gray-400">{i + 1}</td>
                      <td className="py-3 px-2">
                        <span className="px-2 py-0.5 rounded-full text-[10px] bg-white/10 text-gray-300">
                          {c.targetType || 'unknown'}
                        </span>
                      </td>
                      <td className="py-3 px-2 text-right text-white">{formatNumber(c.count ?? 0)}</td>
                      <td className="py-3 px-2 text-right text-green-400">{formatCurrency(c.value ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ======================== TRAFFIC DASHBOARD ======================== */}
      {activeTab === 'traffic' && (
        <div className="space-y-6">
          <section className="vc-panel p-4">
            <div className="flex items-center gap-2 mb-4">
              <Globe size={16} className="text-[#c8c8cc]" />
              <h3 className="text-sm font-bold text-white">Traffic Sources</h3>
            </div>
            <div className="space-y-2">
              {trafficSources.data?.sources && Object.entries(trafficSources.data.sources)
                .sort(([, a], [, b]) => b - a)
                .map(([source, count], i) => {
                  const total = trafficSources.data?.total || 1;
                  return (
                    <div key={i} className="flex items-center gap-3">
                      <span className="text-xs text-white capitalize w-24 truncate">{source.replace(/_/g, ' ')}</span>
                      <div className="flex-1 h-2 rounded-full bg-white/10 overflow-hidden">
                        <div className="h-full rounded-full bg-gradient-to-r from-green-500 to-emerald-600"
                          style={{ width: `${(count / total) * 100}%` }} />
                      </div>
                      <span className="text-[10px] text-gray-400 w-16 text-right">{((count / total) * 100).toFixed(1)}%</span>
                      <span className="text-[10px] text-gray-500 w-16 text-right">{formatNumber(count)}</span>
                    </div>
                  );
                })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}