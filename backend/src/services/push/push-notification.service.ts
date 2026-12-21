import { ageEligibility } from '../../security/ageEligibility';
import { createHash, randomUUID } from "crypto";
import { prisma } from "../../prisma";
import { DurableQueueClient, DurableQueueRepository } from "../durable-queue.repository";
import { metricsCollector } from "../monitoring.service";
import { jobQueue, JOB_TYPES, JOB_PRIORITY } from "../queue.service";
import { webPushProvider } from "./web-push.provider";
import { fcmProvider } from "./fcm.provider";
import { presenceRegistry } from "./presence-registry";
import type { PushProvider } from "./push-provider.interface";
import type { CallPushEvent, PushDeviceRecord, PushNotificationPayload, PushSendResult } from "./push-types";

// ============================================================================
// PushNotificationService — the single entry point for OS-level push delivery.
//
// The rest of VANTA never talks to FCM / Web Push directly. It calls:
//   pushNotificationService.sendToUser(userId, { eventId, type, title, body, data })
// and the service resolves the user's active devices, picks the right provider
// (webpush for PWA subscriptions, fcm for Android/iOS tokens), enforces
// idempotency (UNIQUE(eventId, deviceId) in the PushDelivery ledger), rate
// limits, invalid-dead-token cleanup, retries (existing JobQueue), structured
// logging and observability counters.
// ============================================================================

const MAX_DEVICES_PER_USER = 20;
const MAX_PUSHES_PER_USER_PER_MINUTE = 40;
const TERMINAL_STATUSES = new Set(["SENT", "INVALID_TOKEN", "SKIPPED"]);
const PUSH_DELIVER_JOB = "push:deliver";
const CALL_EXPIRE_JOB = "call:expire";
const CALL_RING_TIMEOUT_MS = 90_000;

// Notification types that produce an OS push when the recipient is offline.
// Normalized to lowercase; every type in the app's Notification table maps here.
const PUSHABLE_TYPES = new Set([
  "follow",
  "like",
  "comment",
  "mention",
  "message",
  "chat_request",
  "delegation_invite",
  "group",
  "channel",
  "live",
  "gift",
  "wallet",
  "system",
  "milestone",
]);

const PROVIDERS: Record<string, PushProvider> = {
  webpush: webPushProvider,
  fcm: fcmProvider,
};

const parseDeviceToken = (token: string | unknown): { ok: boolean; error?: string } => {
  if (typeof token !== "string" || token.length < 20 || token.length > 20_000) {
    return { ok: false, error: "Invalid token" };
  }
  return { ok: true };
};
export class PushNotificationService {
  private sendTimestamps = new Map<string, number[]>();

  constructor() {
    this.registerQueueHandlers();
  }

  // --------------------------------------------------------------------------
  // Device registration (authenticated)
  // --------------------------------------------------------------------------

  async registerDevice(
    userId: string,
    input: { token: string; platform?: string; provider?: string; deviceModel?: string; appVersion?: string }
  ) {
    const platform = normalizeEnum(input.platform, ["web", "android", "ios"], "web");
    const provider = normalizeEnum(input.provider, ["webpush", "fcm"], "webpush");

    const token = typeof input.token === "string" ? input.token.trim() : "";
    const valid = parseDeviceToken(token);
    if (!valid.ok) throw new Error(valid.error);

    // Web push tokens must be a valid PushSubscription JSON blob.
    if (provider === "webpush") {
      try {
        const sub = JSON.parse(token);
        if (!sub || typeof sub.endpoint !== "string" || !sub.keys || typeof sub.keys.p256dh !== "string" || typeof sub.keys.auth !== "string") {
          throw new Error("bad subscription");
        }
      } catch {
        throw new Error("Token is not a valid web push subscription");
      }
    }
    if (provider === "fcm" && token.length < 20) throw new Error("Token is not a valid FCM registration token");

    // A malicious client must not be able to take over another user's row: the
    // token unique key means an existing row belongs to the current user or we
    // reject it loudly instead of silently re-parenting someone else's device.
    const existing = await prisma.pushDevice.findUnique({ where: { token } });
    if (existing && existing.userId !== userId) {
      throw new Error("Token is already registered to another account");
    }

    if (!existing) {
      const activeCount = await prisma.pushDevice.count({ where: { userId, isActive: true } });
      if (activeCount >= MAX_DEVICES_PER_USER) {
        throw new Error(`Too many active devices (max ${MAX_DEVICES_PER_USER}). Remove an old device first.`);
      }
    }

    const metadata = {
      platform,
      provider,
      deviceModel: typeof input.deviceModel === "string" ? input.deviceModel.slice(0, 120) : existing?.deviceModel,
      appVersion: typeof input.appVersion === "string" ? input.appVersion.slice(0, 40) : existing?.appVersion,
      isActive: true,
      lastSeenAt: new Date(),
    };
    // Do not upsert by token alone: another account may create the unique
    // token between our lookup and write. A conflicting insert fails closed.
    // Existing rows are updated only under the authenticated owner predicate.
    let device;
    if (existing) {
      const updated = await prisma.pushDevice.updateMany({
        where: { id: existing.id, token, userId },
        data: metadata,
      });
      if (updated.count !== 1) throw new Error("Device registration changed; retry");
      device = await prisma.pushDevice.findUnique({ where: { token } });
      if (!device || device.userId !== userId) throw new Error("Device registration changed; retry");
    } else {
      device = await prisma.pushDevice.create({ data: { userId, token, ...metadata } });
    }

    console.log(
      JSON.stringify({
        event: "push_token_registered",
        userId,
        deviceId: device.id,
        platform: device.platform,
        provider: device.provider,
        createdAt: new Date().toISOString(),
      })
    );
    return device;
  }

