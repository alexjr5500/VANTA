import type { VAiMessage } from './vAiStream';

// Free (Groq) V-Ai chat sends a bounded recent window instead of the whole
// transcript. Keep these bounds in sync with GROQ_CHAT_CONTEXT_BYTES and the
// 31-message ceiling in backend/src/ai/v-ai-provider.ts, which reject a larger
// payload before any provider call.
export const VAI_GROQ_CONTEXT_BYTES = 24000;
export const VAI_GROQ_CONTEXT_MESSAGES = 31;

export function vAiContextBytes(messages: VAiMessage[]) {
  return new TextEncoder().encode(JSON.stringify(messages)).length;
}

// Keeps the newest complete turns that fit the byte and message bounds,
// starting on a user message so the provider never sees an orphaned reply.
// Returns null only when the latest user message alone is over budget.
export function recentVAiContext(messages: VAiMessage[]): VAiMessage[] | null {
  if (!messages.length) return null;
  const max = Math.min(messages.length, VAI_GROQ_CONTEXT_MESSAGES);
  for (let keep = max; keep >= 1; keep--) {
    const window = messages.slice(messages.length - keep);
    if (window[0].role !== 'user') continue;
    if (vAiContextBytes(window) <= VAI_GROQ_CONTEXT_BYTES) return window;
  }
  return null;
}
