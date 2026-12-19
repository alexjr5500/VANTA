'use client';
import { Gift } from 'lucide-react';
import { SettingsGroup, ToggleRow } from '@/components/settings/SettingsUI';
import { useCelebrations } from './CelebrationProvider';

export default function CelebrationPreferences() {
  const { ready, enabled, setEnabled, error } = useCelebrations();
  return <SettingsGroup icon={Gift} title="Seasons & Celebrations" description="Optional cultural, religious and festive greetings, decorative branding and your own avatar frame in Home, Discover and Profile. Your account colours and badges stay the same.">
    <ToggleRow title="Show seasonal celebrations" description="Opt in to eligible celebrations on this device. Turn off at any time." checked={enabled} disabled={!ready} onChange={setEnabled} />
    {error && <p role="alert" className="px-2 py-2 text-sm text-[var(--text-secondary)]">{error}</p>}
  </SettingsGroup>;
}
