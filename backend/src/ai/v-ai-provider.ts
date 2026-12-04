import { prisma } from '../prisma';

export type ChatMessage = { role: 'user' | 'assistant'; content: string };
export function inferenceConfig() {
  const key = process.env.OPENAI_API_KEY?.trim();
  const model = process.env.VAI_OPENAI_MODEL?.trim();
  const reasoning = process.env.VAI_OPENAI_REASONING_MODEL?.trim();
  const cap = Number(process.env.VAI_DAILY_REQUEST_CAP);
  if (process.env.VAI_INFERENCE_ENABLED !== 'true' || !key || !model || !Number.isSafeInteger(cap) || cap < 1 || cap > 10000) return null;
  return { key, model, reasoning, cap };
}
export function validateChat(body: unknown): { messages: ChatMessage[]; model: 'auto' | 'reasoning' } | null {
  if (!body || typeof body !== 'object') return null;
  const { messages, model } = body as { messages?: unknown; model?: unknown };
  if (model !== 'auto' && model !== 'reasoning') return null;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 31) return null;
  let total = 0;
  for (const item of messages) {
    if (!item || (item.role !== 'user' && item.role !== 'assistant') || typeof item.content !== 'string' || !item.content.trim() || item.content.length > 20000) return null;
    total += item.content.length;
  }
  if (total > 32000 || messages[0].role !== 'user' || messages[messages.length - 1].role !== 'user') return null;
  return { messages: messages.map(m => ({ role: m.role, content: m.content })), model };
}
// Reserve before any provider call. One PostgreSQL transaction lock serializes
// reservations across backend replicas; failures are never refunded automatically.
export async function reserveChat(userId: string, cap: number) {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(148294765, 301)::text`;
    const where = { featureName: 'v_ai_chat', actionType: 'reserved', createdAt: { gte: start } };
    const global = await tx.featureUsage.count({ where });
    const personal = await tx.featureUsage.count({ where: { ...where, userId } });
    if (global >= cap || personal >= 10) return null;
    return tx.featureUsage.create({ data: { featureName: 'v_ai_chat', actionType: 'reserved', userId } });
  });
}
export async function permittedChat(userId: string) {
  const [consent, optOut] = await Promise.all([
    prisma.consentRecord.findFirst({ where: { userId, type: { in: ['aiFeatures', 'aiFeatures:NOT_SET'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
    prisma.aIFeatureFlag.findUnique({ where: { featureKey: 'opt_out:' + userId } }),
  ]);
  return consent?.type === 'aiFeatures' && consent.granted === true && optOut?.enabled !== false;
}
export async function* providerEvents(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const block = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (data && data !== '[DONE]') yield JSON.parse(data);
      }
      if (buffer.length > 262144) throw new Error('Oversized provider event');
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
