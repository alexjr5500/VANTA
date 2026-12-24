// Load environment variables deterministically (backend/.env, then cwd/.env,
// then repo-root/.env). This MUST run before any module reads process.env,
// which is why it is the very first import.
import './config/env';
import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import fs from 'fs';
import path from 'path';
import cookieParser from 'cookie-parser';
import { createServer as createHttpServer } from 'http';
import { createServer as createHttpsServer } from 'https';
import compression from 'compression';
import { Server } from 'socket.io';
import { prisma } from './prisma';
import { provisionDatabaseSchema } from './provision-db';
import { initializeSecurity, config, rateLimiter, botProtection, auditLog } from './security';
import { sendError, AppError } from './utils/api-error';
import { authenticateSocket, handleConnect, handleDisconnect } from './security';
import { registerVAiLive } from './ai/v-ai-live.socket';
import { registerSessionNamespace } from './security/socketSessionLifecycle';
import { buildAllowedOrigins, isOriginAllowed } from './security/cors';
import authRoutes from './routes/auth.routes';
import oauthRoutes from './routes/oauth.routes';
import profileRoutes from './routes/profile.routes';
import settingsRoutes from './routes/settings.routes';
import walletRoutes from './routes/wallet.routes';
import paymentsRoutes from './routes/payments.routes';
import welcomeRewardRoutes from './routes/welcome-reward.routes';
import messageRoutes from './routes/message.routes';
import klipyRoutes from './routes/klipy.routes';
import notificationRoutes from './routes/notification.routes';
import liveRoutes from './routes/live.routes';
import giftRoutes from './routes/gift.routes';
import followerRewardsRoutes from './routes/follower-rewards.routes';
import adminRoutes from './routes/admin.routes';
import appealRoutes from './routes/appeal.routes';
import monetizationRoutes from './routes/monetization.routes';
import storyRoutes from './routes/story.routes';
import feedRoutes from './routes/feed.routes';
import linkPreviewRoutes from './routes/link-preview.routes';
import searchRoutes from './routes/search.routes';
import uploadRoutes from './routes/upload.routes';
import privateMediaRoutes from './routes/private-media.routes';
import { privateMediaStaticGuard } from './services/private-media.service';
import reelRoutes from './routes/reel.routes';
import communityRoutes from './routes/community.routes';
import channelRoutes from './routes/channel.routes';
import groupRoutes from './routes/group.routes';
import complianceRoutes from './routes/compliance.routes';
import verificationRoutes from './routes/verification.routes';
import homesRoutes from './routes/homes.routes';
import creatorRoutes from './routes/creator.routes';
import adRoutes from './routes/ad.routes';
import rtcRoutes from './routes/rtc.routes';
import pushRoutes from './routes/push.routes';
import callsRoutes from './routes/calls.routes';
import { aiRouter, registerAISocketHandlers } from './ai';
import { analyticsRouter, registerAnalyticsSocketHandlers, analyticsEngine } from './analytics';
import analyticsRoutes from './routes/analytics.routes';
import { handleChatSocket } from './sockets/chat.socket';
import { handleLiveSocket } from './sockets/live.socket';
import { handleGiftSocket } from './sockets/gift.socket';
import { setNotificationIO } from './services/notification.service';
import { sweepUserMilestones } from './services/milestone-scheduler';
import { MILESTONE_SWEEP_INTERVAL } from './services/milestone-calendar';
import { setSocialEventsIO } from './services/social-events.service';
import { apiLatencyMiddleware, healthStatus, metricsCollector, cacheService, setupDefaultAlerts } from './services';
import { uploadStorageDir, getStorageDiagnostics } from './services/upload.service';
import { runMediaBackupWindow } from './services/media-backup-scheduler';
import { ServerReadiness, BackgroundDrain, shutdownWithin } from './services/server-lifecycle';
import { HttpTelemetry, startHttpTelemetry } from './services/http-telemetry';
import { DependencyProbe, DependencyTelemetry } from './services/dependency-telemetry';
import { AlertDelivery, alertConfig } from './services/alert-delivery';
import { realtimeRedisConfig, RealtimeRedisAdapter } from './services/realtime-redis-adapter';
import { DistributedMaintenance, maintenanceConnectionUrl, type MaintenanceTask } from './services/distributed-maintenance';

const app: Express = express();
const alertDelivery = new AlertDelivery(alertConfig(process.env));
const httpTelemetry = process.env.VANTA_HTTP_TELEMETRY_ENABLED === 'true' ? new HttpTelemetry() : null;
const stopHttpTelemetry = httpTelemetry ? startHttpTelemetry(httpTelemetry, alertDelivery.enqueue) : () => {};
if (httpTelemetry) app.use(httpTelemetry.middleware);
const realtimeConfig = realtimeRedisConfig(process.env);
const realtimeAdapter = new RealtimeRedisAdapter(realtimeConfig);
const traffic = new ServerReadiness(
  () => prisma.$queryRaw`SELECT 1`,
  () => realtimeAdapter.ready && (process.env.VANTA_READINESS_REQUIRE_REDIS !== 'true' || cacheService.isRedisAvailable),
  1500, 1000,
  process.env.VANTA_STAGING_INSTANCE_PROBE === 'yes' && process.env.RAILWAY_ENVIRONMENT_NAME === 'staging',
);
const backgroundDrain = new BackgroundDrain();
const maintenance = new DistributedMaintenance(maintenanceConnectionUrl(process.env));
const coordinated = (task: MaintenanceTask, work: () => Promise<void>) => async () => {
  await maintenance.run(task, work);
};

