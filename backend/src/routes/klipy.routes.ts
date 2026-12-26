import { Router } from 'express';
import { authenticateJWT, AuthRequest, Response } from '../middleware/auth.middleware';
import { klipyClientConfig } from '../services/klipy';
const router = Router();
router.use(authenticateJWT);
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); next(); });
router.get('/config', (req: AuthRequest, res: Response) => {
  const config = req.user?.userId && klipyClientConfig(req.user.userId);
  if (!config) { res.status(404).json({error:'Expression catalog is disabled'}); return; }
  res.json(config);
});
// Older web clients must never reach the paid proxy or retrieve files for upload.
router.post(['/catalog','/media'], (_req,res) => { res.status(410).json({error:'Update VANTA to use direct expressions'}); });
export default router;
