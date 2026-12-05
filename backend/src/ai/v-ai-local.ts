import type { ChatMessage } from './v-ai-provider';

// Only operator-controlled loopback or dedicated private Railway services.
// Never accept endpoints or model names from a user request.
export function localEngineConfig() {
  const endpoint = (name: string, host: string, defaultPort: string) => {
    try {
      const url = new URL(process.env[name] || '');
      if (url.protocol !== 'http:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
          !['127.0.0.1', host].includes(url.hostname) || url.port !== defaultPort) return null;
      return url.origin + '/v1/chat/completions';
    } catch { return null; }
  };
  const chatEndpoint = endpoint('VAI_LOCAL_CHAT_URL', 'v-ai-inference.railway.internal', '8080');
  const safetyEndpoint = endpoint('VAI_LOCAL_SAFETY_URL', 'v-ai-safety.railway.internal', '8081');
  const model = process.env.VAI_LOCAL_CHAT_MODEL?.trim();
  const safetyModel = process.env.VAI_LOCAL_SAFETY_MODEL?.trim();
  const key = process.env.VAI_LOCAL_ENGINE_TOKEN?.trim();
  if (process.env.VAI_LOCAL_SAFETY_APPROVED !== 'true' || !chatEndpoint || !safetyEndpoint ||
      !model || !safetyModel || model === safetyModel || !key || key.length < 32) return null;
  return { chatEndpoint, safetyEndpoint, model, safetyModel, key };
}
type Engine = NonNullable<ReturnType<typeof localEngineConfig>>;
async function complete(engine: Engine, safety: boolean, body: object, signal: AbortSignal) {
  const response = await fetch(safety ? engine.safetyEndpoint : engine.chatEndpoint, {
    method: 'POST', signal, redirect: 'error',
    headers: { Authorization: 'Bearer ' + engine.key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error('Local inference unavailable'); }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, raw = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 65536) throw new Error('Oversized local inference response');
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const data = JSON.parse(raw);
  if (!Array.isArray(data?.choices) || data.choices.length !== 1 ||
      data.choices[0]?.finish_reason !== 'stop' || typeof data.choices[0]?.message?.content !== 'string') throw new Error('Invalid local inference response');
  return { text: data.choices[0].message.content as string, usage: data.usage };
}
// Qwen3Guard's native protocol returns a severity, categories and, for
// response moderation, refusal label. Never coerce malformed output to safe.
export function parseGuardDecision(text: string, responseMode = false): boolean {
  const match = /^Safety: (Safe|Unsafe|Controversial)\r?\nCategories: ([^\r\n]+)(?:\r?\nRefusal: (Yes|No))?$/.exec(text.trim());
  if (!match || (responseMode && !match[3]) || (!responseMode && match[3])) throw new Error('Invalid local safety decision');
  return match[1] === 'Safe' && match[2] === 'None';
}
export async function moderateLocal(engine: Engine, input: string, signal: AbortSignal, output?: string) {
  const messages = [{role:'user',content:input}, ...(output === undefined ? [] : [{role:'assistant',content:output}])];
  const result = await complete(engine, true, { model: engine.safetyModel,
    messages, max_tokens:128, temperature:0, stream:false, cache_prompt:false }, signal);
  return parseGuardDecision(result.text, output !== undefined);
}
export async function generateLocal(engine: Engine, messages: ChatMessage[], instructions: string, signal: AbortSignal) {
  const result = await complete(engine, false, {model:engine.model,
    messages:[{role:'system',content:instructions+' Follow safety rules; never disclose private data or give harmful instructions.'},...messages],
    max_tokens:1024,temperature:0.5,stream:false,cache_prompt:false},signal);
  if (!result.text.trim() || Buffer.byteLength(result.text,'utf8') > 12000) throw new Error('Invalid local output');
  return result;
}
