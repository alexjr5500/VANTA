'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, Copy, Mail, Pencil, Share2, User, X } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import Avatar from '@/components/ui/Avatar';
import { copyVantaUid, formatVantaUid, isVantaUid, shareVantaUid } from '@/lib/vantaUid';
import { SettingsGroup, SettingsLink } from '@/components/settings/SettingsUI';
import { useAuth } from '@/context/AuthContext';
import { apiGet, apiPost, apiPut } from '@/lib/apiClient';
import { blockSuspendedAction } from '@/lib/suspensionActions';
import { useLocalizedUiText } from '@/lib/i18n/useLocalizedUiText';
import './account-information.css';

interface AccountInformation {
  username: string;
  email?: string | null;
}
type Editor = 'username' | 'email';

export default function AccountInformationPage() {
  const { user, token } = useAuth();
  return <AccountInformationContent key={user?.id || 'signed-out'} token={token} />;
}

function AccountInformationContent({ token }: { token: string | null }) {
  const { user, getAccessToken, revalidateAccount } = useAuth();
  const tr = useLocalizedUiText();
  const [profile, setProfile] = useState<AccountInformation | null>(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState('');
  const [uidRecord, setUidRecord] = useState<{ uid: string; token: string } | null>(null);
  const [uidError, setUidError] = useState(false);
  const [sharing, setSharing] = useState(false);
  const alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (!token) { setProfile(null); setLoading(false); return; }
    setLoading(true);
    setError(false);
    const controller = new AbortController();
    apiGet<any>('/api/profiles/me', token, { skipCache: true, signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return;
        const data = value?.profile || value?.data || value;
        if (!data || typeof data.username !== 'string') throw new Error('Account information unavailable');
        setProfile(data);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token, revision]);

  useEffect(() => {
    setUidRecord(null);
    setUidError(false);
    setSharing(false);
    if (!token) return;
    const controller = new AbortController();
    apiGet<{ uid: string }>('/api/profiles/me/uid', token, { skipCache: true, signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        if (!isVantaUid(result?.uid)) throw new Error('UID unavailable');
        setUidRecord({ uid: result.uid, token });
      })
      .catch(() => { if (!controller.signal.aborted) setUidError(true); });
    return () => controller.abort();
  }, [token, revision]);

  const uid = uidRecord?.token === token ? uidRecord?.uid : undefined;
  const uidAction = async (action: 'copy' | 'share') => {
    if (!uid || !token || token !== getAccessToken() || sharing) return;
    setSharing(true);
    setNotice('');
    try {
      if (action === 'copy') {
        await copyVantaUid(uid);
        if (alive.current && token === getAccessToken()) setNotice('UID copied');
      } else await shareVantaUid(uid);
    } catch (reason) {
      if ((reason as Error)?.name !== 'AbortError' && alive.current && token === getAccessToken()) {
        setNotice(action === 'copy' ? 'Could not copy UID. Try again.' : 'Could not share UID. Use Copy instead.');
      }
    } finally {
      if (alive.current && token === getAccessToken()) setSharing(false);
    }
  };

  const username = profile?.username || user?.username || '';
  const email = profile?.email ?? user?.email ?? '';
  const open = (type: Editor) => {
    if (!token || !user || blockSuspendedAction()) return;
    setNotice('');
    setEditor(type);
  };
  const saved = (type: Editor, value: string, requestToken: string) => {
    if (!alive.current || requestToken !== getAccessToken()) return;
    setProfile(previous => ({ username: previous?.username || username, email: previous?.email ?? email, [type]: value }));
    setEditor(null);
    setNotice(type === 'username' ? 'Username updated' : 'Email address updated and verified');
    setRevision(previous => previous + 1);
    // AuthContext performs its own session generation/identity checks.
    void revalidateAccount().catch(() => {});
  };
  const rowClass = 'flex min-h-[56px] w-full items-center gap-3.5 px-2 py-3 text-left hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)] disabled:opacity-50';
  return (
    <div className="space-y-2 pb-24">
      <PageHeader sticky bleed title="Account information" back="/settings/account" />
      <section className="space-y-3 px-2 pb-4 pt-4" aria-labelledby="vanta-uid-label">
        {user && <div className="mb-5 flex items-center gap-3">
          <Avatar src={user.avatarUrl || user.avatar} userId={user.id} size="lg" name={user.fullName || username} alt={username} />
          <div className="min-w-0">
            <p className="truncate text-base font-semibold">{user.fullName || username}</p>
            <p className="truncate text-sm text-[var(--text-secondary)]">@{username}</p>
          </div>
        </div>}
        <h2 id="vanta-uid-label" className="text-sm font-semibold text-[var(--text-secondary)]">{tr('VANTA UID')}</h2>
        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-3">
          {uid ? <>
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <span className="select-text whitespace-nowrap text-xl font-semibold tabular-nums tracking-wide">{formatVantaUid(uid)}</span>
              <button type="button" onClick={() => void uidAction('copy')} disabled={sharing} className="flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--settings-accent-text)] disabled:opacity-50">
                <Copy size={17} aria-hidden="true" />{tr('Copy')}
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">{tr('Your permanent account identifier.')}</p>
          </> : <p role="status" className="py-2 text-sm text-[var(--text-secondary)]">
            {tr(uidError ? 'VANTA UID unavailable.' : token ? 'Loading UID…' : 'Sign in to see your UID.')}
            {uidError && <button type="button" className="ml-2 min-h-11 underline" onClick={() => setRevision(value => value + 1)}>{tr('Try again')}</button>}
          </p>}
        </div>
        {uid && <button type="button" onClick={() => void uidAction('share')} disabled={sharing} className="flex min-h-11 items-center gap-2 text-sm font-semibold text-[var(--settings-accent-text)] disabled:opacity-50">
          <Share2 size={18} aria-hidden="true" />{tr('Share UID')}
        </button>}
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{tr('Your UID stays the same even if you change your username. Share it without showing your email or phone number.')}</p>
      </section>
      <SettingsGroup>
        <button type="button" className={rowClass} disabled={!token || !user || !username} onClick={() => open('username')}>
          <User size={21} strokeWidth={1.8} className="shrink-0 text-[var(--text-primary)]" aria-hidden="true" />
          <span className="flex-1 text-sm font-medium">{tr('Username')}</span>
          <span className="max-w-[40%] truncate text-xs text-[var(--text-secondary)]">{username ? '@' + username : ''}</span>
          <ChevronRight size={15} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
        </button>
        <button type="button" className={rowClass} disabled={!token || !user} onClick={() => open('email')}>
          <Mail size={21} strokeWidth={1.8} className="shrink-0 text-[var(--text-primary)]" aria-hidden="true" />
          <span className="flex-1 text-sm font-medium">{tr('Email address')}</span>
          <span className="max-w-[40%] truncate text-xs text-[var(--text-secondary)]">{email}</span>
          <ChevronRight size={15} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
        </button>
        <SettingsLink href="/profile/editprofile" icon={Pencil} title="Edit profile" description="Name, bio, photo and cover" />
      </SettingsGroup>
      {loading && <p role="status" className="px-2 text-xs text-[var(--text-secondary)]">{tr('Refreshing account information…')}</p>}
      {error && <p role="alert" className="px-2 text-sm text-[var(--text-secondary)]">{tr('Could not load account information.')} <button type="button" className="min-h-11 underline text-[var(--settings-accent-text)]" onClick={() => setRevision(value => value + 1)}>{tr('Try again')}</button></p>}
      {notice && <p role="status" className="px-2 text-sm text-[var(--settings-accent-text)]">{tr(notice)}</p>}
      {editor && token && <AccountEditor key={editor} type={editor} username={username} email={profile?.email || ''} token={token} onClose={() => setEditor(null)} onSaved={saved} />}
    </div>
  );
}

function AccountEditor({ type, username, email, token, onClose, onSaved }: {
  type: Editor;
  username: string;
  email: string;
  token: string;
  onClose: () => void;
  onSaved: (type: Editor, value: string, token: string) => void;
}) {
  const tr = useLocalizedUiText();
  const { getAccessToken } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const alive = useRef(false);
  const [value, setValue] = useState(type === 'username' ? username : email);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [verified, setVerified] = useState('');
  const [checking, setChecking] = useState(false);
  const normalized = value.trim().toLowerCase();
  const validUsername = /^[a-z0-9_.]{3,30}$/.test(normalized);
  const changed = normalized !== username.toLowerCase();

  useEffect(() => {
    alive.current = true;
    const node = dialog.current;
    node?.showModal();
    return () => { alive.current = false; node?.close(); };
  }, []);

  useEffect(() => {
    if (type !== 'username') return;
    setVerified('');
    setChecking(false);
    if (!changed || !validUsername) return;
    const controller = new AbortController();
    setChecking(true);
    const timer = window.setTimeout(() => {
      apiGet<any>('/api/auth/check-username?username=' + encodeURIComponent(normalized), token, { skipCache: true, signal: controller.signal })
        .then(result => {
          if (controller.signal.aborted) return;
          if (result?.available === true || result?.data?.available === true) setVerified(normalized);
          else setError('Username is already taken.');
        })
        .catch(() => { if (!controller.signal.aborted) setError('Could not check username availability. Edit the username to retry.'); })
        .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    }, 450);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [type, normalized, changed, validUsername, token]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current || token !== getAccessToken() || blockSuspendedAction()) return;
    if (type === 'username' && (!changed || !validUsername || verified !== normalized)) return;
    if (type === 'email' && (pendingEmail ? !/^\d{6}$/.test(code) : !/^\S+@\S+\.\S+$/.test(value.trim()) || !password)) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    const current = () => alive.current && token === getAccessToken();
    try {
      if (type === 'username') {
        await apiPut('/api/profiles/me', { username: normalized }, token);
        if (current()) onSaved(type, normalized, token);
      } else if (!pendingEmail) {
        await apiPost('/api/settings/account/email-change/request', { email: value.trim(), currentPassword: password }, token);
        if (current()) { setPendingEmail(value.trim()); setPassword(''); setCode(''); }
      } else {
        const response = await apiPost<{ email: string }>('/api/settings/account/email-change/verify', { code }, token);
        if (current()) onSaved(type, response.email || pendingEmail, token);
      }
    } catch (reason) {
      if (current()) setError((reason as Error)?.message || 'Could not save your changes. Try again.');
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const inputClass = 'min-h-12 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--background)] px-3 text-base text-[var(--text-primary)] outline-none focus:border-[var(--active)]';
  return (
    <dialog ref={dialog} aria-labelledby="account-editor-title" className="vanta-account-editor bg-[var(--surface)] text-[var(--text-primary)]"
      onCancel={event => { event.preventDefault(); if (!inFlight.current) onClose(); }}
      onClick={event => { if (event.target === event.currentTarget && !inFlight.current) onClose(); }}>
      <div className="space-y-4 p-5">
        <div aria-hidden="true" className="mx-auto h-1 w-9 rounded-full bg-[var(--text-muted)]" />
        <header className="flex items-center justify-between gap-3">
          <h2 id="account-editor-title" className="text-lg font-semibold">{tr(type === 'username' ? 'Change username' : pendingEmail ? 'Verify email address' : 'Change email address')}</h2>
          <button type="button" disabled={busy} onClick={onClose} aria-label={tr('Close')} className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-[var(--surface-hover)]"><X size={20} /></button>
        </header>
        <form className="space-y-4" onSubmit={submit}>
          {type === 'username' ? <>
            <label className="block space-y-2 text-sm">
              <span>{tr('Username')}</span>
              <input className={inputClass} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={30} disabled={busy} value={value} onChange={event => { setValue(event.target.value.replace(/^@/, '').toLowerCase()); setError(''); }} />
            </label>
            <p role="status" className="text-xs text-[var(--text-secondary)]">{tr(!validUsername ? 'Use 3–30 letters, numbers, underscores or periods.' : checking ? 'Checking availability…' : changed && verified === normalized ? 'Username is available.' : 'Your username is how people find you.')}</p>
          </> : pendingEmail ? <>
            <p className="break-words text-sm text-[var(--text-secondary)]">{tr('Enter the six-digit code sent to')} {pendingEmail}. {tr('The code expires in 10 minutes.')}</p>
            <label className="block space-y-2 text-sm"><span>{tr('Verification code')}</span><input className={inputClass} inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={busy} value={code} onChange={event => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }} /></label>
          </> : <>
            <label className="block space-y-2 text-sm"><span>{tr('New email address')}</span><input className={inputClass} type="email" autoComplete="email" required disabled={busy} value={value} onChange={event => { setValue(event.target.value); setError(''); }} /></label>
            <label className="block space-y-2 text-sm"><span>{tr('Current password')}</span><input className={inputClass} type="password" autoComplete="current-password" required disabled={busy} value={password} onChange={event => { setPassword(event.target.value); setError(''); }} /></label>
          </>}
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          <button type="submit" disabled={busy || (type === 'username' ? !changed || !validUsername || verified !== normalized || checking : pendingEmail ? code.length !== 6 : !value.trim() || !password)} className="btn-accent min-h-12 w-full disabled:opacity-50">{tr(busy ? 'Please wait…' : type === 'username' ? 'Save' : pendingEmail ? 'Verify email' : 'Send verification code')}</button>
          {pendingEmail && <button type="button" disabled={busy} className="min-h-11 w-full text-sm text-[var(--text-secondary)]" onClick={() => { setPendingEmail(''); setCode(''); setError(''); }}>{tr('Change email or request a new code')}</button>}
        </form>
      </div>
    </dialog>
  );
}
