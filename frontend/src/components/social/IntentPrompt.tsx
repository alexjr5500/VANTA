'use client';

import { Suspense, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bookmark, Heart, MessageCircle, Repeat2, Share2, UserPlus, Users } from 'lucide-react';
import VantaPopup from '@/components/ui/VantaPopup';
import { labels, postActions, type Action, type PostAction } from '@/lib/socialIntent';
import { blockSuspendedAction } from '@/lib/suspensionActions';

type Props = {
  name: string;
  kind: 'follow' | 'join' | 'post';
  done?: Partial<Record<Action, boolean>>;
  confirm: (_action: Action) => void | Promise<void>;
};
const icons = { follow: UserPlus, join: Users, like: Heart, repost: Repeat2, bookmark: Bookmark, reply: MessageCircle, share: Share2 };
const completed = { follow: 'Already following', join: 'Already joined', like: 'Already liked', repost: 'Already reposted', bookmark: 'Already bookmarked', reply: '', share: '' };

export default function IntentPrompt(props: Props) {
  return <Suspense fallback={null}><Prompt {...props}/></Suspense>;
}

function Prompt({ name, kind, done, confirm }: Props) {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const lock = useRef(false);
  const actions = params.getAll('intent');
  const action = actions[0] as Action;
  if (actions.length !== 1 || (kind === 'post' ? !postActions.includes(action as PostAction) : action !== kind)) return null;
  const Icon = icons[action];
  const close = () => {
    if (lock.current) return;
    const query = new URLSearchParams(params.toString());
    query.delete('intent');
    router.replace(pathname + (query.size ? '?' + query : ''), { scroll: false });
  };
  async function accept() {
    if (lock.current || done?.[action] || blockSuspendedAction()) return;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      await confirm(action);
      if (action === 'reply') return;
      // Clean the current history entry without replacing an in-flight navigation.
      if (location.pathname === pathname && new URLSearchParams(location.search).get('intent') === action) {
        const url = new URL(location.href);
        url.searchParams.delete('intent');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    } catch { setError(true); }
    finally { lock.current = false; setBusy(false); }
  }
  const subject = kind === 'post' ? 'this post by @' + name : kind === 'follow' ? '@' + name : name;
  const verb = action === 'reply' ? 'Reply to' : labels[action];
  return <VantaPopup placement="bottom" title={done?.[action] ? completed[action] : verb + ' ' + subject + '?'} onClose={close}>
    <Icon className="mb-4" size={28} aria-hidden/>
    {error && <p role="alert" className="mb-3 text-sm">Couldn’t complete this action. Please try again.</p>}
    <div className="flex gap-3">
      <button type="button" disabled={busy} onClick={close} className="min-h-12 flex-1 rounded-full bg-[var(--surface-hover)] font-semibold">{done?.[action] ? 'Close' : 'Cancel'}</button>
      {!done?.[action] && <button type="button" onClick={() => void accept()} disabled={busy} className="min-h-12 flex-1 rounded-full bg-[var(--text-primary)] font-semibold text-[var(--background)] disabled:opacity-60">
        {busy ? 'Please wait…' : action === 'reply' ? 'Write reply' : action === 'share' ? 'Choose where' : labels[action]}
      </button>}
    </div>
  </VantaPopup>;
}
