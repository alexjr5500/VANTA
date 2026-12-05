import type { Response } from 'express';
import type { AuthRequest } from '../middleware/auth.middleware';
import { verificationService } from '../services/verification.service';
import { prisma } from '../prisma';

export async function authorizeVAi(req: AuthRequest, res: Response): Promise<boolean> {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!req.user?.userId) {
    res.status(401).json({ error: 'Authentication required' });
    return false;
  }
  if (process.env.VAI_ENABLED !== 'true') {
    res.status(404).json({ error: 'V-Ai is not enabled' });
    return false;
  }
  try {
    const access = await verificationService.checkCreatorStudioAccess(req.user.userId);
    if (!access.allowed) {
      res.status(403).json({ error: 'Creator Studio access required' });
      return false;
    }
    const globalFlag = await prisma.aIFeatureFlag.findUnique({ where: { featureKey: 'global_ai_disabled' } });
    const workspaceFlag = await prisma.aIFeatureFlag.findUnique({ where: { featureKey: 'v_ai' } });
    if (globalFlag?.enabled === true || workspaceFlag?.enabled === false) {
      res.status(404).json({ error: 'V-Ai is not enabled' });
      return false;
    }
    return true;
  } catch {
    res.status(503).json({ error: 'V-Ai access could not be verified' });
    return false;
  }
}

import { liveConfig, LIVE_VOICES, LIVE_SECONDS } from '../ai/v-ai-live';
import { voiceConfig } from '../ai/v-ai-voice';
import { researchConfig } from '../ai/v-ai-research';
import { documentsEnabled, groqDocumentsEnabled } from '../ai/v-ai-document';
import { imageConfig } from '../ai/v-ai-image';
import { historyEnabled } from '../ai/v-ai-history';
import { inferenceConfig, permittedChat } from '../ai/v-ai-provider';
export async function getVAiAccess(req: AuthRequest, res: Response): Promise<void> {
  if (!await authorizeVAi(req, res)) return;
  const config = inferenceConfig();
  const groq = config?.provider === 'groq';
  const selfhosted = config?.provider === 'selfhosted';
  const candidateImages = imageConfig();
  const images = selfhosted || (groq && candidateImages?.provider !== 'cloudflare') ? null : candidateImages;
  const research = groq || selfhosted ? null : researchConfig();
  const voice = voiceConfig();
  const live = groq || selfhosted ? null : liveConfig();
  let consentGranted = false;
  if (config) {
    try { consentGranted = await permittedChat(req.user!.userId); }
    catch { res.status(503).json({error:'V-Ai consent could not be verified'}); return; }
  }
  res.json(config ? { allowed: true, mode: 'chat', inference: true, provider: config.provider, consentGranted, models: ['auto', ...(config.reasoning ? ['reasoning'] : [])], ...(historyEnabled() ? { history: true } : {}), ...(live ? { liveVoice: true, liveVoices: LIVE_VOICES, liveSeconds: LIVE_SECONDS } : {}), ...(voice ? { voice: true } : {}), ...(research ? { webResearch: true, deepResearch: Boolean(research.deepModel) } : {}), ...(!selfhosted && documentsEnabled() && (!groq || groqDocumentsEnabled()) ? { documents: true } : {}), ...(images ? { images: true, imageEditing: images.edit, imageProvider: images.provider } : {}) } : { allowed: true, mode: 'preview', inference: false });
}
