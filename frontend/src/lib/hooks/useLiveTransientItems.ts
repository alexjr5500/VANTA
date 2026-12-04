'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { appendLiveTransientItem, expireLiveTransientItems, nextLiveTransientExpiry, type LiveTransientEntry } from '../liveTransientItems';

/** One pending timeout per visual channel, even during a reaction flood.
 * Expiration and eviction affect decorative items only, not persisted events. */
export function useLiveTransientItems<T>(scope: string, limit: number, lifetime: number) {
  const [state, setState] = useState<{ scope: string; entries: LiveTransientEntry<T>[] }>({ scope, entries: [] });
  const add = useCallback((item: T) => {
    const now = performance.now();
    setState(previous => ({
      scope,
      entries: appendLiveTransientItem(previous.scope === scope ? previous.entries : [], item, now, lifetime, limit),
    }));
  }, [scope, limit, lifetime]);
  const expiry = state.scope === scope ? nextLiveTransientExpiry(state.entries) : undefined;
  useEffect(() => {
    if (expiry === undefined) return;
    let timer: number;
    const expire = () => {
      const now = performance.now();
      if (now < expiry) {
        timer = window.setTimeout(expire, Math.max(1, Math.ceil(expiry - now)));
        return;
      }
      setState(previous => {
        if (previous.scope !== scope) return previous;
        const entries = expireLiveTransientItems(previous.entries, now);
        return entries === previous.entries ? previous : { scope, entries };
      });
    };
    timer = window.setTimeout(expire, Math.max(1, Math.ceil(expiry - performance.now())));
    return () => window.clearTimeout(timer);
  }, [scope, expiry]);
  const items = useMemo(() => state.scope === scope ? state.entries.map(entry => entry.item) : [], [scope, state]);
  return [items, add] as const;
}
