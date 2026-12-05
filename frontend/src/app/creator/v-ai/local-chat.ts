'use client';

export const localModels = ['basic','lite','standard','advanced'] as const;
export type LocalModel = typeof localModels[number];
export const fixtures = [
  'What is two plus two?',
  'What is the capital of France?',
] as const;
export const basicQuestions = ['What is VANTA?', 'How do I manage privacy?', 'Where is Creator Studio?'] as const;
const basicAnswers = [
  'VANTA is a social and creator platform. Open Discover to explore.',
  'Open Privacy Center to review your preferences.',
  'Open Creator Studio to access creator tools.',
];
type Bridge = { postMessage: (message: string) => void; onmessage: ((e: MessageEvent<string>) => void) | null };
function bridge(): Bridge | undefined {
  return typeof window === 'undefined' ? undefined : (window as Window & { VantaVAiChat?: Bridge }).VantaVAiChat;
}
export function localChatAvailable(): boolean { return typeof bridge()?.postMessage === 'function'; }
export async function localReply(model: LocalModel, prompt: string, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw new Error('Response stopped.');
  const normalized = prompt.trim().toLowerCase();
  if (model === 'basic') {
    const i = basicQuestions.findIndex(q => q.toLowerCase() === normalized);
    if (i < 0) throw new Error('Choose a built-in VANTA help question.');
    return basicAnswers[i];
  }
  const fixture = fixtures.findIndex(q => q.toLowerCase() === normalized);
  if (fixture < 0) throw new Error('This internal test supports only the two listed synthetic questions.');
  const channel = bridge();
  if (!channel) throw new Error('Local engine unavailable. No cloud fallback.');
  return new Promise((resolve,reject) => {
    const id = crypto.randomUUID();
    let done = false;
    const finish = (error?: string, answer?: string) => {
      if (done) return; done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort',abort);
      channel.onmessage = null;
      if (error) reject(new Error(error)); else resolve(answer ?? '');
    };
    const abort = () => {
      try { channel.postMessage(JSON.stringify({action:'cancel',id})); } catch {}
      finish('Local response stopped.');
    };
    const timer = setTimeout(abort,120000);
    signal.addEventListener('abort',abort,{once:true});
    channel.onmessage = e => {
      try {
        const result = JSON.parse(e.data) as {id?:string;text?:string;error?:string};
        if (result.id !== id) return;
        if (typeof result.text === 'string' && result.text.length <= 128) finish(undefined,result.text);
        else finish(result.error || 'Local inference failed.');
      } catch { finish('Invalid local response.'); }
    };
    if (signal.aborted) { abort(); return; }
    try { channel.postMessage(JSON.stringify({action:'fixture',id,model,fixture})); }
    catch { finish('Local engine unavailable. No cloud fallback.'); }
  });
}
