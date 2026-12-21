import type { Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import type { AuthenticatedRequest } from '../security';
import { appendAuditLog } from '../security/auditLog';
import { activeCelebrations, EMPTY_CELEBRATIONS, parseCelebrationConfig } from '../services/celebrations';

import { christmasGreeting } from '../services/christmas-hub';

const KEY = 'celebrations.v1';
class RevisionConflict extends Error {}
const readConfig = (value?: string) => value === undefined ? EMPTY_CELEBRATIONS : parseCelebrationConfig(JSON.parse(value));
export async function getCelebrationConfig(_req: AuthenticatedRequest, res: Response): Promise<void> {
  res.set('Cache-Control', 'private, no-store');
  try {
    const row = await prisma.platformSetting.findUnique({ where: { key: KEY } });
    res.json(readConfig(row?.value));
  } catch { res.status(503).json({ error: 'Celebration configuration unavailable' }); }
}
export async function saveCelebrationConfig(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.set('Cache-Control', 'private, no-store');
  const actor = req.user?.userId;
  if (!actor) { res.status(401).json({ error: 'Authentication required' }); return; }
  let input: ReturnType<typeof parseCelebrationConfig>;
  try { input = parseCelebrationConfig(req.body); }
  catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid configuration' }); return; }
  try {
    const result = await prisma.$transaction(async tx => {
      const row = await tx.platformSetting.findUnique({ where: { key: KEY } });
      const current = readConfig(row?.value);
      if (current.revision !== input.revision) throw new RevisionConflict();
      const next = { ...input, revision: current.revision + 1 };
      const value = JSON.stringify(next);
      if (row) {
        const changed = await tx.platformSetting.updateMany({
          where: { key: KEY, value: row.value },
          data: { value, updatedBy: actor },
        });
        if (changed.count !== 1) throw new RevisionConflict();
      } else {
        await tx.platformSetting.create({ data: { key: KEY, value, type: 'JSON', updatedBy: actor } });
      }
      await appendAuditLog(tx, {
        userId: actor, action: 'CELEBRATIONS_UPDATED', ipAddress: req.ip,
        userAgent: req.headers['user-agent'], severity: 'WARNING',
        metadata: { resource: 'PlatformSetting', key: KEY, previous: current, next },
      });
      return next;
    });
    res.json(result);
  } catch (error) {
    if (error instanceof RevisionConflict ||
        (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code))) {
      res.status(409).json({ error: 'Celebrations changed. Reload the current configuration before editing again.' });
      return;
    }
    res.status(503).json({ error: 'Unable to save celebrations' });
  }
}
export async function getActiveCelebrations(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.set('Cache-Control', 'private, no-store');
  const userId = req.user?.userId;
  if (!userId) { res.status(401).json({ error: 'Authentication required' }); return; }
  try {
    const row = await prisma.platformSetting.findUnique({ where: { key: KEY } });
    const config = readConfig(row?.value);
    // No IP geolocation or religious inference. Only the existing account country.
    const account = config.enabled ? await prisma.user.findUnique({
      where: { id: userId }, select: { country: true },
    }) : null;
    const now = Date.now();
    const starts = new Map(config.celebrations.map(event => [event.id, event.startsAt]));
    const celebrations = activeCelebrations(config, account?.country, now).map(event =>
      event.kind === 'christmas' ? { ...event, postGreeting: christmasGreeting(userId, event.id, starts.get(event.id) ?? '') } : event,
    );
    res.json({ serverNow: new Date(now).toISOString(), celebrations });
  } catch { res.status(503).json({ error: 'Celebrations temporarily unavailable' }); }
}
