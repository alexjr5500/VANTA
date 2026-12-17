import { Router } from 'express';
import { authenticateJWT, AuthRequest, Response } from '../middleware/auth.middleware';
import { rateLimiter } from '../security/rateLimiter';
import { catalog, downloadGif, klipyKey, parseCatalogInput, readGrant } from '../services/klipy';

const router = Router();
router.use(authenticateJWT);
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!klipyKey()) { res.status(404).json({ error: 'Expression catalog is disabled' }); return; }
  next();
});
const perUser = rateLimiter.createLimiter({ windowMs: 60_000, max: 12, failClosed: true });
const requestedQuota = Number(process.env.KLIPY_REQUESTS_PER_HOUR || '90');
const max = Number.isSafeInteger(requestedQuota) && requestedQuota > 0 ? Math.min(requestedQuota, 10000) : 90;
// Shared persistent provider budget: reserve 10 requests/hour of the test quota.
const providerBudget = rateLimiter.createLimiter({ windowMs: 3_600_000, max, failClosed: true, keyGenerator: () => 'klipy-provider' });
router.post('/catalog', perUser, providerBudget, async (req: AuthRequest, res: Response) => {
  const input = parseCatalogInput(req.body);
  if (!input) { res.status(400).json({ error: 'Invalid expression query' }); return; }
  const user = req.user?.userId;
  const key = klipyKey();
  if (!user || !key) { res.sendStatus(403); return; }
  try { res.json(await catalog(key, user, input)); }
  catch { res.status(503).json({ error: 'Expression catalog temporarily unavailable' }); }
});
router.post('/media', perUser, async (req: AuthRequest, res: Response) => {
  const user = req.user?.userId;
  const key = klipyKey();
  if (!user || !key) { res.sendStatus(403); return; }
  const url = readGrant(key, user, req.body?.grant);
  if (!url) { res.status(400).json({ error: 'Expression selection expired or invalid' }); return; }
  try {
    const bytes = await downloadGif(url);
    res.setHeader('Content-Type', 'image/gif');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(bytes);
  } catch { res.status(503).json({ error: 'Expression media temporarily unavailable' }); }
});
export default router;
