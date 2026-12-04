import type { Response } from 'express';
import type { AuthRequest } from '../middleware/auth.middleware';
import { authorizeVAi } from './v-ai.controller';
import { inferenceConfig, permittedChat, providerEvents, reserveChat, validateChat } from '../ai/v-ai-provider';
import { prisma } from '../prisma';

export async function streamVAi(req: AuthRequest, res: Response): Promise<void> {
  if (!await authorizeVAi(req, res)) return;
  const config = inferenceConfig();
  if (!config) { res.status(503).json({ error: 'V-Ai chat is not enabled' }); return; }
  const input = validateChat(req.body);
  if (!input || (input.model === 'reasoning' && !config.reasoning)) { res.status(400).json({ error: 'Invalid chat request' }); return; }
  const userId = req.user!.userId;
  const abort = new AbortController();
  const close = () => abort.abort();
  res.on('close', close);
  const timeout = setTimeout(close, 90000);
  const emit = (event: object) => { if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(event) + '\n'); };
  try {
    if (!await permittedChat(userId)) { res.status(403).json({ error: 'Enable AI features in Privacy Center before using V-Ai chat' }); return; }
    if (abort.signal.aborted) { if (!res.destroyed) res.status(504).json({error:'V-Ai request timed out'}); return; }
    const reservation = await reserveChat(userId, config.cap);
    if (!reservation) { res.status(429).json({ error: 'Daily V-Ai request limit reached' }); return; }
    if (abort.signal.aborted) { if (!res.destroyed) res.status(504).json({error:'V-Ai request timed out'}); return; }
    const model = input.model === 'reasoning' ? config.reasoning! : config.model;
    const upstream = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', signal: abort.signal, redirect: 'error',
      headers: { Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: input.messages, instructions: 'You are V-Ai, an AI assistant for VANTA creators. Be accurate and do not claim access to private VANTA data or tools.', stream: true, store: false, max_output_tokens: 2048 }),
    });
    if (!upstream.ok || !upstream.body) { await upstream.body?.cancel(); res.status(502).json({ error: 'AI provider unavailable' }); return; }
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    let completed = false;
    let length = 0;
    for await (const event of providerEvents(upstream.body)) {
      if (abort.signal.aborted) break;
      if ((event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') && typeof event.delta === 'string') {
        length += event.delta.length;
        if (length > 32000) throw new Error('Output limit exceeded');
        emit({ type: 'delta', text: event.delta });
      } else if (event.type === 'response.completed') {
        const usage = event.response?.usage;
        if (usage && Number.isSafeInteger(usage.input_tokens) && Number.isSafeInteger(usage.output_tokens)) {
          await prisma.featureUsage.update({ where: { id: reservation.id }, data: { metadata: JSON.stringify({ model, inputTokens: usage.input_tokens, outputTokens: usage.output_tokens }) } });
        }
        completed = true;
        emit({ type: 'done' });
        break;
      } else if (['response.failed', 'response.incomplete', 'error'].includes(event.type)) {
        throw new Error('Provider generation incomplete');
      }
    }
    if (!completed) emit({ type: 'error', message: 'Response interrupted or incomplete' });
    res.end();
  } catch {
    if (res.destroyed || res.writableEnded) return;
    if (!res.headersSent) res.status(503).json({ error: 'V-Ai could not complete the request' });
    else { emit({ type: 'error', message: 'Response interrupted or incomplete' }); res.end(); }
  } finally {
    clearTimeout(timeout);
    res.off('close', close);
    abort.abort();
  }
}
