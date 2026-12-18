'use client';
import { useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';

const changed = 'vanta:celebrations-preference';
export function useCelebrationPreference() {
  const { user, token } = useAuth();
  const key = user?.id && token ? 'vanta_celebrations_v1:' + user.id : null;
  const [snapshot, setSnapshot] = useState<{ key: string | null; enabled: boolean }>({ key: null, enabled: false });
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    const read = () => {
      try { setSnapshot({ key, enabled: !!key && localStorage.getItem(key) === 'on' }); }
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
      if (enabled) localStorage.setItem(key, 'on');
      else localStorage.removeItem(key);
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
