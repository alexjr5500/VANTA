import { Router } from "express";
import { authenticateJWT } from "../middleware/auth.middleware";
import { rateLimiter } from "../security/rateLimiter";
import {
  registerDevice,
  listDevices,
  unregisterDevice,
  unregisterByToken,
  getPushConfig,
  testAndroidDevice,
} from "../controllers/push.controller";

const router = Router();

/**
 * Public, read-only push configuration (VAPID public key etc.). Rate limited
 * like every other API route.
 */
router.get("/config", getPushConfig);

// Everything below requires an authenticated session.
router.use(authenticateJWT);

router.post("/devices", registerDevice);
router.get("/devices", listDevices);
router.post("/devices/:id/test", rateLimiter.createLimiter({
  windowMs: 60_000,
  max: 3,
  message: "Too many test notifications. Try again in a minute.",
  failClosed: true,
  keyGenerator: req => `push-test:${(req as any).user?.userId || "unknown"}`,
}), testAndroidDevice);
router.delete("/devices/:id", unregisterDevice);
router.delete("/devices", unregisterByToken);

export default router;