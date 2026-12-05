'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { setSuspensionSession, SUSPENSION_DIALOG_EVENT } from '@/lib/suspensionActions';

export default function SuspensionActionDialog() {
  const { user, token, revalidateAccount } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const suspended = user?.status === 'SUSPENDED';

  useLayoutEffect(() => {
    setSuspensionSession(token, suspended);
    return () => setSuspensionSession(null, false);
  }, [token, suspended]);

  useEffect(() => { setOpen(false); }, [user?.id]);
  useEffect(() => { if (!token) setOpen(false); }, [token]);

  useEffect(() => {
    const onRestricted = (event: Event) => {
      setOpen(true);
      if ((event as CustomEvent<{ revalidate?: boolean }>).detail?.revalidate) {
        void revalidateAccount().catch(() => {});
      }
    };
    window.addEventListener(SUSPENSION_DIALOG_EVENT, onRestricted);
    return () => window.removeEventListener(SUSPENSION_DIALOG_EVENT, onRestricted);
  }, [revalidateAccount]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog ref={dialog} aria-labelledby="suspension-action-title" aria-describedby="suspension-action-copy"
      onCancel={() => setOpen(false)} onClose={() => setOpen(false)}
      className="m-auto max-h-[calc(100dvh_-_32px)] w-[82%] max-w-[420px] overflow-y-auto rounded-[28px] border-0 bg-[var(--surface)] px-6 pb-5 pt-6 text-[var(--text-primary)] shadow-none backdrop:bg-black/70">
      <h2 id="suspension-action-title" className="text-base font-semibold">Suspended</h2>
      <p id="suspension-action-copy" className="mt-4 text-sm leading-relaxed text-[var(--text-secondary)]">Your account{user?.username ? ` (@${user.username})` : ''} is currently suspended. You can browse VANTA, but cannot perform this action. For more information, view the notice or submit an appeal.</p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <button type="button" autoFocus onClick={() => setOpen(false)} className="min-h-11 rounded-lg px-3 text-sm font-semibold">Dismiss</button>
        <button type="button" onClick={() => { setOpen(false); router.push('/account/suspended'); }} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-[var(--vanta-gold)]">Submit appeal</button>
      </div>
    </dialog>
  );
}
