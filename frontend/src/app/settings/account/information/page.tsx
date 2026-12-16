'use client';

import { useEffect, useState } from 'react';
import { Mail, Pencil, User } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { SettingsGroup, SettingsLink } from '@/components/settings/SettingsUI';
import { useAuth } from '@/context/AuthContext';
import { apiGet } from '@/lib/apiClient';

interface AccountInformation {
  username: string;
  email?: string | null;
}

export default function AccountInformationPage() {
  const { token } = useAuth();
  const [profile, setProfile] = useState<AccountInformation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    setProfile(null);
    setError(false);
    setLoading(Boolean(token));
    if (!token) return;
    let active = true;
    apiGet<AccountInformation>('/api/profiles/me', token, { skipCache: true })
      .then(data => { if (active) setProfile(data); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, revision]);

  return (
    <div className="space-y-2 pb-24">
      <PageHeader sticky bleed title="Account information" back="/settings/account" />
      {loading && <p role="status" className="px-2 text-xs text-[var(--text-secondary)]">Loading account information…</p>}
      {error && <p role="alert" className="px-2 text-sm text-[var(--text-secondary)]">Could not load account information. <button type="button" className="min-h-11 underline text-[var(--settings-accent-text)]" onClick={() => setRevision(value => value + 1)}>Try again</button></p>}
      <SettingsGroup>
        <SettingsLink href="/profile/editprofile" icon={User} title="Username" value={profile?.username ? '@' + profile.username : undefined} />
        <SettingsLink href="/settings/security" icon={Mail} title="Email address" value={profile?.email || undefined} />
        <SettingsLink href="/profile/editprofile" icon={Pencil} title="Edit profile" description="Name, bio, photo and cover" />
      </SettingsGroup>
    </div>
  );
}
