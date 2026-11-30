"use client";
import { useAndroidLaunchSummary, useGoMineSummary } from '@/lib/hooks/useAnalytics';

export default function AndroidLaunchMetrics() {
  const summary = useAndroidLaunchSummary();
  const campaign = useGoMineSummary();
  return <><section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
    <div className="flex items-center justify-between gap-3">
      <h2 className="font-semibold">Android app adoption · 30 days</h2>
      <button type="button" className="min-h-11 px-3 text-sm underline" onClick={() => void summary.refresh()}>Refresh</button>
    </div>
    {summary.loading ? <p role="status">Loading Android analytics…</p> : summary.error || !summary.data ? <p role="status">Android analytics unavailable.</p> : <>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div><p className="text-xs">First observed app launches</p><p className="text-2xl font-semibold">{summary.data.firstSeen.toLocaleString()}</p></div>
        <div><p className="text-xs">Distinct app/version observations</p><p className="text-2xl font-semibold">{summary.data.versionSeen.toLocaleString()}</p></div>
      </div>
      <h3 className="mt-4 text-sm font-medium">Observed versions (top 20)</h3>
      <ul className="mt-2 space-y-1 text-sm">{summary.data.versions.map(v => <li key={v.versionCode ?? "unknown"} className="flex justify-between"><span>{v.versionCode ? "0.1." + v.versionCode : "Unknown"}</span><span>{v.count.toLocaleString()}</span></li>)}</ul>
    </>}
    <p className="mt-3 text-xs text-[var(--text-secondary)]">Consent-based, self-reported app observations, not verified installs or unique people. WebView storage resets can count again. APK asset downloads are reported separately in GitHub Releases.</p>
  </section><section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"><h2 className="font-semibold">GoMine campaign · 30 days</h2><button type="button" onClick={() => void campaign.refresh()}>Refresh</button>{campaign.loading ? <p>Loading campaign analytics…</p> : campaign.error || !campaign.data ? <p>Campaign analytics unavailable.</p> : <div className="grid grid-cols-2 gap-3"><div>APK download clicks: {campaign.data.clicks}</div><div>Attributed accounts: {campaign.data.registrations}</div><div>Registration / click ratio: {campaign.data.registrationToClickRatio === null ? '—' : campaign.data.registrationToClickRatio.toFixed(1) + '%'}</div></div>}<p className="text-xs">Self-reported campaign codes and consented clicks; not verified installs or matched conversions. Ratio can exceed 100%.</p></section></>;
}
