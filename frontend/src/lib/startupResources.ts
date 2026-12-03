import { isConstrainedNetwork, type NetworkHints } from './networkBudget';
import { readContentPrefs } from './useContentPrefs';
import { registerServiceWorker } from './pushClient';

const MAX_ITEMS = 48;
const WARM_DELAY_MS = 5000;
const PUBLIC_ASSETS = ['/branding/pwa-192.png', '/sounds/vanta-ringtone.mp3'];

export function startupAssetUrls(entries: readonly { name: string }[], origin: string): string[] {
  const urls = new Set<string>();
  for (const entry of entries) {
    try {
      const u = new URL(entry.name, origin);
      if (u.origin !== origin || u.username || u.password || u.search || u.hash) continue;
      if (!/^\/_next\/static\/(?:chunks|css|media)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*[a-f0-9]{16,}[A-Za-z0-9_.-]*\.(?:js|css|woff2?)$/.test(u.pathname)) continue;
      urls.add(u.href);
      if (urls.size >= MAX_ITEMS) break;
    } catch { /* ignore malformed entries */ }
  }
  return [...urls];
}

export function canWarmStartupResources(online: boolean, visible: boolean, lowerData: boolean, connection?: NetworkHints): boolean {
  return online && visible && !lowerData && !isConstrainedNetwork(connection);
}

/** Best effort only: no new startup dependency, permissions, or private data. */
export function scheduleStartupResources(): () => void {
  if (process.env.NODE_ENV !== 'production') return () => {};
  const abort = new AbortController();
  const eligible = () => !abort.signal.aborted && canWarmStartupResources(
    navigator.onLine, document.visibilityState === 'visible', readContentPrefs().lowerData,
    (navigator as Navigator & { connection?: NetworkHints }).connection,
  );
  const run = async () => {
    if (!eligible()) return;
    // Existing push worker; registering it does not request notification access.
    if ('serviceWorker' in navigator) {
      const registration = await registerServiceWorker();
      if (!eligible()) return;
      const urls = startupAssetUrls(performance.getEntriesByType('resource'), location.origin);
      const send = () => {
        if (eligible() && urls.length) registration?.active?.postMessage({ type: 'vanta-warm-startup-assets', urls });
      };
      if (registration?.active) send();
      else if (registration) {
        // First install: wait only while this foreground session is eligible.
        void navigator.serviceWorker.ready.then(send).catch(() => {});
      }
    }
    for (const path of PUBLIC_ASSETS) {
      if (!eligible()) break;
      try {
        const response = await fetch(path, { credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'default', signal: abort.signal });
        if (response.ok) await response.arrayBuffer();
      } catch { /* normal on restricted storage or connectivity */ }
    }
  };
  const timer = window.setTimeout(() => { void run().catch(() => {}); }, WARM_DELAY_MS);
  // Cancel speculative work when the user leaves the foreground or network changes.
  const connection = (navigator as Navigator & { connection?: EventTarget }).connection;
  const cancelIfIneligible = () => { if (!eligible()) abort.abort(); };
  document.addEventListener('visibilitychange', cancelIfIneligible);
  window.addEventListener('offline', cancelIfIneligible);
  connection?.addEventListener?.('change', cancelIfIneligible);
  return () => {
    window.clearTimeout(timer);
    abort.abort();
    document.removeEventListener('visibilitychange', cancelIfIneligible);
    window.removeEventListener('offline', cancelIfIneligible);
    connection?.removeEventListener?.('change', cancelIfIneligible);
  };
}