  async listDevices(userId: string) {
    return prisma.pushDevice.findMany({
      where: { userId },
      orderBy: { lastSeenAt: "desc" },
      select: {
        id: true,
        platform: true,
        provider: true,
        deviceModel: true,
        appVersion: true,
        isActive: true,
        lastSeenAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  /** Deactivate a device (client calls this when the user signs out on a device). */
  async unregisterDevice(userId: string, deviceId: string) {
    const device = await prisma.pushDevice.findFirst({ where: { id: deviceId, userId } });
    if (!device) return false;
    await prisma.pushDevice.update({ where: { id: device.id }, data: { isActive: false } });
    console.log(JSON.stringify({ event: "push_token_invalidated", userId, deviceId: device.id, reason: "unregistered_by_user" }));
    return true;
  }

  async unregisterByToken(userId: string, token: string) {
    const device = await prisma.pushDevice.findUnique({ where: { token } });
    if (!device || device.userId !== userId) return false;
    await prisma.pushDevice.update({ where: { id: device.id }, data: { isActive: false } });
    console.log(JSON.stringify({ event: "push_token_invalidated", userId, deviceId: device.id, reason: "unregistered_by_user" }));
    return true;
  }

  /** Periodically drop devices that have been inactive for a long time. */
  async pruneInactiveDevices(beforeDays: number = 120) {
    const cutoff = new Date(Date.now() - beforeDays * 86_400_000);
    const result = await prisma.pushDevice.updateMany({
      where: { isActive: true, lastSeenAt: { lt: cutoff } },
      data: { isActive: false },
    });
    if (result.count > 0) {
      console.log(JSON.stringify({ event: "push_devices_pruned", count: result.count, beforeDays }));
    }
    return result.count;
  }
// --------------------------------------------------------------------------
  // Send API
  // --------------------------------------------------------------------------

  /**
   * Deliver a push to every ACTIVE device belonging to `userId`.
   *
   * @param opts.onlyIfOffline When true (default), pushes are suppressed for
   *   browser devices when the user has a live Socket.IO connection. Android
   *   FCM still delivers because socket presence cannot prove foreground visibility.
   *   Call and other high-priority flows pass false.
   */
  async sendToUser(
    userId: string,
    payload: PushNotificationPayload,
    opts: { onlyIfOffline?: boolean } = {}
  ): Promise<PushSendResult[]> {
    if (!payload.eventId) throw new Error("PushNotificationPayload.eventId is required (idempotency)");
    // A user-level socket may belong to another device or a backgrounded
    // Android WebView. Keep browser dedup, but never use it to silence Android.
    const suppressWeb = opts.onlyIfOffline !== false && presenceRegistry.isConnected(userId);
    if (!this.throttleAllowed(userId)) {
      console.warn(JSON.stringify({ event: "push_send_throttled", userId, type: payload.type }));
      return [];
    }

    const devices = await prisma.pushDevice.findMany({ where: { userId, isActive: true }, take: MAX_DEVICES_PER_USER });
    const targets = suppressWeb ? devices.filter(device => device.platform === "android" && device.provider === "fcm") : devices;
    return Promise.all(targets.map((device) => this.deliver(device, payload)));
  }

  /** Fixed-content test for a single active Android device owned by the caller. */
  async sendAndroidTest(userId: string, deviceId: string): Promise<"sent" | "paused" | "not-found" | "failed"> {
    const prefs = await prisma.notificationPreferences.findUnique({ where: { userId }, select: { pushAlerts: true } });
    if (prefs?.pushAlerts === false) return "paused";
    const device = await prisma.pushDevice.findFirst({
      where: { id: deviceId, userId, isActive: true, platform: "android", provider: "fcm" },
    });
    if (!device) return "not-found";
    const result = await this.deliver(device, {
      eventId: `device-test:${randomUUID()}`,
      type: "system",
      title: "VANTA notifications",
      body: "Your device can receive VANTA notifications.",
      data: { type: "system", route: "/settings/notifications" },
      priority: "high",
      ttlSeconds: 60,
    }, false);
    return result.status === "SENT" ? "sent" : "failed";
  }

  async sendToDevices(devices: PushDeviceRecord[], payload: PushNotificationPayload): Promise<PushSendResult[]> {
    return Promise.all(devices.map((device) => this.deliver(device, payload)));
  }
async sendToToken(
    token: string,
    payload: PushNotificationPayload,
    opts: { userId?: string } = {}
  ): Promise<PushSendResult[]> {
    const device = await prisma.pushDevice.findUnique({ where: { token } });
    if (!device || !device.isActive) return [];
    if (opts.userId && device.userId !== opts.userId) return [];
    return [await this.deliver(device, payload)];
  }

  /**
   * Entry point used by NotificationService.createNotification: push a newly
   * created in-app notification to the user's devices while they are offline.
   * Never throws — push failures must never affect notification creation.
   */
  async dispatchForCreatedNotification(notification: {
    id: string;
    userId: string;
    type: string;
    title: string;
    message: string;
    data?: string | null;
  }): Promise<PushSendResult[]> {
    try {
      const type = normalizeType(notification.type);
      if (!PUSHABLE_TYPES.has(type)) return []; // e.g. live_interaction noise
      if (!(await this.pushEnabledForUser(notification.userId))) return [];
      const data = parseMetadata(notification.data || null);
      const conversationId = typeof data.conversationId === "string" ? data.conversationId : "";
      const isChat = ["message", "group", "channel"].includes(type) && /^[A-Za-z0-9_-]{1,200}$/.test(conversationId);
      // Stable per-conversation display identity; delivery identity remains per message.
      const tag = isChat
        ? "vanta-chat-" + createHash("sha256").update(JSON.stringify([notification.userId, conversationId])).digest("hex")
        : "vanta-event-" + createHash("sha256").update(notification.id).digest("hex");

      return await this.sendToUser(notification.userId, {
        eventId: `notification:${notification.id}`,
        type,
        title: notification.title || type,
        body: notification.message || "",
        data: { ...data, notificationId: notification.id, type },
        priority: type === "wallet" || type === "system" || type === "milestone" ? "high" : "normal",
        tag,
        renotify: isChat,
      }, { onlyIfOffline: true });
    } catch (error) {
      console.error("[push] dispatch for created notification failed:", (error as Error)?.message || error);
      return [];
    }
  }

  // --------------------------------------------------------------------------
  // Call notifications (highest priority)
  // --------------------------------------------------------------------------

  async notifyIncomingCall(calleeId: string, session: { callId: string; conversationId: string; callerId: string; type: string; callerName?: string }): Promise<PushSendResult[]> {
    if (!(await this.pushEnabledForUser(calleeId, true))) return [];
    const ttlSeconds = Math.max(45, Math.floor(CALL_RING_TIMEOUT_MS / 1000));
    const tag = `vanta-call-${session.callId}`;
    const callerName = session.callerName?.slice(0, 80) || "Someone";
    return this.sendToUser(calleeId, {
      eventId: `call:${session.callId}`,
      type: "incoming_call",
      title: session.type.toLowerCase() === "video" ? "Incoming VANTA video call" : "Incoming VANTA voice call",
      body: `${callerName} is calling you`,
      priority: "high",
      ttlSeconds,
      tag,
      renotify: true,
      requireInteraction: true,
      vibrate: "[[400,200,300,200,400]]",
      sound: "/sounds/vanta-ringtone.mp3",
      icon: "/branding/pwa-192.png",
      actions: [
        { action: "answer", title: "Answer" },
        { action: "decline", title: "Decline" },
      ],
      data: { type: "incoming_call", callId: session.callId, callerId: session.callerId, conversationId: session.conversationId, callType: session.type, callerName },
    }, { onlyIfOffline: false });
  }

  /** Push used to dismiss a still-visible incoming-call notification (cancel/answer on another device). */
  async notifyCallResolution(calleeId: string, callId: string, event: Extract<CallPushEvent, "call_cancelled" | "call_answered" | "call_declined" | "call_ended">): Promise<PushSendResult[]> {
    const tag = `vanta-call-${callId}`;
    const labels: Record<string, string> = {
      call_cancelled: "Call cancelled",
      call_answered: "Call answered",
      call_declined: "Call declined",
      call_ended: "Call ended",
    };
    return this.sendToUser(calleeId, {
      eventId: `call-resolve:${callId}:${event}`,
      type: event,
      title: labels[event],
      body: "",
      priority: "normal",
      ttlSeconds: 120,
      tag,
      data: { type: event, callId },
    }, { onlyIfOffline: false });
  }

  async notifyMissedCall(calleeId: string, callId: string, callerName?: string): Promise<PushSendResult[]> {
    if (!(await this.pushEnabledForUser(calleeId))) return [];
    return this.sendToUser(calleeId, {
      eventId: `call-resolve:${callId}:missed_call`,
      type: "missed_call",
      title: "Missed VANTA Call",
      body: callerName ? `${callerName} tried to call you` : "You missed a VANTA call",
      priority: "normal",
      ttlSeconds: 3600,
      tag: `vanta-call-${callId}`,
      data: { type: "missed_call", callId },
    }, { onlyIfOffline: false });
  }
// --------------------------------------------------------------------------
  // Internals
  // --------------------------------------------------------------------------

  private async deliver(device: PushDeviceRecord, payload: PushNotificationPayload, scheduleRetry = true): Promise<PushSendResult> {
    try {
      // Gate every delivery, including queued retries and manually targeted pushes.
      const owner = await prisma.user.findUnique({ where: { id: device.userId }, select: { dateOfBirth: true, status: true } });
      if (!owner || owner.status !== 'ACTIVE' || ageEligibility(owner.dateOfBirth) !== 'adult') {
        return { deviceId: device.id, platform: device.platform, provider: device.provider, status: "SKIPPED" };
      }
      // Idempotency: if this event already reached this device with a terminal
      // outcome, do not push again (retries, multiple workers, FCM redelivery).
      const prior = await prisma.pushDelivery.findUnique({
        where: { eventId_deviceId: { eventId: payload.eventId, deviceId: device.id } },
      });
      if (prior && (prior.userId !== device.userId || TERMINAL_STATUSES.has(prior.status))) {
        return { deviceId: device.id, platform: device.platform, provider: device.provider, status: "SKIPPED" };
      }

      // A retry must not resurrect an answered, cancelled, or expired call.
      // Use the persisted ring deadline, not a fresh transport TTL on each attempt.
      if (payload.type === "incoming_call") {
        const callId = payload.data?.callId;
        if (typeof callId !== "string" || !(await this.pushEnabledForUser(device.userId, true))) {
          return { deviceId: device.id, platform: device.platform, provider: device.provider, status: "SKIPPED" };
        }
        const session = await prisma.callSession.findUnique({
          where: { callId },
          select: { calleeId: true, callerId: true, conversationId: true, status: true, expiresAt: true },
        });
        const remaining = session ? session.expiresAt.getTime() - Date.now() : 0;
        if (!session || session.calleeId !== device.userId || session.callerId !== payload.data?.callerId ||
            session.conversationId !== payload.data?.conversationId || session.status !== "RINGING" || remaining <= 0) {
          return { deviceId: device.id, platform: device.platform, provider: device.provider, status: "SKIPPED" };
        }
        payload = { ...payload, ttlSeconds: Math.min(payload.ttlSeconds ?? 90, Math.ceil(remaining / 1000)),
          data: { ...payload.data, expiresAt: session.expiresAt.getTime() } };
      }

      const provider = PROVIDERS[device.provider] || webPushProvider;
      if (!provider.isConfigured()) {
        await this.recordDelivery(device, payload, "SKIPPED", `${provider.name} not configured`);
        return { deviceId: device.id, platform: device.platform, provider: device.provider, status: "SKIPPED" };
      }

      metricsCollector.increment("push.attempts", 1, { type: payload.type, platform: device.platform, provider: provider.name });
      console.log(JSON.stringify({
        event: "push_send_started",
        userId: device.userId,
        deviceId: device.id,
        type: payload.type,
        platform: device.platform,
        provider: provider.name,
        eventId: payload.eventId,
      }));

      // Re-check the exact owner and token immediately before dispatch. A
      // queued snapshot must not send to a deactivated or re-bound device.
      const current = await prisma.pushDevice.findFirst({
        where: { id: device.id, userId: device.userId, token: device.token, isActive: true },
      });
      if (!current || !current.isActive || current.id !== device.id || current.userId !== device.userId || current.token !== device.token) {
        return { deviceId: device.id, platform: device.platform, provider: device.provider, status: "SKIPPED" };
      }
      const result = await provider.send(device, payload);

      if (result.ok) {
        await this.recordDelivery(device, payload, "SENT");
        metricsCollector.increment("push.success", 1, { type: payload.type, platform: device.platform, provider: provider.name });
        console.log(JSON.stringify({ event: "push_send_success", userId: device.userId, deviceId: device.id, type: payload.type, provider: provider.name }));
        return { deviceId: device.id, platform: device.platform, provider: device.provider, status: "SENT" };
      }

      if (result.invalid) {
        // Dead token — never try again. Deactivate the device row.
        await prisma.pushDevice.updateMany({ where: { id: device.id, userId: device.userId, token: device.token }, data: { isActive: false } });
        await this.recordDelivery(device, payload, "INVALID_TOKEN", result.error);
        metricsCollector.increment("push.invalid_tokens", 1, { type: payload.type, platform: device.platform, provider: provider.name });
        console.log(JSON.stringify({ event: "push_token_invalidated", userId: device.userId, deviceId: device.id, reason: result.error, provider: provider.name }));
        return { deviceId: device.id, platform: device.platform, provider: device.provider, status: "INVALID_TOKEN", error: result.error };
      }
// Transient failure — record and schedule ONE bounded retry via the
      // existing JobQueue (groupId de-dupes the retry job itself).
      await this.recordDelivery(device, payload, "FAILED", result.error);
      metricsCollector.increment("push.failed", 1, { type: payload.type, platform: device.platform, provider: provider.name });
      console.log(JSON.stringify({ event: "push_send_failure", userId: device.userId, deviceId: device.id, type: payload.type, provider: provider.name, error: result.error }));
      if (scheduleRetry) await this.enqueuePushRetry(device.id, device.userId, payload);
      return { deviceId: device.id, platform: device.platform, provider: device.provider, status: "FAILED", error: result.error };
    } catch (error: any) {
      await this.recordDelivery(device, payload, "FAILED", String(error?.message || error).slice(0, 300));
      console.error(`[push] deliver failed for device ${device.id}:`, error?.message || error);
      return { deviceId: device.id, platform: device.platform, provider: device.provider, status: "FAILED", error: error?.message };
    }
  }

  /** Re-fetch a device and deliver (used by both legacy and durable retry handlers). */
  async deliverByDeviceId(
    deviceId: string,
    payload: PushNotificationPayload,
    options: { scheduleRetry?: boolean; recipientUserId?: string } = {},
  ): Promise<PushSendResult | null> {
    const device = await prisma.pushDevice.findUnique({ where: { id: deviceId } });
    if (!device || !device.isActive || (options.recipientUserId && options.recipientUserId !== device.userId)) return null;
    // Dismissal events are allowed to clear stale ringing notifications even
    // if the user has disabled pushes. Other queued alerts respect the pause.
    if (!["call_cancelled", "call_answered", "call_declined", "call_ended"].includes(payload.type)
        && !(await this.pushEnabledForUser(device.userId, true))) return null;
    const prior = await prisma.pushDelivery.findUnique({
      where: { eventId_deviceId: { eventId: payload.eventId, deviceId } },
    });
    if (prior && (prior.userId !== device.userId || TERMINAL_STATUSES.has(prior.status))) return null;
    return this.deliver(device, payload, options.scheduleRetry !== false);
  }

  private async enqueuePushRetry(deviceId: string, recipientUserId: string, payload: PushNotificationPayload): Promise<void> {
    if (process.env.VANTA_DURABLE_QUEUE_PUSH_RETRIES === "true") {
      const idempotencyKey = createHash("sha256")
        .update(`${payload.eventId}:${deviceId}`)
        .digest("hex");
      const repository = new DurableQueueRepository(prisma as unknown as DurableQueueClient);
      await repository.enqueue(PUSH_DELIVER_JOB, { deviceId, recipientUserId, payload }, {
        id: `push-retry-${idempotencyKey}`,
        priority: JOB_PRIORITY.HIGH,
        maxAttempts: 3,
        runAt: new Date(Date.now() + 2_000),
      });
      return;
    }

    await jobQueue.add(PUSH_DELIVER_JOB, { deviceId, recipientUserId, payload }, JOB_PRIORITY.HIGH, {
      groupId: `push:${payload.eventId}:${deviceId}`,
      delay: 2_000,
      timeout: 15_000,
    });
  }

  private async recordDelivery(
    device: PushDeviceRecord,
    payload: PushNotificationPayload,
    status: string,
    error?: string
  ): Promise<void> {
    const data = {
      userId: device.userId,
      eventId: payload.eventId,
      type: payload.type,
      deviceId: device.id,
      platform: device.platform,
      provider: device.provider,
      status,
      error: error ? String(error).slice(0, 500) : null,
    };
    try {
      await prisma.pushDelivery.upsert({
        where: { eventId_deviceId: { eventId: payload.eventId, deviceId: device.id } },
        update: { status, error: data.error, userId: device.userId, type: payload.type },
        create: data,
      });
    } catch (dup) {
      // Unique(eventId, deviceId) violated by a concurrent worker — the other
      // worker already recorded this delivery. Consider the job handled.
    }
  }

  private async pushEnabledForUser(userId: string, failClosed = false): Promise<boolean> {
    try {
      const prefs = await prisma.notificationPreferences.findUnique({ where: { userId }, select: { pushAlerts: true } });
      return prefs ? prefs.pushAlerts !== false : true;
    } catch {
      return !failClosed;
    }
  }

  /** Lightweight sliding-window throttle per user (anti-abuse; complements the app's API limits). */
  private throttleAllowed(userId: string): boolean {
    const now = Date.now();
    const window = now - 60_000;
    const stamps = (this.sendTimestamps.get(userId) || []).filter((t) => t > window);
    if (stamps.length >= MAX_PUSHES_PER_USER_PER_MINUTE) {
      this.sendTimestamps.set(userId, stamps);
      return false;
    }
    stamps.push(now);
    this.sendTimestamps.set(userId, stamps);
    return true;
  }

  private registerQueueHandlers(): void {
    jobQueue.registerHandler(PUSH_DELIVER_JOB, async (job: any) => {
      const { deviceId, recipientUserId, payload } = job.data || {};
      if (!deviceId || !payload?.eventId) return;
      await this.deliverByDeviceId(deviceId, payload, { recipientUserId });
    });
    jobQueue.registerHandler(CALL_EXPIRE_JOB, async () => {
      await this.expireStaleCalls();
    });
  }

  /** Mark RINGING call sessions past their timeout as EXPIRED and push a missed-call notice. */
  async expireStaleCalls(): Promise<number> {
    const now = new Date();
    const stale = await prisma.callSession.findMany({
      where: { status: "RINGING", expiresAt: { lt: now } },
      select: { callId: true, calleeId: true, callerId: true },
      take: 200,
    });
    if (!stale.length) return 0;
    await prisma.callSession.updateMany({
      where: { callId: { in: stale.map((s) => s.callId) } },
      data: { status: "EXPIRED" },
    });
    for (const session of stale) {
      try {
        await this.notifyMissedCall(session.calleeId, session.callId);
      } catch (error) {
        console.error("[push:call] missed-call push failed:", (error as Error)?.message);
      }
    }
    return stale.length;
  }
}

export const pushNotificationService = new PushNotificationService();

// Every 5 minutes, expire stale call sessions and prune long-inactive devices.
const maintenanceTimer = setInterval(() => {
  void pushNotificationService.expireStaleCalls().catch(() => undefined);
  void pushNotificationService.pruneInactiveDevices(120).catch(() => undefined);
}, 300_000);
maintenanceTimer.unref?.();

function normalizeEnum(value: unknown, allowed: string[], fallback: string): string {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  return allowed.includes(v) ? v : fallback;
}

function normalizeType(type: string): string {
  return String(type || "").trim().toLowerCase();
}

function parseMetadata(data: string | null): Record<string, unknown> {
  if (!data) return {};
  try {
    const parsed = JSON.parse(data);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}