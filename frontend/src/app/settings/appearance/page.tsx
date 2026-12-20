'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Globe2, Heart, MessageCircle, Monitor, Repeat2, Share } from 'lucide-react';
import CelebrationPreferences from '@/components/celebrations/CelebrationPreferences';
import PageHeader from '@/components/ui/PageHeader';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { useTheme, type Accent, type Density } from '@/context/ThemeContext';
import { useAccessibility } from '@/context/AccessibilityContext';
import { SettingsLink, ToggleRow } from '@/components/settings/SettingsUI';
import { blockSuspendedAction } from '@/lib/suspensionActions';
import { apiGet, apiPut } from '@/lib/apiClient';
import { normalizeAccent } from '@/lib/appearanceAccent';
import { useLocalizedUiText } from '@/lib/i18n/useLocalizedUiText';
import { cn } from '@/lib/utils';

const accentOptions = [
  { value: 'gold', label: 'Gold', swatch: 'bg-[#c9a227]' },
  { value: 'violet', label: 'Violet Purple', swatch: 'bg-[#a78bfa]' },
  { value: 'sapphire', label: 'Sapphire Blue', swatch: 'bg-[#60a5fa]' },
  { value: 'emerald', label: 'Emerald Green', swatch: 'bg-[#34d399]' },
  { value: 'ruby', label: 'Ruby Red', swatch: 'bg-[#f87171]' },
  { value: 'rose', label: 'Rose Quartz', swatch: 'bg-[#f472b6]' },
  { value: 'platinum', label: 'Platinum Silver', swatch: 'bg-[#cbd5e1]' },
] satisfies { value: Accent; label: string; swatch: string }[];

const densityOptions = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' },
] satisfies { value: Density; label: string }[];

const focusStyle = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--active-bright)]';
const headingStyle = 'text-sm font-semibold text-[var(--text-primary)]';