// Local HTTPS development (optional). When HTTPS_DEV_CERT and HTTPS_DEV_KEY are
// set the API + Socket.IO are served over TLS (wss://) so an HTTPS frontend page
// (e.g. https://<LAN-IP>:3000 on a phone) is not blocked as mixed content. When
// unset the server keeps its existing plain-HTTP behavior. Socket.IO is attached
// to whichever server is created, so it automatically upgrades to WSS on HTTPS.
const httpsDevCert = process.env.HTTPS_DEV_CERT;
const httpsDevKey = process.env.HTTPS_DEV_KEY;
const httpServer = httpsDevCert && httpsDevKey
  ? createHttpsServer({ key: fs.readFileSync(httpsDevKey), cert: fs.readFileSync(httpsDevCert) }, app)
  : createHttpServer(app);

// ============================================================================
// ENTERPRISE SECURITY MIDDLEWARE
// ============================================================================

// Security headers with strict CSP
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: config.csp.defaultSrc,
      scriptSrc: config.csp.scriptSrc,
      styleSrc: config.csp.styleSrc,
      imgSrc: config.csp.imgSrc,
      connectSrc: config.csp.connectSrc,
      fontSrc: config.csp.fontSrc,
      frameSrc: config.csp.frameSrc,
      mediaSrc: config.csp.mediaSrc,
      workerSrc: config.csp.workerSrc,
      formAction: ["'self'"],
      baseUri: ["'self'"],
      manifestSrc: ["'self'"],
    },
  },
  hsts: {
    maxAge: config.hsts.maxAge,
    includeSubDomains: config.hsts.includeSubDomains,
    preload: config.hsts.preload,
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  xssFilter: true,
  noSniff: true,
  hidePoweredBy: true,
  frameguard: { action: 'deny' },
  ieNoOpen: true,
  permittedCrossDomainPolicies: { permittedPolicies: 'none' },
}));

// CORS with strict origin validation.
// Registered BEFORE every route below, so preflight OPTIONS requests are
// answered by this middleware for POST /api/auth/login and every other /api/*
// endpoint. The allow list is exact origins only (never "*") so VANTA's
// cookie/Bearer-authenticated requests stay cross-origin safe. The production
// Vercel origin is always included (see security/cors.ts) and extra origins
// can be added via CORS_ALLOWED_ORIGINS and FRONTEND_URL.
const isProduction = process.env.NODE_ENV === 'production';
const corsAllowedOrigins = buildAllowedOrigins();

app.use(cors({
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    if (isOriginAllowed(origin, corsAllowedOrigins, isProduction)) {
      callback(null, true);
      return;
    }
    callback(new Error('Not allowed by CORS'));
  },
  credentials: config.cors.credentials,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  maxAge: config.cors.maxAge,
  optionsSuccessStatus: 204, // complete preflight OPTIONS cleanly for all /api routes
  preflightContinue: false,
}));

// Lightweight platform probes bypass body parsing, static file handling and API rate limits.
app.get('/health/live', traffic.liveHandler);
app.get('/health/ready', traffic.readyHandler);
app.use(traffic.drainMiddleware);

// Performance optimization: Response compression
app.use(compression({
  level: 6, // Balanced compression level (1-9)
  threshold: 1024, // Only compress responses > 1KB
  filter: (req: Request, res: Response) => {
    // Don't compress SSE or WebSocket upgrades
    if (req.headers['accept'] === 'text/event-stream') return false;
    if (req.headers['upgrade'] === 'websocket') return false;
    // Use default compression filter
    return compression.filter(req, res);
  },
}));

// Request parsing with size limits.
// The payment webhook needs the raw request body to verify the HMAC signature
// over the exact bytes the provider signed. We MUST NOT register a global
// req.on('data')/req.on('end') reader: doing so CONSUMES the IncomingMessage
// stream before express.json()/express.urlencoded() (which wrap body-parser's
// raw-body reader) ever get to parse it, producing the production error
// "InternalServerError: stream is not readable" from raw-body/body-parser.
//
// The correct approach is to hand express.json() a `verify` callback. body-parser
// reads the stream exactly ONCE and invokes verify() with the raw buffer before
// JSON parsing, letting us preserve the exact bytes for webhook HMAC verification
// without ever re-reading the request stream. Normal API routes still consume the
// already-parsed req.body. Only JSON-bodied requests get a rawBody; the webhook
// falls back to req.body when rawBody is absent (defensive).
app.use(express.json({
  limit: '10mb',
  verify: (req: Request, _res: Response, buf: Buffer) => {
    if (buf && buf.length > 0) {
      (req as any).rawBody = buf.toString('utf8');
    }
  },
}));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// Request logging
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// API Latency tracking (performance monitoring)
app.use(apiLatencyMiddleware);

// Global bot protection middleware (non-blocking, marks requests)
app.use(botProtection.middleware);

// Global rate limiting for API
app.use('/api', rateLimiter.api);
app.use('/api/media', privateMediaRoutes);

// ============================================================================
// WEBM MEDIA TYPE PROBING
// ============================================================================
// A .webm container can hold audio-only (voice notes from MediaRecorder) or
// audio+video. Browsers (and <audio>/<video> elements) decide the media type
// from the response Content-Type, so serving every .webm as "video/webm"
// prevents audio-only voice notes from playing in an <audio> element on
// stricter engines (notably Safari). We probe the EBML Tracks table for the
// TrackType (1 = video, 2 = audio) and serve the correct type. The probe is
// cached per file (stat-based) so the hot path stays cheap.
const EBML_ID_SEGMENT = 0x18538067;
const EBML_ID_TRACKS = 0x1654ae6b;
const EBML_ID_TRACK_ENTRY = 0xae;
const EBML_ID_TRACK_TYPE = 0x83;
const TRACK_TYPE_VIDEO = 1;
const TRACK_TYPE_AUDIO = 2;
const WEBM_PROBE_LIMIT = 512;      // cap element scans per file
const WEBM_PROBE_HEADER_BYTES = 256 * 1024;

