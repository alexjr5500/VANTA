import { Router } from 'express';
import { authenticateJWT } from '../middleware/auth.middleware';
import { rateLimiter } from '../security/rateLimiter';

const router = Router();

// ICE configuration can include TURN credentials. Never expose these to
// unauthenticated callers or log the raw environment variable.
router.get('/ice-config', authenticateJWT, rateLimiter.messagingRead, (_req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const raw = process.env.RTC_ICE_SERVERS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const servers = Array.isArray(parsed) ? parsed : parsed?.iceServers;
      if (Array.isArray(servers)) {
        const valid = servers.flatMap((server: unknown) => {
          if (!server || typeof server !== 'object') return [];
          const { urls, username, credential } = server as { urls?: unknown; username?: unknown; credential?: unknown };
          const list = (Array.isArray(urls) ? urls : [urls]).filter((url): url is string =>
            typeof url === 'string' && /^(stun|stuns|turn|turns):[^\s]+$/i.test(url));
          const relay = list.some(url => /^turns?:/i.test(url));
          if (relay && (typeof username !== 'string' || !username || typeof credential !== 'string' || !credential)) return [];
          return list.length ? [{ urls: list, ...(relay ? { username, credential } : {}) }] : [];
        });
        if (valid.length > 0) {
          res.json({ iceServers: valid });
          return;
        }
      }
    } catch {
      console.error('[rtc] Invalid RTC_ICE_SERVERS configuration');
    }
  }
  res.json({ iceServers: [] });
});

export default router;
