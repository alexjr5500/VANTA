'use client';

import { Gift } from 'lucide-react';
import { ToggleRow } from '@/components/settings/SettingsUI';
import { useLocalizedUiText } from '@/lib/i18n/useLocalizedUiText';
import { useCelebrations } from './CelebrationProvider';

export default function CelebrationPreferences() {
  const { ready, enabled, setEnabled, error } = useCelebrations();
  const tr = useLocalizedUiText();

  return (
    <section aria-labelledby="appearance-celebrations" className="space-y-1">
      <h2 id="appearance-celebrations" className="text-sm font-semibold text-[var(--text-primary)]">{tr('Seasons & Celebrations')}</h2>
      <ToggleRow
        icon={Gift}
        title={tr('Show seasonal celebrations')}
        description={tr('Show cultural, religious and festive greetings, branding and avatar frames on this device. Turn off at any time. Your account colours and badges stay the same.')}
        checked={enabled}
        disabled={!ready}
        onChange={setEnabled}
      />
      {error && <p role="alert" className="px-2 py-2 text-sm text-[var(--text-secondary)]">{error}</p>}
    </section>
  );
}
