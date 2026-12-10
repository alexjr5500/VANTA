import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
const base = 'https://api.globalping.io/v1/measurements';
export const targets = [
  ['primary', 'vanta-nu.vercel.app', '/login'],
  ['fallback', 'vanta-frontend-production-26cc360d.up.railway.app', '/login'],
  ['api', 'vanta-production-7f6d.up.railway.app', '/health/ready'],
];
export const countries = ['NG', 'ZA', 'GB', 'US', 'SG'];
export function classify(country, measurement) {
  if (measurement.status !== 'finished') return { outcome: 'monitor-unavailable' };
  const rows = (measurement.results || []).filter(row => row.probe?.country === country);
  if (!rows.length) return { outcome: 'no-regional-probe' };
  const result = rows[0].result;
  if (!result || result.status === 'in-progress') return { outcome: 'monitor-unavailable' };
  const status = Number(result.statusCode) || null;
  return {
    outcome: result.status === 'finished' && status >= 200 && status < 300 ? 'reachable' : 'probe-failed',
    status, city: rows[0].probe.city || null, latencyMs: result.timings?.total ?? null,
  };
}
async function request(url, options = {}) {
  const r = await fetch(url, { ...options, signal: AbortSignal.timeout(12000), redirect: 'error' });
  if (!r.ok) throw new Error('monitor HTTP ' + r.status);
  return r.json();
}
async function measure(name, target, path) {
  try {
    const created = await request(base, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'http', target, locations: countries.map(country => ({ country, limit: 1 })),
        measurementOptions: { protocol: 'HTTPS', request: { method: 'GET', path } } }) });
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(created.id || '')) throw new Error('invalid measurement id');
    for (let i = 0; i < 12; i++) {
      const m = await request(base + '/' + created.id);
      if (m.status === 'finished') return countries.map(country => ({ service: name, country, ...classify(country, m) }));
      await delay(3000);
    }
    throw new Error('monitor deadline exceeded');
  } catch (error) {
    return countries.map(country => ({ service: name, country, outcome: 'monitor-unavailable', reason: error.message }));
  }
}
export async function run() {
  const rows = (await Promise.all(targets.map(x => measure(...x)))).flat();
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), rows }, null, 2));
  const failed = rows.filter(r => r.outcome === 'probe-failed');
  const unavailable = rows.filter(r => r.outcome !== 'reachable' && r.outcome !== 'probe-failed');
  if (failed.length) console.error('Regional HTTPS failures: ' + failed.map(r => r.service + '/' + r.country).join(', '));
  if (unavailable.length) console.error('Incomplete monitoring coverage: ' + unavailable.map(r => r.service + '/' + r.country).join(', '));
  // Fail the run for either incomplete coverage or failed probes, clearly
  // distinguishing monitor failures from application reachability failures.
  return failed.length || unavailable.length ? 1 : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await run();
