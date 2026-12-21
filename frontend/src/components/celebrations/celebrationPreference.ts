'use client';
import { useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';

const changed = 'vanta:celebrations-preference';

// The legacy setting removed the key when turned off. An absent value now
// uses the new default; a stored 'off' is an explicit, durable opt-out.
// Unknown values and unreadable storage fail closed.
export function readCelebrationPreference(storage: Pick<Storage, 'getItem'>, key: string | null): boolean {
  if (!key) return false;
  try {
    const saved = storage.getItem(key);
    return saved === null || saved === 'on';
  } catch {
    return false;
  }
}

export function writeCelebrationPreference(storage: Pick<Storage, 'setItem'>, key: string, enabled: boolean) {
  storage.setItem(key, enabled ? 'on' : 'off');
}

export function useCelebrationPreference() {
  const { user, token } = useAuth();
  const key = user?.id && token ? 'vanta_celebrations_v1:' + user.id : null;
  const [snapshot, setSnapshot] = useState<{ key: string | null; enabled: boolean }>({ key: null, enabled: false });
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    const read = () => {
      try { setSnapshot({ key, enabled: !!key && readCelebrationPreference(localStorage, key) }); }
      catch { setSnapshot({ key, enabled: false }); }
    };
    read();
    window.addEventListener('storage', read);
    window.addEventListener(changed, read);
    return () => { window.removeEventListener('storage', read); window.removeEventListener(changed, read); };
  }, [key]);
  const setEnabled = (enabled: boolean) => {
    if (!key) return;
    try {
      writeCelebrationPreference(localStorage, key, enabled);
      setSnapshot({ key, enabled });
      setError('');
      window.dispatchEvent(new Event(changed));
    } catch {
      if (!enabled) setSnapshot({ key, enabled: false });
      setError('Could not save your preference on this device.');
    }
  };
  return { ready: !!key && snapshot.key === key, enabled: !!key && snapshot.key === key && snapshot.enabled, setEnabled, error, key };
}
