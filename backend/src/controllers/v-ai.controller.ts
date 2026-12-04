import type { Response } from 'express';
import type { AuthRequest } from '../middleware/auth.middleware';
import { verificationService } from '../services/verification.service';
import { prisma } from '../prisma';

export async function getVAiAccess(req: AuthRequest, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!req.user?.userId) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (process.env.VAI_ENABLED !== 'true') {
    res.status(404).json({ error: 'V-Ai is not enabled' });
    return;
  }
  try {
    const access = await verificationService.checkCreatorStudioAccess(req.user.userId);
    if (!access.allowed) {
      res.status(403).json({ error: 'Creator Studio access required' });
      return;
    }
    const globalFlag = await prisma.aIFeatureFlag.findUnique({ where: { featureKey: 'global_ai_disabled' } });
    const workspaceFlag = await prisma.aIFeatureFlag.findUnique({ where: { featureKey: 'v_ai' } });
    if (globalFlag?.enabled === true || workspaceFlag?.enabled === false) {
      res.status(404).json({ error: 'V-Ai is not enabled' });
      return;
    }
    // No inference, uploads or persisted conversations are exposed in Phase 2.
    res.json({ allowed: true, mode: 'preview', inference: false });
  } catch {
    res.status(503).json({ error: 'V-Ai access could not be verified' });
  }
}