export default function AppearanceSettingsPage() {
  const { token } = useAuth();
  const toast = useToast();
  const tr = useLocalizedUiText();
  const { accent, setAccent, density, setDensity } = useTheme();
  const { reducedMotion, toggleReducedMotion } = useAccessibility();
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const busy = useRef(false);

  // Keep account preferences authoritative; the preview reflects confirmed changes.
  useEffect(() => {
    setReady(false);
    setLoadError(false);
    if (!token) return;
    let cancel = false;
    const controller = new AbortController();
    apiGet<{ accent?: string; density?: string }>('/api/settings/privacy', token, { skipCache: true, signal: controller.signal })
      .then((data) => {
        if (cancel) return;
        if (!data) {
          setLoadError(true);
          return;
        }
        const savedAccent = normalizeAccent(data.accent);
        if (savedAccent) setAccent(savedAccent);
        if (data.density === 'compact' || data.density === 'comfortable') setDensity(data.density);
        setReady(true);
      })
      .catch(() => { if (!cancel) setLoadError(true); });
    return () => { cancel = true; controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hydrate on account change or retry
  }, [token, loadAttempt]);

  const persistAppearance = async (patch: { accent?: Accent; density?: Density }) => {
    if (!ready || !token || busy.current) return;
    if (blockSuspendedAction()) return;
    busy.current = true;
    setSaving(true);
    try {
      await apiPut('/api/settings/privacy', patch, token);
      if (patch.accent) setAccent(patch.accent);
      if (patch.density) setDensity(patch.density);
    } catch {
      toast.error('Could not save appearance', 'Please try again.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const currentAccent = accentOptions.find(option => option.value === accent) ?? accentOptions[0];
  const currentDensity = densityOptions.find(option => option.value === density) ?? densityOptions[0];
  const compact = density === 'compact';

  return (
    <div>
      <PageHeader sticky bleed title="Appearance" back="/settings" className="backdrop-blur-none" />

      <div className="mx-auto flex w-full max-w-xl flex-col gap-7 pb-4 pt-5">
        <div className="flex flex-col gap-6">
          <section aria-labelledby="appearance-accent" className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 id="appearance-accent" className={headingStyle}>{tr('Accent Color')}</h2>
              <span className="text-sm text-[var(--text-secondary)]" aria-live="polite">
                {tr(currentAccent.label)}
              </span>
            </div>
            <div className="grid grid-cols-4 items-center justify-items-center gap-y-2 min-[360px]:grid-cols-7" role="group" aria-labelledby="appearance-accent" aria-busy={saving || (!ready && !loadError)}>
              {accentOptions.map(option => {
                const active = accent === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={tr(option.label)}
                    title={tr(option.label)}
                    aria-pressed={active}
                    disabled={!ready || saving}
                    onClick={() => { if (!active) void persistAppearance({ accent: option.value }); }}
                    className={cn('grid h-[46px] w-[44px] place-items-center rounded-full disabled:cursor-not-allowed', focusStyle)}
                  >
                    <span className={cn('grid h-8 w-8 place-items-center rounded-full text-[#111820]', option.swatch)}>
                      {active && <Check size={18} strokeWidth={2.8} aria-hidden="true" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="appearance-density" className="space-y-2">
            <h2 id="appearance-density" className={headingStyle}>{tr('Display density')}</h2>
            <div role="group" aria-labelledby="appearance-density" aria-busy={saving || (!ready && !loadError)} className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--surface)] p-1">
              {densityOptions.map(option => {
                const active = density === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    disabled={!ready || saving}
                    onClick={() => { if (!active) void persistAppearance({ density: option.value }); }}
                    className={cn('min-h-[44px] rounded-lg px-2 py-2 text-sm font-medium leading-tight disabled:cursor-not-allowed', focusStyle, active
                      ? 'bg-[var(--surface-active)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]')}
                  >
                    <span className="flex flex-wrap items-center justify-center gap-1.5">
                      {active && <Check size={14} className="shrink-0 text-[var(--active-bright)]" strokeWidth={2.5} aria-hidden="true" />}
                      {tr(option.label)}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="appearance-preview" className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 id="appearance-preview" className={headingStyle}>{tr('Preview')}</h2>
              <span role="status" className="text-xs text-[var(--text-secondary)]">
                {saving ? tr('Saving…') : !ready && !loadError ? tr('Loading…') : ''}
              </span>
            </div>
            <div
              role="img"
              aria-label={`${tr('Appearance preview')}: ${tr(currentAccent.label)}, ${tr(currentDensity.label)}`}
              className={cn('flex flex-col rounded-xl bg-[var(--surface)]', compact ? 'gap-2.5 p-3' : 'gap-4 p-4')}
            >
              <div aria-hidden="true" className="flex items-center gap-2.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--active)] text-base font-bold text-[var(--active-foreground)]">V</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-tight text-[var(--text-primary)]">VANTA</p>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">@vanta</p>
                </div>
                <span className="shrink-0 rounded-full bg-[var(--active)] px-3 py-1.5 text-xs font-semibold text-[var(--active-foreground)]">{tr('Follow')}</span>
              </div>
              <p aria-hidden="true" className="text-sm leading-relaxed text-[var(--text-primary)]">{tr('Your world. Your connections.')}</p>
              <div aria-hidden="true" className="flex items-center justify-between gap-4 pr-1 text-[var(--text-secondary)]">
                <Heart size={19} className="text-[var(--active-bright)]" fill="currentColor" />
                <MessageCircle size={19} />
                <Repeat2 size={19} />
                <Share size={18} />
              </div>
            </div>
            {loadError && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--text-secondary)]">
                <p role="alert">{tr('Could not load saved appearance')}</p>
                <button type="button" onClick={() => setLoadAttempt(attempt => attempt + 1)} className={cn('min-h-[44px] rounded-lg px-2 font-medium text-[var(--active-bright)]', focusStyle)}>
                  {tr('Try again')}
                </button>
              </div>
            )}
          </section>
        </div>

        <section aria-labelledby="appearance-preferences" className="space-y-1">
          <h2 id="appearance-preferences" className={headingStyle}>{tr('Preferences')}</h2>
          <ToggleRow
            icon={Monitor}
            title={tr('Reduce motion')}
            description={tr('Minimize animations across the app.')}
            checked={reducedMotion}
            onChange={toggleReducedMotion}
          />
          <SettingsLink href="/settings/language" icon={Globe2} title="Language & Region" />
        </section>
        <CelebrationPreferences />
      </div>
    </div>
  );
}
