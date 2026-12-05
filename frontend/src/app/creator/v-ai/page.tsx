'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { localChatAvailable } from './local-chat';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useVAiAccess } from '@/lib/useVAiAccess';
import VAiWorkspace from './workspace';
import VAiModelManagerButton from './model-manager-button';
import VAiLiveWorkspace from './live-workspace';
import VAiVoiceWorkspace from './voice-workspace';
import VAiResearchWorkspace from './research-workspace';
import VAiDocumentWorkspace from './document-workspace';
import VAiImageWorkspace from './image-workspace';
import PersistentVAiWorkspace from './persistent-workspace';

function VAiScreenState({children}:{children:React.ReactNode}) {
  return <div className="flex h-full min-h-0 flex-col bg-[var(--background)]" style={{paddingTop:'var(--vanta-edge-safe-top, env(safe-area-inset-top, 0px))',paddingBottom:'var(--vanta-visible-safe-bottom, env(safe-area-inset-bottom, 0px))'}}>
    <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3"><Link href="/discover" aria-label="Back to Discover" className="grid h-11 w-11 place-items-center rounded-full"><ArrowLeft size={22}/></Link><h1 className="font-semibold">V-Ai</h1><div className="ml-auto"><VAiModelManagerButton/></div></header>
    <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
  </div>;
}
export default function VAiPage() {
  const { token, user } = useAuth();
  const access = useVAiAccess(token);
  const [local,setLocal] = useState<boolean|null>(null);
  useEffect(()=>{setLocal(localChatAvailable());},[]);
  if (local === null || access.state === 'checking') return <VAiScreenState><p role="status" className="p-6 text-console-text-2">Checking V-Ai access…</p></VAiScreenState>;
  if (access.state !== 'allowed' || !user || !token) return <VAiScreenState><section className="vc-panel p-6"><h2 className="text-lg font-semibold">V-Ai is unavailable</h2><p className="mt-2 text-sm text-console-text-2">This workspace is not enabled for your session. Return to Creator Studio or try again later.</p><a href="/creator" className="mt-4 inline-block text-console-gold underline">Back to Creator Studio</a></section></VAiScreenState>;
  if (local) return <VAiWorkspace key={'local:'+token} token={token} inference localMode/>;
  if (access.inference && !access.consentGranted) return <VAiScreenState><section className="vc-panel mx-auto max-w-lg p-6"><h2 className="text-lg font-semibold">Enable AI features to chat</h2><p className="mt-2 text-sm text-console-text-2">V-Ai sends your chat messages to {access.provider === 'groq' ? 'Groq' : access.provider === 'openai' ? 'OpenAI' : 'the configured AI provider'} to generate responses. You can grant or withdraw AI consent in Privacy Center.</p><a href="/privacy-center?tab=consent" className="vc-focus mt-4 inline-flex min-h-11 items-center rounded-lg bg-console-gold px-4 font-semibold text-console-gold-fg">Open Privacy Center</a><a href="/discover" className="mt-3 block text-sm text-console-text-2 underline">Back to Discover</a></section></VAiScreenState>;
  if (access.provider === 'groq') return <VAiWorkspace key={token} token={token} inference={access.inference} models={access.models} provider="groq" images={access.images} voice={access.voice} documents={access.documents}/>;
  return <VAiScreenState><div key={token} className="space-y-3">
    {access.liveVoice && <VAiLiveWorkspace token={token}/>}
    {access.voice && <VAiVoiceWorkspace token={token}/>}
    {access.webResearch && <VAiResearchWorkspace token={token} deep={access.deepResearch}/>}
    {access.documents && <VAiDocumentWorkspace token={token}/>}
    {access.images && <VAiImageWorkspace token={token} editing={access.imageEditing}/>}
    {access.history && access.inference ? <PersistentVAiWorkspace token={token} models={access.models}/> : <VAiWorkspace token={token} inference={access.inference} models={access.models} provider={access.provider}/>}
  </div></VAiScreenState>;
}
