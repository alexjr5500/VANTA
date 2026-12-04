import { prisma } from '../prisma';

export type ChatMessage = { role: 'user' | 'assistant'; content: string };
export function inferenceConfig() {
  const key = process.env.OPENAI_API_KEY?.trim();
  const model = process.env.VAI_OPENAI_MODEL?.trim();
  const reasoning = process.env.VAI_OPENAI_REASONING_MODEL?.trim();
  const cap = Number(process.env.VAI_DAILY_REQUEST_CAP);
  if (process.env.VAI_INFERENCE_ENABLED !== 'true' || !key || !model || !Number.isSafeInteger(cap) || cap < 1 || cap > 10000) return null;
  const budgetMicros = Number(process.env.VAI_DAILY_BUDGET_MICROS);
  const inputRate = Number(process.env.VAI_MAX_INPUT_USD_PER_MILLION);
  const outputRate = Number(process.env.VAI_MAX_OUTPUT_USD_PER_MILLION);
  if (!Number.isSafeInteger(budgetMicros) || budgetMicros < 1 || budgetMicros > 1000000000 ||
      !Number.isFinite(inputRate) || inputRate <= 0 || inputRate > 1000 ||
      !Number.isFinite(outputRate) || outputRate <= 0 || outputRate > 1000) return null;
  return { key, model, reasoning, cap, budgetMicros, inputRate, outputRate };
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
export const MAX_OUTPUT_TOKENS = 2048;
export const VAiInstructions = 'You are V-Ai, an AI assistant for VANTA creators. Be accurate and do not claim access to private VANTA data or tools.';
export function estimateReservation(messages: ChatMessage[], inputRate: number, outputRate: number, instructions = VAiInstructions) {
  // Conservative estimate, not a provider-guaranteed token bound. Includes
  // UTF-8 byte length of serialized input and a protocol overhead allowance.
  const estimatedInput = Buffer.byteLength(JSON.stringify(messages) + instructions, 'utf8') + 4096;
  return Math.ceil(estimatedInput * inputRate + MAX_OUTPUT_TOKENS * outputRate);
}
export async function reserveChat(userId: string, cap: number, budgetMicros: number, reservedMicros: number) {
  if (!Number.isSafeInteger(reservedMicros) || reservedMicros <= 0 || !Number.isSafeInteger(budgetMicros) || budgetMicros <= 0 || reservedMicros > budgetMicros) return null;
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(148294765, 301)::text`;
    const where = { featureName: 'v_ai_chat', actionType: 'reserved', createdAt: { gte: start } };
    const global = await tx.featureUsage.count({ where });
    const personal = await tx.featureUsage.count({ where: { ...where, userId } });
    if (global >= cap || personal >= 10) return null;
    const reservations = await tx.featureUsage.findMany({ where, select: { metadata: true }, take: cap });
    if (reservations.length !== global) throw new Error('Inconsistent AI reservations');
    let used = 0;
    for (const reservation of reservations) {
      const amount = JSON.parse(reservation.metadata || '{}').reservedMicros;
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Unaccounted AI reservation');
      used += amount;
      if (used > budgetMicros) return null;
    }
    if (reservedMicros > budgetMicros - used) return null;
    return tx.featureUsage.create({ data: { featureName: 'v_ai_chat', actionType: 'reserved', userId, metadata: JSON.stringify({ reservedMicros }) } });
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

/** A malformed response or provider error is never treated as safe. */
export async function moderateVAi(key: string, input: string, signal: AbortSignal): Promise<boolean> {
  const response = await fetch('https://api.openai.com/v1/moderations', {
    method: 'POST', signal, redirect: 'error',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'omni-moderation-latest', input }),
  });
  if (!response.ok) { await response.body?.cancel(); throw new Error('Moderation unavailable'); }
  const data = await response.json();
  if (!Array.isArray(data?.results) || data.results.length !== 1 || typeof data.results[0]?.flagged !== 'boolean') throw new Error('Invalid moderation response');
  return !data.results[0].flagged;
}