const webmProbeCache = new Map<string, { mtimeMs: number; size: number; isAudioOnly: boolean }>();
const WEBM_PROBE_CACHE_MAX = 512;

const readEbmlId = (buffer: Buffer, offset: number): { id: number; length: number } | null => {
  if (offset >= buffer.length) return null;
  const first = buffer[offset];
  let length = 1;
  if ((first & 0x80) !== 0) length = 1;
  else if ((first & 0x40) !== 0) length = 2;
  else if ((first & 0x20) !== 0) length = 3;
  else if ((first & 0x10) !== 0) length = 4;
  else return null;
  if (offset + length > buffer.length) return null;
  let id = 0;
  for (let i = 0; i < length; i++) id = (id << 8) | buffer[offset + i];
  return { id, length };
};

const readEbmlSize = (buffer: Buffer, offset: number): { size: number; length: number; known: boolean } | null => {
  if (offset >= buffer.length) return null;
  const first = buffer[offset];
  let length = 1;
  if ((first & 0x80) !== 0) length = 1;
  else if ((first & 0x40) !== 0) length = 2;
  else if ((first & 0x20) !== 0) length = 3;
  else if ((first & 0x10) !== 0) length = 4;
  else if ((first & 0x08) !== 0) length = 5;
  else if ((first & 0x04) !== 0) length = 6;
  else if ((first & 0x02) !== 0) length = 7;
  else if ((first & 0x01) !== 0) length = 8;
  else return null;
  if (offset + length > buffer.length) return null;
  const mask = 0xff >>> length; // clear the VINT marker bits
  let value = first & mask;
  for (let i = 1; i < length; i++) value = (value << 8) | buffer[offset + i];
  // Unknown size = every value bit set across all payload bytes (e.g. 0x1FFF...FF).
  let allOnes = (first & mask) === mask;
  for (let i = 1; i < length && allOnes; i++) allOnes = buffer[offset + i] === 0xff;
  return { size: value, length, known: !allOnes };
};

/** Returns `true` when the WebM carries only an audio track, `false` when it
 *  has a video track, and `null` when the file cannot be probed. */
function probeWebmIsAudioOnly(filePath: string): boolean | null {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const cached = webmProbeCache.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.isAudioOnly;
    }
    const fd = fs.openSync(filePath, 'r');
    let buffer: Buffer;
    try {
      const readLength = Math.min(WEBM_PROBE_HEADER_BYTES, stat.size);
      buffer = Buffer.alloc(readLength);
      const bytesRead = fs.readSync(fd, buffer, 0, readLength, 0);
      buffer = buffer.subarray(0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }

    let hasVideo = false;
    let hasAudio = false;
    let elements = 0;

    const walk = (start: number, end: number): void => {
      let offset = start;
      while (offset + 2 <= end && elements < WEBM_PROBE_LIMIT) {
        elements += 1;
        const idInfo = readEbmlId(buffer, offset);
        if (!idInfo) return;
        const sizeInfo = readEbmlSize(buffer, offset + idInfo.length);
        if (!sizeInfo) return;
        offset += idInfo.length + sizeInfo.length;
        if (idInfo.id === EBML_ID_TRACK_TYPE) {
          // TrackType payload is a 1-byte integer (1=video, 2=audio).
          if (offset < buffer.length) {
            const type = buffer[offset];
            if (type === TRACK_TYPE_VIDEO) hasVideo = true;
            else if (type === TRACK_TYPE_AUDIO) hasAudio = true;
          }
          if (hasVideo) return;
          if (!sizeInfo.known) return;
          offset += sizeInfo.size;
          continue;
        }
        if (!sizeInfo.known) {
          // Unknown-size containers (common for Segment/Tracks): descend when
          // they are containers we care about, otherwise stop scanning.
          if (idInfo.id === EBML_ID_SEGMENT || idInfo.id === EBML_ID_TRACKS || idInfo.id === EBML_ID_TRACK_ENTRY) {
            if (idInfo.id === EBML_ID_TRACK_ENTRY) walk(offset, end);
            else walk(offset, end);
          }
          return;
        }
        const payloadEnd = offset + sizeInfo.size;
        if (idInfo.id === EBML_ID_SEGMENT || idInfo.id === EBML_ID_TRACKS || idInfo.id === EBML_ID_TRACK_ENTRY) {
          walk(offset, Math.min(payloadEnd, end));
        }
        if (hasVideo) return;
        offset = payloadEnd;
      }
    };

    walk(0, buffer.length);

    const result = hasVideo ? false : hasAudio ? true : null;
    if (result !== null) {
      if (webmProbeCache.size >= WEBM_PROBE_CACHE_MAX) {
        const oldestKey = webmProbeCache.keys().next().value;
        if (oldestKey !== undefined) webmProbeCache.delete(oldestKey);
      }
      webmProbeCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, isAudioOnly: result });
    }
    return result;
  } catch {
    return null;
  }
}

