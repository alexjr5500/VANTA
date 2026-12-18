'use client';
import { Gift } from 'lucide-react';
import { SettingsGroup, ToggleRow } from '@/components/settings/SettingsUI';
import { useCelebrationPreference } from './celebrationPreference';

export default function CelebrationPreferences() {
  const { ready, enabled, setEnabled, error } = useCelebrationPreference();
  return <SettingsGroup icon={Gift} title="Seasons & Celebrations" description="Optional cultural, religious and festive celebrations in Discover. Your account colours and badges stay the same.">
    <ToggleRow title="Show seasonal greetings" description="Opt in to eligible celebrations on this device. Turn off at any time." checked={enabled} disabled={!ready} onChange={setEnabled} />
    {error && <p role="alert" className="px-2 py-2 text-sm text-[var(--text-secondary)]">{error}</p>}
  </SettingsGroup>;
}
