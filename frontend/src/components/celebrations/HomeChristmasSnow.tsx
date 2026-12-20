'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { startHomeSnowCycle } from '@/lib/homeChristmasSnow';

// Per-device-session, per viewer and event. The in-memory fallback keeps
// navigation from replaying bursts even when session storage is unavailable.
const lastBursts = new Map<string, number>();
const storageKey = (scope: string) => 'vanta_home_snow_v1:' + scope;

function readLastBurst(scope: string): number | null {
  const memory = lastBursts.get(scope) ?? null;
  try {
    const raw = window.sessionStorage.getItem(storageKey(scope));
    const stored = raw === null ? null : Number(raw);
    if (stored !== null && Number.isFinite(stored) && stored >= 0) {
      return memory === null ? stored : Math.max(memory, stored);
    }
  } catch { /* Keep the in-memory fallback. */ }
  return memory;
}

function recordBurst(scope: string, timestamp: number) {
  lastBursts.set(scope, timestamp);
  try { window.sessionStorage.setItem(storageKey(scope), String(timestamp)); }
  catch { /* The in-memory record still prevents replay within this session. */ }
}

const flakes = Array.from({ length: 13 }, (_, i) => ({
  left: (i * 37 + 9) % 100,
  size: 7 + (i % 4) * 2,
  delay: (i % 7) * 280,
  time: 4100 + (i % 5) * 330,
  drift: (i % 2 === 0 ? 1 : -1) * (14 + (i % 3) * 8),
}));

/** Decorations never alter feed layout, trap input, or run off Home. */
export default function HomeChristmasSnow({ scope }: { scope: string | null }) {
  const [visibleScope, setVisibleScope] = useState<string | null>(null);

  useEffect(() => {
    if (!scope) {
      setVisibleScope(null);
      return;
    }

    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    let stopCycle: (() => void) | undefined;
    const stop = () => {
      stopCycle?.();
      stopCycle = undefined;
      setVisibleScope(null);
    };
    const sync = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine || motionPreference.matches) {
        stop();
        return;
      }
      if (!stopCycle) {
        stopCycle = startHomeSnowCycle({
          readLastBurst: () => readLastBurst(scope),
          recordBurst: timestamp => recordBurst(scope, timestamp),
          onVisible: visible => setVisibleScope(visible ? scope : null),
        });
      }
    };

    document.addEventListener('visibilitychange', sync);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    // Old Android WebViews expose the deprecated listener methods only.
    if (motionPreference.addEventListener) motionPreference.addEventListener('change', sync);
    else motionPreference.addListener(sync);
    sync();

    return () => {
      stop();
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
      if (motionPreference.removeEventListener) motionPreference.removeEventListener('change', sync);
      else motionPreference.removeListener(sync);
    };
  }, [scope]);

  if (!scope || visibleScope !== scope) return null;

  return (
    <div data-vanta-home-snow="" aria-hidden="true" className="vanta-home-christmas-snow">
      {flakes.map((flake, i) => (
        <span key={i} className="vanta-home-christmas-snowflake" style={{
          '--snow-left': flake.left + '%',
          '--snow-size': flake.size + 'px',
          '--snow-time': flake.time + 'ms',
          '--snow-delay': flake.delay + 'ms',
          '--snow-drift': flake.drift + 'px',
        } as CSSProperties}>❄︎</span>
      ))}
    </div>
  );
}