// ============================================================================
// STATIC MEDIA SERVING
// ============================================================================
// byte ranges, which browsers require for seeking and progressive video load.
const publicDir = path.resolve(__dirname, '../public');
// Media files (images, videos, avatars, covers, chat attachments) are public
// content that the VANTA frontend embeds from a DIFFERENT origin than the API
// (for example https://<host>:3000 page embedding https://<host>:5000 media in
// development, or the frontend domain embedding the API/CDN domain in
// production). helmet() sets `Cross-Origin-Resource-Policy: same-origin` on
// every response by default; that policy makes browsers BLOCK these cross-origin
// no-cors media loads at the network layer (`net::ERR_BLOCKED_BY_RESPONSE.CORP`)
// before a single media byte is fetched, which previously surfaced as:
//   - Reels: <video> onError -> "Unable to load Reel"
//   - Avatars/covers: <img>/CSS background silently fails -> first-letter fallback
//   - Chat images: broken/never-rendered attachments
// Express.static's setHeaders runs when the file is sent (after helmet set the
// header), so we explicitly allow cross-origin embedding for STATIC MEDIA ONLY.
// API JSON responses keep helmet's safe same-origin default.
// Message attachments are never served from the public static directory.
// Authorized readers use the short-lived, participant-bound /api/media route.
// Never route private draft chunks through either public static mount.
app.use('/uploads', (req, res, next) => {
  try {
    if (decodeURIComponent(req.path).split(/[\\/]/).includes('.chunks')) { res.status(404).end(); return; }
    next();
  } catch { res.status(404).end(); }
});
app.use('/uploads', privateMediaStaticGuard);
app.use('/uploads', express.static(uploadStorageDir, {
  dotfiles: 'deny',
  etag: true,
  acceptRanges: true, // Range/byte requests: <video> seeking & progressive play
  setHeaders: (res, filePath) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (/\.mp4$/i.test(filePath)) res.setHeader('Content-Type', 'video/mp4');
    if (/\.webm$/i.test(filePath)) {
      // Voice notes are audio-only WebM (MediaRecorder audio/webm). Serving them
      // as video/webm prevents <audio> playback on stricter engines. Probe the
      // container's track table once (cached) and set the correct type.
      const audioOnly = probeWebmIsAudioOnly(filePath);
      res.setHeader('Content-Type', audioOnly === true ? 'audio/webm' : 'video/webm');
    }
    if (/\.mov$/i.test(filePath)) res.setHeader('Content-Type', 'video/quicktime');
    if (/\.mp3$/i.test(filePath)) res.setHeader('Content-Type', 'audio/mpeg');
    if (/\.m4a$/i.test(filePath)) res.setHeader('Content-Type', 'audio/mp4');
    if (/\.aac$/i.test(filePath)) res.setHeader('Content-Type', 'audio/aac');
    if (/\.wav$/i.test(filePath)) res.setHeader('Content-Type', 'audio/wav');
    if (/\.(?:ogg|oga|opus)$/i.test(filePath)) res.setHeader('Content-Type', 'audio/ogg');
    if (/\.(?:jpe?g|png|webp|gif|avif|mp4|webm|mov|mp3|m4a|aac|wav|ogg|oga|opus)$/i.test(filePath)) {
      res.setHeader('Cache-Control', process.env.NODE_ENV === 'production'
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=86400');
    }
  },
}));
app.use(express.static(publicDir, {
  maxAge: process.env.NODE_ENV === 'production' ? '1y' : '1d',
  immutable: process.env.NODE_ENV === 'production',
  etag: true,
  setHeaders: (res, filePath) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (filePath.endsWith('.png')) {
      res.setHeader('Content-Type', 'image/png');
    }
    if (/\.mp4$/i.test(filePath)) res.setHeader('Content-Type', 'video/mp4');
    if (/\.webm$/i.test(filePath)) res.setHeader('Content-Type', 'video/webm');
    if (/\.mov$/i.test(filePath)) res.setHeader('Content-Type', 'video/quicktime');
    if (/\.(?:jpe?g|png|webp|gif|avif|mp4|webm|mov)$/i.test(filePath)) {
      res.setHeader('Cache-Control', process.env.NODE_ENV === 'production'
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=86400');
    }
  },
}));

// ============================================================================
// API ROUTES
// ============================================================================

// Health check (no auth required).
// Includes a media-storage diagnostic so a redeploy that wipes an ephemeral
// uploads directory (Reel/"Unable to load Reel" MEDIA_ELEMENT_ERROR root cause)
// is visible instantly instead of surfacing only as broken <video> loads.
app.get('/health', async (req: Request, res: Response) => {
  const mediaStorage = await getStorageDiagnostics();

  // Database reachability probe. This is what makes a broken deploy legible:
  // the migration step runs in Railway's pre-deploy phase, so by the time this
  // endpoint is reachable the schema should already be applied. If the database
  // is unreachable here, the process is up but cannot serve traffic — report it
  // instead of returning a bare "ok". Never leaks credentials or schema details.
  let database: { status: 'ok' | 'unreachable' };
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = { status: 'ok' };
  } catch {
    database = { status: 'unreachable' };
  }

  res.status(200).json({
    status: 'ok',
    message: 'VANTA API is running',
    version: process.env.npm_package_version || '1.0.0',
    timestamp: new Date().toISOString(),
    database,
    mediaStorage,
  });
});

// API version info
app.get('/api/version', (req: Request, res: Response) => {
  res.status(200).json({
    version: 'v1',
    features: ['auth', '2fa', 'rbac', 'rate-limiting', 'bot-protection', 'csrf-protection', 'audit-logging', 'ai-recommendations', 'ai-moderation', 'ai-nlp', 'ai-analytics', 'ai-fraud'],
  });
});

// Mount routes with rate limiting
app.use('/api/auth', authRoutes);
// Google + Telegram OAuth / OIDC (Authorization Code flow, server-side).
// Mounted separately from /api/auth routes so the browser-facing
// authorize/callback redirect endpoints are not blocked by the login limiter.
app.use('/api/auth/oauth', oauthRoutes);

