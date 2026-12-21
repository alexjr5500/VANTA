'use client';
import ActionLinks from '@/components/social/ActionLinks';

import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, Share2 } from 'lucide-react';
import { apiGet } from '@/lib/apiClient';
import { openHomeProfilePostShare } from '@/lib/homeProfilePostShare';
import { useToast } from './Toast';
import VantaPopup from './VantaPopup';

type ShareData = { shareUrl: string; qrCode: string };

export default function ShareLinkPopup({ title, name, endpoint, token, description, onClose }: {
  title: string; name: string; endpoint: string; token?: string; description?: string; onClose: () => void;
}) {
  const toast = useToast();
  const [data, setData] = useState<ShareData | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setError(false); setCopied(false);
    apiGet<ShareData>(endpoint, token, { skipCache: true, signal: controller.signal })
      .then(value => {
        if (!value?.shareUrl || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value.qrCode)) throw new Error('Sharing unavailable');
        const url = new URL(value.shareUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid link');
        if (!controller.signal.aborted) setData(value);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [endpoint, token, attempt]);

  const copy = async () => {
    if (!data || copied) return;
    try { await navigator.clipboard.writeText(data.shareUrl); setCopied(true); }
    catch { toast.error('Could not copy link', 'Select and copy the link shown in the popup.'); }
  };
  const share = async () => {
    if (!data || sharing) return;
    setSharing(true);
    try { await openHomeProfilePostShare(data.shareUrl, name + ' on VANTA'); }
    catch (reason) { if (!(reason instanceof Error && reason.name === 'AbortError')) toast.error('Sharing unavailable', 'Use Copy link instead.'); }
    finally { setSharing(false); }
  };
  return <VantaPopup title={title} onClose={onClose}>
    {error ? <div role="alert" className="space-y-3 text-sm text-[var(--text-secondary)]"><p>Unable to generate a sharing link. Please try again.</p><button type="button" onClick={() => setAttempt(a => a + 1)} className="min-h-11 text-[var(--active)]">Try again</button></div>
      : !data ? <p role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-[var(--text-secondary)]"><Loader2 size={18} className="animate-spin"/>Generating QR code…</p>
      : <div className="space-y-4 text-center">
        <p className="break-words text-sm font-medium">{name}</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={data.qrCode} alt={'Scan to open ' + name + ' on VANTA'} width={208} height={208} className="mx-auto rounded-xl bg-white"/>
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{description || 'Scan using your camera or share this profile link.'}</p>
        <p className="select-all break-all rounded-xl border border-[var(--border)] bg-[var(--background)] p-3 text-xs text-[var(--text-secondary)]">{data.shareUrl}</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => void copy()} disabled={copied} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[var(--border)] text-sm font-semibold">{copied ? <Check size={17}/> : <Copy size={17}/>}<span aria-live="polite">{copied ? 'Copied' : 'Copy link'}</span></button>
          <button type="button" disabled={sharing} onClick={() => void share()} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[var(--active)] text-sm font-semibold text-[var(--active-foreground)] disabled:opacity-50"><Share2 size={17}/>Share</button>
        </div>
        {endpoint.startsWith('/api/communities/discover/') && <ActionLinks kind="join" target={endpoint.split('?')[0].split('/').pop() || ''}/>}
        {endpoint.startsWith('/api/profiles/public/') && name.startsWith('@') && <ActionLinks kind="follow" target={name.slice(1)}/>}
      </div>}
  </VantaPopup>;
}
