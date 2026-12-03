'use client';

/* ═══════════════════════════════════════════════════════════════
   Language & Region Settings
   Selection drives the real i18n system (useI18n.setLocale → dynamic
   translation load + cookie/localStorage) and persists the account
   preference to the backend so it follows the user across devices.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import VantaLogo from '@/components/ui/VantaLogo';
import { useAuth } from '@/context/AuthContext';
import { useI18n } from '@/lib/i18n/context';
import { locales, localeNames, type Locale } from '@/lib/i18n/config';
import { apiGet, apiPut } from '@/lib/apiClient';
import { useToast } from '@/components/ui/Toast';
import { useLocalizedUiText } from '@/lib/i18n/useLocalizedUiText';

const LANGUAGES: { value: string; label: string }[] = locales.map((code) => ({
  value: code,
  label: localeNames[code as Locale] || code,
}));

export default function LanguageSettingsPage() {
  const { token } = useAuth();
  const toast = useToast();
  const { localePreference, setLocale } = useI18n();
  const tr = useLocalizedUiText();
  const chosenLocally = useRef(false);

  const [selected, setSelected] = useState<string>('en');
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [ready, setReady] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    setSelected(localePreference);
  }, [localePreference]);

  useEffect(() => {
    setReady(false); chosenLocally.current=false;
    if (!token) return;
    let cancel = false;
    const controller = new AbortController();
    apiGet<{ language?: string }>('/api/settings/privacy', token, { skipCache: true, signal: controller.signal })
      .then((data) => {
        if (cancel || chosenLocally.current) return;
        setReady(true);
        if (!data?.language) return;
        // If the account has a saved language different from the current one,
        // switch the app to it.
        const canonical = data.language==='system'?'system':locales.find(code => code.toLowerCase() === data.language?.toLowerCase());
        if (!canonical) return;
        if (canonical !== localePreference) void setLocale(canonical);
        setSelected(canonical);
      })
      .catch(() => { if (!cancel) toast.error('Could not load saved language'); });
    return () => {
      cancel = true; controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hydrate once on open
  }, [token]);

  const chooseLanguage = async (value: string) => {
    const canonical = value==='system'?'system':locales.find(code => code === value);
    if (!canonical || !token || pending.current) return;
    pending.current = true;
    chosenLocally.current = true;
    setSaving(true);
    try {
      await apiPut('/api/settings/privacy', { language: canonical }, token);
      await setLocale(canonical);
      setSelected(canonical);
    } catch { toast.error('Could not save language', 'Please try again.'); }
    finally { pending.current = false; setSaving(false); }
  };

  return (
    <div className="space-y-6 pb-24">
      <PageHeader
        sticky
        bleed
        title="App language"
        back="/settings/language"
      />

      <div className="-mt-2">
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          {tr('Choose your display language. Supported translations are loaded from the VANTA translation set.')}
        </p>
      </div>

      <div className="flex flex-col items-center gap-2 rounded-xl bg-[var(--surface)] p-5"><VantaLogo size={48}/><span className="text-xs text-[var(--text-secondary)]">App language</span></div>
      <input type="search" aria-label="Search languages" placeholder="Search languages" value={query} onChange={event => setQuery(event.target.value)} className="settings-input w-full" />
      <div className="space-y-1">
        {!query.trim()&&<><p className="text-xs font-medium text-[var(--settings-accent-text)]">Suggested</p><button type="button" disabled={!ready||saving} onClick={()=>void chooseLanguage('system')} aria-pressed={selected==='system'} className="flex min-h-14 w-full items-center justify-between text-sm"><span>System default</span>{selected==='system'&&<Check size={18} className="text-[var(--settings-accent-text)]"/>}</button><p className="pt-3 text-xs font-medium text-[var(--settings-accent-text)]">All languages</p></>}
          {LANGUAGES.slice().sort((a,b)=>a.label.localeCompare(b.label)).filter(lang => (lang.label + ' ' + lang.value).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).map(lang => (
            <button key={lang.value} type="button" disabled={!ready || saving} aria-pressed={selected===lang.value} onClick={()=>void chooseLanguage(lang.value)} className="flex min-h-14 w-full items-center gap-3 px-2 text-start text-sm text-[var(--text-primary)] hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-[var(--active)] disabled:opacity-50">
              <span className="flex-1">{lang.label}</span>
              {selected===lang.value && <Check size={18} className="text-[var(--settings-accent-text)]" aria-hidden="true" />}
            </button>
          ))}
          {saving && <Loader2 role="status" aria-label="Saving language" className="mx-auto h-5 w-5 animate-spin text-[var(--settings-accent-text)]" />}
      </div>

      <div className="flex items-center gap-2 px-1">
        <Check size={13} className="shrink-0 text-[var(--settings-accent-text)]" aria-hidden="true" />
        <p className="text-xs text-[var(--text-secondary)]">
          {tr('Your language selection updates supported screens immediately. Some screens remain in English until translations are completed.')}
        </p>
      </div>
    </div>
  );
}