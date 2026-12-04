import { API_BASE_URL, authHeaders } from './api';
export class VAiRetryError extends Error {
  constructor(message:string, public readonly retryAfterSeconds:number) { super(message); }
}
export class VAiRequestError extends Error {
  constructor(message:string,public readonly status:number){super(message);}
}
export type VAiMessage = { role: 'user' | 'assistant'; content: string };
export async function streamVAi(token: string, model: string, messages: VAiMessage[], signal: AbortSignal, onDelta: (text: string) => void) {
  return streamRequest(token,'/api/creator/v-ai/chat',{model,messages},signal,onDelta);
}
export function streamVAiDocument(token:string,documents:{name:string;text:string}[],question:string,signal:AbortSignal,onDelta:(text:string)=>void){
 return streamRequest(token,'/api/creator/v-ai/documents/analyze',{documents,question},signal,onDelta);
}
async function streamRequest(token:string,path:string,body:object,signal:AbortSignal,onDelta:(text:string)=>void){
  const res = await fetch(API_BASE_URL + path, {
    method: 'POST', signal, cache: 'no-store', headers: { ...authHeaders(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 429 && data.code === 'VAI_COOLDOWN' && Number.isSafeInteger(data.retryAfterSeconds) && data.retryAfterSeconds >= 1 && data.retryAfterSeconds <= 90) {
      throw new VAiRetryError(typeof data.error === 'string' ? data.error : 'Free V-Ai is temporarily rate limited.',data.retryAfterSeconds);
    }
    throw new VAiRequestError(typeof data.error === 'string' ? data.error : 'V-Ai is unavailable',res.status);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === 'delta' && typeof event.text === 'string') onDelta(event.text);
        if (event.type === 'done') return {retryAfterSeconds:Number.isSafeInteger(event.retryAfterSeconds) && event.retryAfterSeconds >= 1 && event.retryAfterSeconds <= 90 ? event.retryAfterSeconds as number : 0};
        if (event.type === 'error') throw new Error('Response interrupted or incomplete');
      }
      if (buffer.length > 262144) throw new Error('Invalid stream');
    }
    throw new Error('Response ended unexpectedly');
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
