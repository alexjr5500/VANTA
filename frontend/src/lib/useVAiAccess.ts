'use client';
import { useEffect, useState } from 'react';
import { apiGet } from './apiClient';

export type VAiAccessState = 'checking' | 'allowed' | 'unavailable';
type Access = { token: string; state: VAiAccessState; inference?: boolean; provider?: 'groq' | 'openai' | 'selfhosted'; consentGranted?: boolean; models?: string[]; history?: boolean; images?: boolean; imageEditing?: boolean; documents?: boolean; webResearch?: boolean; deepResearch?: boolean; voice?: boolean; liveVoice?: boolean };
export function useVAiAccess(token: string | null | undefined) {
  const [result, setResult] = useState<Access | null>(null);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setResult({ token, state: 'checking' });
    void apiGet<{ allowed: boolean; mode: string; inference: boolean; provider?: 'groq' | 'openai' | 'selfhosted'; consentGranted?: boolean; models?: string[]; history?: boolean; images?: boolean; imageEditing?: boolean; documents?: boolean; webResearch?: boolean; deepResearch?: boolean; voice?: boolean; liveVoice?: boolean }>('/api/creator/v-ai/access', token, { skipCache: true, signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setResult({ token, state: data.allowed === true && (data.mode === 'preview' || data.mode === 'chat') ? 'allowed' : 'unavailable', inference: data.mode === 'chat' && data.inference === true, provider: data.provider, consentGranted: data.consentGranted === true, models: data.models, history: data.history === true, images: data.images === true, imageEditing: data.imageEditing === true, documents: data.documents === true, webResearch: data.webResearch === true, deepResearch: data.deepResearch === true, voice: data.voice === true, liveVoice: data.liveVoice === true });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ token, state: 'unavailable' });
      });
    return () => controller.abort();
  }, [token]);
  return { state: !token ? 'unavailable' : result?.token === token ? result.state : 'checking' , inference: Boolean(token && result?.token === token && result.inference), provider: token && result?.token === token ? result.provider : undefined, consentGranted: Boolean(token && result?.token === token && result.consentGranted), history: Boolean(token && result?.token === token && result.history), images: Boolean(token && result?.token === token && result.images), imageEditing: Boolean(token && result?.token === token && result.imageEditing), documents: Boolean(token && result?.token === token && result.documents), webResearch: Boolean(token && result?.token === token && result.webResearch), deepResearch: Boolean(token && result?.token === token && result.deepResearch), voice: Boolean(token && result?.token === token && result.voice), liveVoice: Boolean(token && result?.token === token && result.liveVoice), models: token && result?.token === token ? result.models ?? [] : [] } as { state: VAiAccessState; inference: boolean; provider?: 'groq' | 'openai' | 'selfhosted'; consentGranted: boolean; models: string[]; history: boolean; images: boolean; imageEditing: boolean; documents: boolean; webResearch: boolean; deepResearch: boolean; voice: boolean; liveVoice: boolean };
}
