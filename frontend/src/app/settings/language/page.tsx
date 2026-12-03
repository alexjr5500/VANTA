'use client';

import PageHeader from '@/components/ui/PageHeader';
import { SettingsLink } from '@/components/settings/SettingsUI';
import { useI18n } from '@/lib/i18n/context';
import { localeNames } from '@/lib/i18n/config';

export default function LanguagesPage() {
  const {locale,localePreference}=useI18n();
  return <div className="space-y-4 pb-24">
    <PageHeader sticky bleed title="Languages" back="/settings" />
    <SettingsLink href="/settings/language/app" title="App language" value={localePreference==='system'?'System default':localeNames[locale]} />
    <SettingsLink href="/settings/language/content" title="Content languages" />
    <p className="px-1 text-xs leading-relaxed text-[var(--text-secondary)]">Choose which languages you prefer for recommended content.</p>
  </div>;
}
