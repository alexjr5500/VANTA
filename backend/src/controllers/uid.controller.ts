import { Response } from 'express';
import type { AuthRequest } from '../middleware/auth.middleware';
import { prisma } from '../prisma';

// Only the signed-in account can retrieve its shareable UID. The public
// profile, discovery and authentication serializers do not select this table.
export const getMyVantaUid = async (req: AuthRequest, res: Response): Promise<void> => {
  res.set('Cache-Control', 'private, no-store');
  const userId = req.user?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    const record = await prisma.userUid.findUnique({ where: { userId }, select: { uid: true } });
    if (!record) {
      // Never invent a value or write data in a read endpoint.
      res.status(503).json({ error: 'VANTA UID unavailable' });
      return;
    }
    res.json({ uid: record.uid });
  } catch {
    res.status(503).json({ error: 'VANTA UID unavailable' });
  }
};
