"use client";
import { useEffect, useRef } from 'react';
import { API_BASE_URL } from '@/lib/api';
import { useNativeSettings } from '@/lib/nativeSettings';
import { androidInstallationKey, androidVersionKey, launchReceiptKey, shouldRecordAndroidLaunch, validAndroidVersion } from '@/lib/androidLaunch';

export default function AndroidLaunchTelemetry({ consent, token }: { consent: boolean; token?: string | null }) {
  const { settings, android } = useNativeSettings();
  const version = settings?.versionCode;
  const busy = useRef(false);
  useEffect(() => {
    if (!consent || !android || !validAndroidVersion(version)) return;
    let cancelled = false;
    const controller = new AbortController();
    async function record() {
      if (cancelled || busy.current || !validAndroidVersion(version)) return;
      try {
        if (localStorage.getItem('vanta_cookie_analytics_consent') !== 'granted') return;
        let installation = localStorage.getItem(androidInstallationKey);
        if (!installation || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(installation)) {
          installation = crypto.randomUUID();
          localStorage.setItem(androidInstallationKey, installation);
        }
        if (!shouldRecordAndroidLaunch(android, consent, version, localStorage.getItem(androidVersionKey), installation)) return;
        busy.current = true;
        const response = await fetch(API_BASE_URL + '/api/analytics/android/launch', {
          method: 'POST', credentials: 'include', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-vanta-analytics-consent': 'granted', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
          body: JSON.stringify({ installation, versionCode: version }),
        });
        // A consent denial returns 204; only a durable server acknowledgement counts.
        if (response.status === 200 && (await response.json()).success === true && !cancelled) {
          localStorage.setItem(androidVersionKey, launchReceiptKey(installation, version));
        }
      } catch { /* Retry later without blocking VANTA. */ }
      finally { busy.current = false; }
    }
    void record();
    window.addEventListener('online', record);
    const interval = window.setInterval(record, 60000);
    return () => { cancelled = true; controller.abort(); window.removeEventListener('online', record); window.clearInterval(interval); };
  }, [android, consent, token, version]);
  return null;
}
