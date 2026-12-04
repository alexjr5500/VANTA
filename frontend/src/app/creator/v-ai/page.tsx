'use client';
import { useAuth } from '@/context/AuthContext';
import { useVAiAccess } from '@/lib/useVAiAccess';
import VAiWorkspace from './workspace';
import VAiLiveWorkspace from './live-workspace';
import VAiVoiceWorkspace from './voice-workspace';
import VAiResearchWorkspace from './research-workspace';
import VAiDocumentWorkspace from './document-workspace';
import VAiImageWorkspace from './image-workspace';
import PersistentVAiWorkspace from './persistent-workspace';

export default function VAiPage() {
  const { token, user } = useAuth();
  const access = useVAiAccess(token);
  if (access.state === 'checking') return <p role="status" className="p-6 text-console-text-2">Checking V-Ai access…</p>;
  if (access.state !== 'allowed' || !user || !token) return <section className="vc-panel p-6"><h2 className="text-lg font-semibold">V-Ai is unavailable</h2><p className="mt-2 text-sm text-console-text-2">This workspace is not enabled for your session. Return to Creator Studio or try again later.</p><a href="/creator" className="mt-4 inline-block text-console-gold underline">Back to Creator Studio</a></section>;
  if (access.inference && !access.consentGranted) return <section className="vc-panel mx-auto max-w-lg p-6"><h2 className="text-lg font-semibold">Enable AI features to chat</h2><p className="mt-2 text-sm text-console-text-2">V-Ai sends your chat messages to {access.provider === 'groq' ? 'Groq' : access.provider === 'openai' ? 'OpenAI' : 'the configured AI provider'} to generate responses. You can grant or withdraw AI consent in Privacy Center.</p><a href="/privacy-center?tab=consent" className="vc-focus mt-4 inline-flex min-h-11 items-center rounded-lg bg-console-gold px-4 font-semibold text-console-gold-fg">Open Privacy Center</a><a href="/discover" className="mt-3 block text-sm text-console-text-2 underline">Back to Discover</a></section>;
  return <div key={token} className="space-y-3">
    {access.liveVoice && <VAiLiveWorkspace token={token}/>}
    {access.voice && <VAiVoiceWorkspace token={token}/>}
    {access.webResearch && <VAiResearchWorkspace token={token} deep={access.deepResearch}/>}
    {access.documents && <VAiDocumentWorkspace token={token}/>}
    {access.images && <VAiImageWorkspace token={token} editing={access.imageEditing}/>}
    {access.provider !== 'groq' && access.history && access.inference ? <PersistentVAiWorkspace token={token} models={access.models}/> : <VAiWorkspace token={token} inference={access.inference} models={access.models} provider={access.provider}/>}
  </div>;
}
