import { Router } from 'express';
import type { Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { authenticate, rateLimiter } from '../security';
import type { AuthenticatedRequest } from '../security/authMiddleware';
import { config } from '../security/config';
import { deviceAccountManager, type DeviceSessionProof } from '../security/deviceAccountManager';
import { DeviceAccountError } from '../security/deviceAccountPolicy';
import { buildAllowedOrigins, isOriginAllowed } from '../security/cors';

const router = Router();
const COOKIE = '__Secure-vanta-device-roster';
router.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'private, no-store');
  if (process.env.DEVICE_ACCOUNT_PREVIEW !== 'true') { res.sendStatus(404); return; }
  const origin = req.get('origin');
  if (!origin || !origin.startsWith('https://') || !isOriginAllowed(origin, buildAllowedOrigins(), true) ||
      req.get('x-vanta-device-request') !== '1') {
    console.warn('[device-accounts] origin validation rejected', { method: req.method, hasOrigin: Boolean(origin), hasRequestMarker: req.get('x-vanta-device-request') === '1' });
    res.status(403).json({ code: 'DEVICE_ORIGIN_REJECTED', error: 'Request origin rejected' }); return;
  }
  next();
});
router.use(rateLimiter.createLimiter({ windowMs: 60_000, max: 20, failClosed: true, message: 'Try again in a minute.' }));

function proof(req: AuthenticatedRequest): DeviceSessionProof {
  if (!req.user || !req.token) throw new DeviceAccountError('UNAUTHORIZED');
  return { userId: req.user.userId, sessionId: req.user.sessionId, accessToken: req.token };
}
function secret(req: AuthenticatedRequest): string {
  const value = req.cookies?.[COOKIE];
  if (typeof value !== 'string') throw new DeviceAccountError('UNAUTHORIZED');
  return value;
}
function candidateProof(token: unknown): DeviceSessionProof {
  if (typeof token !== 'string' || token.length > 8192) throw new DeviceAccountError('UNAUTHORIZED');
  let claims;
  try { claims = jwt.verify(token, config.jwt.accessToken.secret()); }
  catch (error) { if (error instanceof jwt.JsonWebTokenError) throw new DeviceAccountError('UNAUTHORIZED'); throw error; }
  if (typeof claims !== 'object' || claims.type !== 'access' ||
      typeof claims.userId !== 'string' || typeof claims.sessionId !== 'string') throw new DeviceAccountError('UNAUTHORIZED');
  return { userId: claims.userId, sessionId: claims.sessionId, accessToken: token };
}
function handle(handler: (req: AuthenticatedRequest, res: Response) => Promise<void>) {
  return async (req: AuthenticatedRequest, res: Response) => {
    try { await handler(req, res); }
    catch (error) {
      if (error instanceof DeviceAccountError) {
        const status = error.code === 'UNAUTHORIZED' ? 403 : 409;
        console.warn('[device-accounts] operation rejected', { method: req.method, operation: req.path, code: error.code });
        res.status(status).json({ code: error.code, error: 'Account operation unavailable. Sign in again or retry.' });
      } else if (typeof error === 'object' && error && 'code' in error && ['P2034', 'P2002'].includes(String(error.code))) {
        res.status(409).json({ code: 'CONFLICT', error: 'Account operation conflicted. Retry.' });
      } else {
        res.status(503).json({ error: 'Account management temporarily unavailable.' });
      }
    }
  };
}
// Production gate; authorization remains in the transactional manager:
// distinct authenticated adult USER/CREATOR sessions, roster cookie, exact
// membership, parked target, refresh proof, rotation and replay protection.
function switchEnabled(source: string, target: string) {
  return process.env.DEVICE_ACCOUNT_SWITCH_ENABLED === 'true' && source !== target;
}
function switchInput(req: AuthenticatedRequest) {
  const target = req.body?.userId;
  const nonce = req.body?.nonce;
  if (typeof target !== 'string' || !target || target.length > 128 ||
      typeof nonce !== 'string' || !/^[a-f0-9]{64}$/.test(nonce)) throw new DeviceAccountError('UNAUTHORIZED');
  if (req.body?.logoutSource !== undefined && typeof req.body.logoutSource !== 'boolean') throw new DeviceAccountError('UNAUTHORIZED');
  return { target, nonce, logoutSource: req.body?.logoutSource === true };
}
// Recovery is intentionally before ordinary authenticate: a committed switch
// parks the old access session. The manager verifies signed source proof,
// exact parked token, device secret, nonce, target and receipt expiry.
router.post('/recover', handle(async (req, res) => {
  const { target, nonce, logoutSource } = switchInput(req);
  const source = candidateProof(req.get('authorization')?.replace(/^Bearer /, ''));
  if (!switchEnabled(source.userId, target)) { res.status(403).json({ code: 'ISOLATION_PENDING' }); return; }
  res.json(await deviceAccountManager.recoverSwitch(secret(req), source, target, nonce, logoutSource));
}));
router.use(authenticate);

router.get('/', handle(async (req, res) => {
  if (!req.cookies?.[COOKIE]) { res.status(404).json({ code: 'NOT_INITIALIZED' }); return; }
  const source = proof(req);
  const roster = await deviceAccountManager.list(secret(req), source);
  res.json({ ...roster, switchableIds: roster.accounts.filter(account => !account.requiresSignIn && switchEnabled(source.userId, account.id)).map(account => account.id) });
}));
router.post('/initialize', handle(async (req, res) => {
  if (req.cookies?.[COOKIE]) { res.status(409).json({ code: 'ALREADY_INITIALIZED' }); return; }
  const result = await deviceAccountManager.create(proof(req));
  res.cookie(COOKIE, result.secret, { httpOnly: true, secure: true, sameSite: 'strict', path: '/api/device-accounts', expires: result.expiresAt });
  res.status(201).json({ initialized: true });
}));
router.post('/reconnect', handle(async (req, res) => {
  const result = await deviceAccountManager.reconnect(proof(req));
  res.cookie(COOKIE, result.secret, { httpOnly: true, secure: true, sameSite: 'strict', path: '/api/device-accounts', expires: result.expiresAt });
  res.status(201).json({ initialized: true });
}));
router.post('/enroll', handle(async (req, res) => {
  const account = await deviceAccountManager.enroll(secret(req), proof(req), candidateProof(req.body?.candidateToken));
  res.status(201).json({ account });
}));
router.post('/remove', handle(async (req, res) => {
  if (typeof req.body?.userId !== 'string') { res.sendStatus(400); return; }
  await deviceAccountManager.remove(secret(req), proof(req), req.body.userId);
  res.json({ removed: true });
}));
router.post('/close-last', handle(async (req, res) => {
  await deviceAccountManager.closeLast(secret(req), proof(req));
  res.clearCookie(COOKIE, { httpOnly: true, secure: true, sameSite: 'strict', path: '/api/device-accounts' });
  res.json({ closed: true });
}));
router.post('/switch', handle(async (req, res) => {
  const source = proof(req);
  const { target, nonce, logoutSource } = switchInput(req);
  if (!switchEnabled(source.userId, target)) { res.status(409).json({ code: 'ISOLATION_PENDING' }); return; }
  res.json(await deviceAccountManager.switchTo(secret(req), source, target, nonce, logoutSource));
}));
export default router;