// Protected routes with rate limiting
app.use('/api/profiles', profileRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/wallets', walletRoutes);
// Provider payment webhook (HMAC-authenticated, no user session required).
// This is the ONLY path that credits coins for a LIVE purchase.
app.use('/api/payments', paymentsRoutes);
app.use('/api/welcome-reward', welcomeRewardRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/expressions', klipyRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/live', liveRoutes);
app.use('/api/gifts', giftRoutes);
// Gold Verified Follower Rewards (creator campaigns + follower claims).
app.use('/api/follower-rewards', followerRewardsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/appeals', appealRoutes);
app.use('/api/monetization', monetizationRoutes);
app.use('/api/stories', storyRoutes);
app.use('/api/feed', feedRoutes);
app.use('/api/link-preview', linkPreviewRoutes);
app.use('/api/search', rateLimiter.search, searchRoutes);
app.use('/api/upload', rateLimiter.upload, uploadRoutes);
app.use('/api/reels', reelRoutes);
app.use('/api/communities', communityRoutes);
app.use('/api/channels', channelRoutes);
app.use('/api/groups', groupRoutes);
app.use('/api/compliance', complianceRoutes);

// Verification & Creator Membership routes
app.use('/api/verification', verificationRoutes);

// VANTA Homes — property rental marketplace (public + authenticated + admin)
app.use('/api/homes', rateLimiter.api, homesRoutes);

// Creator Studio routes (real aggregated metrics for the authenticated creator)
app.use('/api/creator', creatorRoutes);

// Ad routes
app.use('/api/ads', adRoutes);

// WebRTC ICE server configuration for private calls (public STUN/TURN list).
app.use('/api/rtc', rtcRoutes);

// OS-level push notifications: device token registration + public push config.
app.use('/api/push', pushRoutes);

// Server-side call session lookup (push "Answer" action / cold-start join).
app.use('/api/calls', callsRoutes);

// ============================================================================
// AI ROUTES
// ============================================================================
app.use('/api/ai', aiRouter);

// ============================================================================
// ANALYTICS ROUTES
// ============================================================================
// Two complementary analytics routers are mounted:
//  1. analyticsRoutes  (src/routes/analytics.routes.ts)  — platform overview,
//     user/creator/content/revenue/stream/search/notification/AI metrics,
//     dashboard snapshot, event tracking, alerts, marketing & reports.
//     Its controllers already respond with { success, data }.
//  2. analyticsRouter  (src/analytics/analytics.routes.ts) — metric definitions,
//     realtime metrics and the executive/revenue/growth/operations/creator/
//     product dashboards. Its handlers respond with a bare payload, so the
//     wrapAnalyticsResponse middleware normalizes them to { success, data }
//     so the frontend can unwrap every /api/analytics response identically.
app.use('/api/analytics', analyticsRoutes);
app.use('/api/analytics', (req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = ((body: any) => {
    if (body && typeof body === 'object' && ('success' in body || 'error' in body)) {
      return originalJson(body);
    }
    return originalJson({ success: true, data: body });
  }) as any;
  next();
});
app.use('/api/analytics', analyticsRouter);

// ============================================================================
// WEBSOCKET SECURITY
// ============================================================================

const io = new Server(httpServer, {
  ...(realtimeConfig?.transport === 'websocket' ? { transports: ['websocket' as const] } : {}),
  allowRequest: (_req, callback) => callback(null, !traffic.draining && realtimeAdapter.ready),
  cors: {
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      if (isOriginAllowed(origin, corsAllowedOrigins, isProduction)) {
        callback(null, true);
        return;
      }
      callback(new Error('Not allowed by CORS'));
    },
    methods: ['GET', 'POST'],
    credentials: true,
  },
  // Rate limiting for WebSocket connections
  maxHttpBufferSize: 1e6, // 1MB max message size
  pingTimeout: 60000,
  pingInterval: 25000,
});

// Authenticate WebSocket connections using enterprise security
io.use(authenticateSocket);
registerVAiLive(io);

// Initialize Socket.io handlers
handleChatSocket(io, realtimeConfig ? { ready: () => realtimeAdapter.ready } : undefined);
handleLiveSocket(io, (work, interval) => {
  backgroundDrain.schedule(coordinated('liveSweep', work), interval, false);
});
handleGiftSocket(io);
setNotificationIO(io);
setSocialEventsIO(io);

// Register AI Socket.io handlers
registerAISocketHandlers(io);

// Register Analytics Socket.io handlers
registerAnalyticsSocketHandlers(io);
// Register on every replica even before its first local client connects.
for (const name of ['/', '/gifts', '/analytics']) registerSessionNamespace(io.of(name));

// Global socket connection handler
io.on('connection', (socket) => {
  handleConnect(socket as any, false);
  const userId = socket.data?.userId || (socket as any).userId;
  if (userId) socket.join(`user_${userId}`);
  
  socket.on('disconnect', () => {
    handleDisconnect(socket as any, false);
  });
});

// ============================================================================
// SECURITY HEADERS
// ============================================================================

// Security headers middleware (additional to helmet)
app.use((req: Request, res: Response, next) => {
  // Permissions Policy - allow camera and microphone for live streaming
  res.setHeader('Permissions-Policy', 
    'camera=(self), microphone=(self), geolocation=(), interest-cohort=()');
  
  // Clear-Site-Data for logout endpoints
  if (req.path === '/api/auth/logout') {
    res.setHeader('Clear-Site-Data', '"cache", "cookies", "storage"');
  }
  
  next();
});

// ============================================================================
// ERROR HANDLING
// ============================================================================

// 404 handler
app.use((req: Request, res: Response) => {
  sendError(res, new AppError(404, 'NOT_FOUND', 'The page you are looking for does not exist.'), {
    diagnostic: { route: `${req.method} ${req.path}` },
  });
});

// Global error handler
app.use((err: Error, req: Request, res: Response, next: any) => {
  auditLog.log({
    action: 'SERVER_ERROR',
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
    metadata: {
      method: req.method,
      path: req.path,
      error: err.message,
    },
    severity: 'ERROR' as any,
  });

  // Normalized, user-safe response. Raw internals are logged server-side in
  // sendError and must never reach the client.
  sendError(res, err, { diagnostic: { route: `${req.method} ${req.path}` } });
});

// ============================================================================
// SERVER STARTUP
// ============================================================================

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    // Initialize security layer
    await initializeSecurity();

    // Validate the coin-payment configuration at startup. In live mode a
    // missing/malformed VANTA_COIN_PAYMENT_ADDRESS keeps live purchases
    // disabled (never a silent fallback to test mode). Surfaced to operators.
    try {
      const { validateCoinPaymentConfig } = await import('./config/coin-payments.config');
      const coinConfig = validateCoinPaymentConfig();
      console.info(
        `[COIN-PAYMENTS] Effective mode: ${coinConfig.mode} | ` +
        `live address configured: ${Boolean(coinConfig.depositAddress && coinConfig.addressValid)} | ` +
        `webhook secret configured: ${coinConfig.webhookSecretConfigured}`
      );
      for (const warning of coinConfig.warnings) {
        console.warn(`[COIN-PAYMENTS] ${warning}`);
      }
      for (const error of coinConfig.errors) {
        console.error(`[COIN-PAYMENTS] ${error}`);
      }
      if (coinConfig.mode === 'test' && !coinConfig.isProduction) {
        console.warn('[COIN-PAYMENTS] Sandbox/test payment mode is ACTIVE — simulated purchases do not move real funds.');
      }
    } catch (configError) {
      // Startup must not hard-fail on a non-critical config check.
      console.warn('[COIN-PAYMENTS] Config validation could not run:', configError);
    }

    // Initialize performance monitoring alerts
    setupDefaultAlerts();

    // Initialize analytics engine
    analyticsEngine.initialize();

    // Start cache warming for frequently accessed data
    startCacheWarming();

    // Connect to database
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL is not set. Set it in .env or environment.');
    }

    // Schema provisioning is a NO-OP by default: production migrations run
    // ONCE per deployment in Railway's pre-deploy phase (railway.json ->
    // deploy.preDeployCommand -> dist/deploy/migrate-deploy.js), before any
    // replica starts, so replicas can never run migrations concurrently.
    // provisionDatabaseSchema() only acts when the operator sets
    // VANTA_PROVISION_SCHEMA_ON_START=true as a fallback for the case where a
    // platform setting overrides the pre-deploy command.
    provisionDatabaseSchema();

    await prisma.$connect();

    // Media-storage persistence beacon: production Reels/"Unable to load Reel"
    // failures happen when LOCAL storage points at an EPHEMERAL container disk
    // (no Railway volume / UPLOAD_STORAGE_DIR unset): uploads work, rows persist,
    // then the next restart wipes the bytes and every stored URL 404s as JSON.
    // Log loudly at boot so the broken state is caught before users hit it.
    if (process.env.NODE_ENV === 'production') {
      try {
        const { getStorageDiagnostics } = await import('./services/upload.service');
        const storage = await getStorageDiagnostics();
        if (storage.mode === 'local' && !storage.healthy) {
          console.error(
            `[MediaStorage] UNHEALTHY: ${storage.missingOnDisk} of ${storage.dbReferencedUploads} uploaded files are ` +
            `MISSING from the uploads directory (${storage.uploadStorageDir}). This is usually an EPHEMERAL storage ` +
            `misconfiguration: attach a persistent Railway volume and set UPLOAD_STORAGE_DIR to a path inside it ` +
            `(e.g. UPLOAD_STORAGE_DIR=/data/uploads with a volume mounted at /data). ` +
            `Media URLs returned by the API will 404 and browsers report "Unable to load Reel".`
          );
        } else if (storage.mode === 'local' && !storage.storageDirEnvConfigured) {
          console.warn(
            `[MediaStorage] UPLOAD_STORAGE_DIR is not set; uploads go to ${storage.uploadStorageDir}. ` +
            `If this container filesystem is ephemeral (e.g. Railway without a volume), files are lost on restart.`
          );
        }
      } catch (storageError) {
        console.warn('[MediaStorage] Startup diagnostics skipped:', storageError);
      }
    }

    // Immediately clean up any Live sessions abandoned by a previous process
    // (heartbeat older than 30s), so a host is never blocked by a stale "active".
    try {
      await maintenance.run('liveSweep', async () => {
        const { liveService } = await import('./services/live.service');
        await liveService.sweepStaleLiveStreams();
      });
    } catch (sweepError) {
      console.warn('[LiveSweep] Startup sweep skipped:', sweepError);
    }

    // Remove OAuth state records whose short TTL has elapsed (expired states
    // are already rejected by verifyOAuthState; this just keeps the table
    // bounded across redeploys).
    try {
      await maintenance.run('oauthSweep', async () => {
        const { sweepExpiredOAuthStates } = await import('./services/oauth.service');
        const removed = await sweepExpiredOAuthStates();
        if (removed > 0) {
          console.log(`[OAuthState] Startup sweep removed ${removed} expired OAuth state record(s).`);
        }
      });
    } catch (sweepError) {
      console.warn('[OAuthState] Startup sweep skipped:', sweepError);
    }

    // Status media is ephemeral. Read-time expiration remains authoritative;
    // a recurring bounded cleanup deletes the underlying storage assets.
    const expireStatuses = async (): Promise<void> => {
      try {
        const { sweepExpiredStatuses } = await import('./services/status-expiry.service');
        const result = await sweepExpiredStatuses();
        if (result.stories || result.files || result.failed) console.log('[StatusExpiry]', result);
      } catch (error) {
        console.warn('[StatusExpiry] Sweep failed; will retry:', error);
      }
    };
    void expireStatuses();
    const statusExpiryTimer = setInterval(expireStatuses, 60_000);
    statusExpiryTimer.unref();

    // Expired group chat attachments: bounded, evidence-aware physical cleanup.
    // Storage failures retain their metadata for retry; no new deletion policy
    // is applied to direct chats or groups whose owner left expiry disabled.
    const expireChatMedia = async (): Promise<void> => {
      try {
        const { sweepExpiredChatMedia } = await import('./services/chat-media-expiry.service');
        const result = await sweepExpiredChatMedia();
        if (result.files || result.failed) console.log('[ChatMediaExpiry]', result);
      } catch (error) { console.warn('[ChatMediaExpiry] Sweep failed; will retry:', error); }
    };
    backgroundDrain.schedule(expireChatMedia, 5 * 60_000);
    backgroundDrain.schedule(async () => {
      try { const { sweepExpiredPostStages } = await import('./services/chunk-upload.service'); await sweepExpiredPostStages(); }
      catch { console.warn('[PostDraftStage] Cleanup will retry'); }
    }, 60_000);
    backgroundDrain.schedule(async () => {
      try {
        const { publishScheduledReplies } = await import('./services/scheduled-replies');
        await publishScheduledReplies();
      } catch { console.warn('[ScheduledReplies] Sweep unavailable. Will retry.'); }
    }, 30_000);
    backgroundDrain.schedule(async () => {
      try {
        const { sweepAgeReviews } = await import('./services/age-review.service');
        await sweepAgeReviews();
        // Only report successful completion; never log identities or evidence.
        console.log('[AgeReviewRetention] Sweep completed');
      }
      catch { console.warn('[AgeReviewRetention] Sweep failed; will retry'); }
      try {
        const { monitorAgeEvidenceHolds } = await import('./services/age-review.service');
        const overdue = await monitorAgeEvidenceHolds();
        if (overdue) console.warn('[AgeReviewHoldMonitor] Newly overdue evidence holds:', overdue);
      } catch { console.warn('[AgeReviewHoldMonitor] Monitor failed; will retry'); }
    }, 5 * 60_000);
    // Retention stays active after rollout is turned off; expired content is
    // hidden on reads even if the bounded cleanup is temporarily unavailable.
    backgroundDrain.schedule(async () => {
      try { const { sweepVAiRetention } = await import('./ai/v-ai-history'); await sweepVAiRetention(); }
      catch { console.warn('[VAiRetention] Sweep failed; will retry'); }
    }, 15 * 60_000);

    // Gold Verified Follower Rewards: expire due campaigns (refund unused
    // reservation to the creator's available balance). Runs at startup and on
    // an interval; claims also lazily enforce expiration so a downtime window
    // can never allow a claim past `expiresAt`.
    const expireDueRewards = async (): Promise<void> => {
      try {
        const { followerRewardService } = await import('./services/follower-reward.service');
        const processed = await followerRewardService.expireDueCampaigns();
        if (processed > 0) {
          console.log(`[FollowerRewards] Expired ${processed} due reward campaign(s).`);
        }
      } catch (sweepError) {
        console.warn('[FollowerRewards] Expiry sweep skipped:', sweepError);
      }
    };
    backgroundDrain.schedule(coordinated('rewardExpiry', expireDueRewards), 15 * 60 * 1000);

    // Local-calendar celebrations with bounded catch-up and durable deduplication.
    backgroundDrain.schedule(coordinated('userMilestones', sweepUserMilestones), MILESTONE_SWEEP_INTERVAL);

    // Verification badge expiry: flip overdue ACTIVE badges to EXPIRED so
    // persisted state matches the read-time enforcement that already gates
    // every public badge render. Runs at startup and hourly afterwards.
    const sweepVerificationBadges = async (): Promise<void> => {
      try {
        const { verificationService } = await import('./services/verification.service');
        const expired = await verificationService.sweepExpiredBadges();
        if (expired > 0) {
          console.log(`[Verification] Expired ${expired} overdue verification badge(s).`);
        }
      } catch (sweepError) {
        console.warn('[Verification] Badge expiry sweep skipped:', sweepError);
      }
    };
    backgroundDrain.schedule(coordinated('verificationExpiry', sweepVerificationBadges), 60 * 60 * 1000);

    // CEO/Admin initial allocation: grants the canonical CEO account exactly
    // 1,000,000 VANTA Coins ONCE through the real wallet/ledger system. The
    // service is idempotent and database-gated — safe to run on every startup
    // in every environment, including production (see
    // src/services/admin-dev-wallet.service.ts).
    try {
      const { seedAdminDevWallet } = await import('./services/admin-dev-wallet.service');
      const devWalletResult = await seedAdminDevWallet(prisma);
      if (devWalletResult.action === 'granted') {
        console.log(`[SEED] CEO/Admin initial allocation granted: ${devWalletResult.balanceAfter.toLocaleString()} VANTA Coins`);
      } else if (devWalletResult.action === 'seed-already-available') {
        console.log(`[SEED] CEO/Admin initial allocation already present: ${devWalletResult.balanceAfter.toLocaleString()} VANTA Coins`);
      } else {
        console.log(`[SEED] ${devWalletResult.message}`);
      }
    } catch (seedError) {
      console.warn('[SEED] CEO/Admin allocation seeding skipped:', seedError);
    }

    // Purchase catalog provisioning: ensures the canonical VANTA Coin packages
    // (`SparkCoinPackage`) and Verified Badge plans (`SubscriptionPlan`) exist
    // as REAL database rows on every boot. Production (Railway) never runs
    // `npm run seed` on deploy, so without this step the `SparkCoinPackage`
    // table stays empty/mismatched and EVERY coin purchase fails the
    // `PurchaseOrder_packageId_fkey` foreign key. Idempotent upsert — safe to
    // run every startup, never duplicates rows.
    try {
      const { ensureCanonicalPurchaseCatalog } = await import('./services/purchase-catalog.service');
      const catalog = await ensureCanonicalPurchaseCatalog(prisma);
      console.log(
        `[SEED] Purchase catalog ready: ${catalog.coinPackages} coin package(s), ` +
        `${catalog.badgePlans} badge plan(s), ${catalog.legacyDeactivated} legacy package(s) retired.`
      );
    } catch (catalogError) {
      console.warn('[SEED] Purchase catalog provisioning skipped:', catalogError);
    }

    // Crypto purchase monitoring is intentionally paused while purchases and
    // verification are under maintenance. Existing wallet balances, ledgers,
    // withdrawals, and completed entitlements remain untouched.

    // Install distributed room delivery before accepting any connection.
    if (traffic.draining) return;
    await realtimeAdapter.start(io);
    // The new monitor only scans unique invoices when explicitly configured.
    const { startShopCryptoMonitor } = await import('./services/shop-crypto.service');
    startShopCryptoMonitor();
    const { startTreasurySettlementWorker } = await import('./services/shop-treasury-auto.service');
    startTreasurySettlementWorker();

    // Start HTTP server
    if (traffic.draining) { realtimeAdapter.close(); return; }
    httpServer.listen(PORT, () => {
      traffic.markServing();
      if (process.env.VANTA_MEDIA_BACKUP_ENABLED === 'yes') backgroundDrain.schedule(() => runMediaBackupWindow(), 15 * 60 * 1000);
      if (process.env.VANTA_DEPENDENCY_TELEMETRY_ENABLED === 'true' && !traffic.draining) {
        const dependencies = new DependencyTelemetry({
          postgres: new DependencyProbe(true, async () => { await prisma.$queryRaw`SELECT 1`; return true; }),
          redis_cache: new DependencyProbe(process.env.VANTA_REDIS_CACHE_ENABLED === 'true', () => cacheService.probeRedis()),
          redis_realtime: new DependencyProbe(Boolean(realtimeConfig), async () => realtimeAdapter.ready),
        }, alertDelivery.enqueue);
        backgroundDrain.schedule(() => dependencies.sample(), 60000);
      }
      console.info(`Server running on port ${PORT}`);
      console.info(`Environment: ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (error) {
    console.error('Server startup failed:', error);
    if (process.env.NODE_ENV === 'production' || realtimeConfig) {
      realtimeAdapter.close();
      process.exit(1);
    } else {
      console.warn('Continuing despite startup errors in non-production environment.');
      if (traffic.draining) return;
      httpServer.listen(PORT, () => {
        console.log(`Server is running on port ${PORT} (degraded mode)`);
      });
    }
  }
}


// Cache warming - pre-populate frequently accessed data
function startCacheWarming(): void {
  const warmer = cacheService.warmerInstance;
  
  // Warm trending content every 5 minutes
  warmer.register('trending', async () => {
    try {
      const { feedService } = require('./services/feed.service');
      const trending = await feedService.getTrending({ limit: 50 });
      await cacheService.set('trending', trending, 300_000);
    } catch {
      // Ignore warming errors
    }
  }, 300_000);

  // Warm active live streams every 30 seconds
  warmer.register('live:active', async () => {
    try {
      const { liveService } = require('./services/live.service');
      const streams = await liveService.getActiveStreams(undefined, 50);
      await cacheService.set('live:active', streams, 30_000);
    } catch {
      // Ignore warming errors
    }
  }, 30_000);

  warmer.start();
}

// Opt in only after the platform shutdown deadline and staging tests are verified.
if (process.env.VANTA_GRACEFUL_SHUTDOWN_ENABLED === 'true') {
  const shutdown = (signal: string): void => {
    if (traffic.draining) return;
    traffic.beginDrain();
    stopHttpTelemetry();
    console.info('[Shutdown] Draining:', signal);
    cacheService.warmerInstance.stop();
    void shutdownWithin(async () => {
      const sweeps = backgroundDrain.stop();
      // Socket.IO closes its clients and the underlying HTTP server. Node waits
      // for already accepted HTTP responses before the close callback returns.
      await Promise.all([sweeps, new Promise<void>(resolve => { void io.close(() => resolve()); })]);
      realtimeAdapter.close();
      // Alert delivery is best effort and must not delay core resource cleanup.
      const alerts = alertDelivery.close(2000);
      const results = await Promise.allSettled([alerts, cacheService.closeRedisConnection(), prisma.$disconnect()]);
      if (results.some(result => result.status === 'rejected')) throw new Error('Shutdown resource cleanup failed');
    }, 25000).then(clean => {
      console.info('[Shutdown] Finished:', clean ? 'drained' : 'deadline or cleanup failure');
      process.exit(clean ? 0 : 1);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
