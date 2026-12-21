// ============================================================================
// PushNotificationService unit tests.
//
// The prisma client and the web-push provider are mocked so no network or
// database calls ever happen. Covers token registration security, device
// management, offline suppression, idempotency, dead-token cleanup, and the
// notification-type gate.
// ============================================================================

import { PushNotificationService } from "../services/push/push-notification.service";
import { presenceRegistry } from "../services/push/presence-registry";
import { webPushProvider } from "../services/push/web-push.provider";
import { fcmProvider } from "../services/push/fcm.provider";
import { prisma } from "../prisma";
import { jobQueue } from "../services/queue.service";

jest.mock("../prisma", () => ({
  prisma: {
    $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    user: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', dateOfBirth: new Date('1990-01-01T00:00:00Z') }) },
    pushDevice: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
    },
    pushDelivery: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    notificationPreferences: {
      findUnique: jest.fn(),
    },
    callSession: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}));

jest.mock("../services/push/web-push.provider", () => ({
  webPushProvider: {
    name: "webpush",
    isConfigured: jest.fn().mockReturnValue(false),
    send: jest.fn().mockResolvedValue({ ok: true }),
  },
}));

jest.mock("../services/push/fcm.provider", () => ({
  fcmProvider: {
    name: "fcm",
    isConfigured: jest.fn().mockReturnValue(true),
    send: jest.fn().mockResolvedValue({ ok: true }),
  },
}));

const pushService = new PushNotificationService();

const validSubscription = JSON.stringify({
  endpoint: "https://push.example.com/send/abc123",
  expirationTime: null,
  keys: { p256dh: "p256dhValueForTests".repeat(3), auth: "authValueForTests".repeat(2) },
});

const deviceRow = (overrides: Record<string, unknown> = {}) => ({
  id: "device1",
  userId: "user1",
  token: validSubscription,
  platform: "web",
  provider: "webpush",
  deviceModel: null,
  appVersion: null,
  isActive: true,
  lastSeenAt: new Date(),
  ...overrides,
});

const payload = {
  eventId: "notification:n1",
  type: "message",
  title: "New Message",
  body: "Hello",
};

describe("PushNotificationService — device registration", () => {
  beforeEach(() => jest.clearAllMocks());

  test("registers an active device for an authenticated user", async () => {
    (prisma.pushDevice.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.pushDevice.count as jest.Mock).mockResolvedValue(0);
    (prisma.pushDevice.create as jest.Mock).mockResolvedValue(deviceRow());

    const device = await pushService.registerDevice("user1", {
      token: validSubscription,
      platform: "web",
      provider: "webpush",
      deviceModel: "Pixel 9",
      appVersion: "1.0.0",
    });

    expect(device).toBeTruthy();
    expect(prisma.pushDevice.create).toHaveBeenCalled();
  });

  test("rejects a malformed web push token", async () => {
    // Valid length + valid JSON, but missing the subscription keys → rejected.
    const malformed = JSON.stringify({ endpoint: "https://push.example.com/send/xxxxxx".repeat(2) });
    await expect(
      pushService.registerDevice("user1", { token: malformed, provider: "webpush" })
    ).rejects.toThrow(/not a valid web push subscription/);
    expect(prisma.pushDevice.create).not.toHaveBeenCalled();
    expect(prisma.pushDevice.updateMany).not.toHaveBeenCalled();
  });

  test("refuses to let one user take over another user's device token", async () => {
    (prisma.pushDevice.findUnique as jest.Mock).mockResolvedValue(deviceRow({ userId: "user2" }));
    await expect(
      pushService.registerDevice("user1", { token: validSubscription })
    ).rejects.toThrow(/already registered to another account/);
    expect(prisma.pushDevice.create).not.toHaveBeenCalled();
    expect(prisma.pushDevice.updateMany).not.toHaveBeenCalled();
  });

  test("caps the number of active devices per user", async () => {
    (prisma.pushDevice.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.pushDevice.count as jest.Mock).mockResolvedValue(20);
    await expect(
      pushService.registerDevice("user1", { token: validSubscription })
    ).rejects.toThrow(/Too many active devices/);
  });

  test("re-registering the same token only updates owned metadata", async () => {
    (prisma.pushDevice.findUnique as jest.Mock).mockResolvedValue(deviceRow());
    (prisma.pushDevice.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    await pushService.registerDevice("user1", { token: validSubscription, appVersion: "1.1.0" });
    expect(prisma.pushDevice.updateMany).toHaveBeenCalledWith({
      where: { id: "device1", token: validSubscription, userId: "user1" },
      data: expect.objectContaining({ isActive: true, appVersion: "1.1.0" }),
    });
    expect((prisma.pushDevice.updateMany as jest.Mock).mock.calls[0][0].data).not.toHaveProperty("userId");
  });

  test("fails closed when another account wins a concurrent unique token insert", async () => {
    (prisma.pushDevice.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.pushDevice.count as jest.Mock).mockResolvedValue(0);
    (prisma.pushDevice.create as jest.Mock).mockRejectedValueOnce(Object.assign(new Error("Unique token"), { code: "P2002" }));
    await expect(pushService.registerDevice("user1", { token: validSubscription })).rejects.toThrow("Unique token");
    expect(prisma.pushDevice.updateMany).not.toHaveBeenCalled();
    expect(prisma.pushDevice.upsert).not.toHaveBeenCalled();
  });
});
describe("PushNotificationService — device management", () => {
  beforeEach(() => jest.clearAllMocks());

  test("unregister only deactivates the caller's own device", async () => {
    (prisma.pushDevice.findFirst as jest.Mock).mockResolvedValue(deviceRow());
    const ok = await pushService.unregisterDevice("user1", "device1");
    expect(ok).toBe(true);
    expect(prisma.pushDevice.update).toHaveBeenCalled();
  });

  test("unregister is a no-op for another user's device", async () => {
    (prisma.pushDevice.findFirst as jest.Mock).mockResolvedValue(null);
    const ok = await pushService.unregisterDevice("user1", "device1");
    expect(ok).toBe(false);
  });
});

describe("PushNotificationService — delivery", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.pushDevice.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
      deviceRow({ id: where.id, userId: where.userId, token: where.token ?? validSubscription,
        ...(where.platform === 'android' ? { platform: 'android', provider: 'fcm' } : {}) }));
  });
  test("skips a stale device snapshot that is no longer active or owned", async () => {
    (webPushProvider.isConfigured as jest.Mock).mockReturnValue(true);
    (prisma.pushDevice.findMany as jest.Mock).mockResolvedValue([deviceRow()]);
    (prisma.pushDelivery.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.pushDevice.findFirst as jest.Mock).mockResolvedValueOnce(null);
    const results = await pushService.sendToUser("user1", payload);
    expect(results[0]?.status).toBe("SKIPPED");
    expect(webPushProvider.send).not.toHaveBeenCalled();
  });
  test("rejects retry when recipient differs from current device owner", async () => {
    (prisma.pushDevice.findUnique as jest.Mock).mockResolvedValue(deviceRow({ userId: "other" }));
    expect(await pushService.deliverByDeviceId("device1", payload, { recipientUserId: "user1" })).toBeNull();
    expect(webPushProvider.send).not.toHaveBeenCalled();
  });

  test("skips web push while the user holds a live socket connection (foreground dedup)", async () => {
    (webPushProvider.isConfigured as jest.Mock).mockReturnValue(true);
    (prisma.pushDevice.findMany as jest.Mock).mockResolvedValue([deviceRow()]);
    presenceRegistry.addConnection("user1", "socket-a");
    try {
      const results = await pushService.sendToUser("user1", payload);
      expect(results).toEqual([]);
      expect(webPushProvider.send).not.toHaveBeenCalled();
    } finally {
      presenceRegistry.removeConnection("user1", "socket-a");
    }
  });

  test("delivers Android push despite a live socket on the account", async () => {
    const android = deviceRow({ id: "android-device", platform: "android", provider: "fcm" });
    (prisma.pushDevice.findMany as jest.Mock).mockResolvedValue([deviceRow(), android]);
    (prisma.pushDelivery.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.pushDelivery.upsert as jest.Mock).mockResolvedValue({});
    presenceRegistry.addConnection("user1", "socket-a");
    try {
      const results = await pushService.sendToUser("user1", payload);
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ deviceId: "android-device", status: "SENT" });
      expect(fcmProvider.send).toHaveBeenCalledWith(android, payload);
      expect(webPushProvider.send).not.toHaveBeenCalled();
    } finally {
      presenceRegistry.removeConnection("user1", "socket-a");
    }
  });

  test("does not send push notifications to a recorded underage account", async () => {
    (prisma.user.findUnique as jest.Mock).mockResolvedValueOnce({ status: "ACTIVE", dateOfBirth: new Date("2020-01-01T00:00:00Z") });
    (prisma.pushDevice.findMany as jest.Mock).mockResolvedValue([deviceRow({ platform: "android", provider: "fcm" })]);
    const results = await pushService.sendToUser("user1", payload);
    expect(results[0].status).toBe("SKIPPED");
    expect(fcmProvider.send).not.toHaveBeenCalled();
  });

  test("sends a fixed-content test to an owned active Android device only", async () => {
    const android = deviceRow({ id: "android-device", platform: "android", provider: "fcm" });
    (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValue({ pushAlerts: true });
    (prisma.pushDevice.findFirst as jest.Mock).mockResolvedValue(android);
    (prisma.pushDelivery.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.pushDelivery.upsert as jest.Mock).mockResolvedValue({});
    expect(await pushService.sendAndroidTest("user1", "android-device")).toBe("sent");
    expect(prisma.pushDevice.findFirst).toHaveBeenCalledWith({
      where: { id: "android-device", userId: "user1", isActive: true, platform: "android", provider: "fcm" },
    });
    expect(fcmProvider.send).toHaveBeenCalledWith(android, expect.objectContaining({
      title: "VANTA notifications", ttlSeconds: 60,
    }));
  });

  test("refuses a test for a device not owned by the authenticated user", async () => {
    (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValue({ pushAlerts: true });
    (prisma.pushDevice.findFirst as jest.Mock).mockResolvedValue(null);
    expect(await pushService.sendAndroidTest("user1", "other-device")).toBe("not-found");
    expect(fcmProvider.send).not.toHaveBeenCalled();
  });

  test("respects the account push pause even for a manual device test", async () => {
    (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValueOnce({ pushAlerts: false });
    expect(await pushService.sendAndroidTest("user1", "android-device")).toBe("paused");
    expect(prisma.pushDevice.findFirst).not.toHaveBeenCalled();
    expect(fcmProvider.send).not.toHaveBeenCalled();
  });

  test("returns SKIPPED when no provider is configured (no crash, no retry loop)", async () => {
    (webPushProvider.isConfigured as jest.Mock).mockReturnValue(false);
    (prisma.pushDevice.findMany as jest.Mock).mockResolvedValue([deviceRow()]);
    (prisma.pushDelivery.findUnique as jest.Mock).mockResolvedValue(null);

    const results = await pushService.sendToUser("user1", payload);
    expect(results).toHaveLength(1);
    expect(results[0].status).toBe("SKIPPED");
    expect(webPushProvider.send).not.toHaveBeenCalled();
  });

  test("does not resend an event already delivered to a device (idempotency)", async () => {
    (webPushProvider.isConfigured as jest.Mock).mockReturnValue(true);
    (prisma.pushDevice.findMany as jest.Mock).mockResolvedValue([deviceRow()]);
    (prisma.pushDelivery.findUnique as jest.Mock).mockResolvedValue({ id: "pd1", status: "SENT" });

    const results = await pushService.sendToUser("user1", payload);
    expect(results[0].status).toBe("SKIPPED");
    expect(webPushProvider.send).not.toHaveBeenCalled();
  });

  test("sends successfully and records the delivery", async () => {
    (webPushProvider.isConfigured as jest.Mock).mockReturnValue(true);
    (webPushProvider.send as jest.Mock).mockResolvedValue({ ok: true });
    (prisma.pushDevice.findMany as jest.Mock).mockResolvedValue([deviceRow()]);
    (prisma.pushDelivery.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.pushDelivery.upsert as jest.Mock).mockResolvedValue({});

    const results = await pushService.sendToUser("user1", payload);
    expect(results[0].status).toBe("SENT");
    expect(webPushProvider.send).toHaveBeenCalledTimes(1);
    expect(prisma.pushDelivery.upsert).toHaveBeenCalled();
  });

  test("stores push retries in PostgreSQL when the durable retry flag is enabled", async () => {
    const previousFlag = process.env.VANTA_DURABLE_QUEUE_PUSH_RETRIES;
    process.env.VANTA_DURABLE_QUEUE_PUSH_RETRIES = "true";
    const legacyAdd = jest.spyOn(jobQueue, "add").mockResolvedValue("legacy-job");
    try {
      (webPushProvider.isConfigured as jest.Mock).mockReturnValue(true);
      (webPushProvider.send as jest.Mock).mockResolvedValue({ ok: false, error: "temporary provider error" });
      (prisma.pushDevice.findMany as jest.Mock).mockResolvedValue([deviceRow()]);
      (prisma.pushDelivery.findUnique as jest.Mock).mockResolvedValue(null);
      (prisma.pushDelivery.upsert as jest.Mock).mockResolvedValue({});

      const results = await pushService.sendToUser("user1", payload);

      expect(results[0].status).toBe("FAILED");
      expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO "QueueJob"'),
        expect.stringMatching(/^push-retry-[a-f0-9]{64}$/),
        "push:deliver",
        expect.stringContaining('"deviceId":"device1"'),
        50,
        3,
        expect.any(Date),
      );
      expect(legacyAdd).not.toHaveBeenCalled();
    } finally {
      if (previousFlag === undefined) delete process.env.VANTA_DURABLE_QUEUE_PUSH_RETRIES;
      else process.env.VANTA_DURABLE_QUEUE_PUSH_RETRIES = previousFlag;
      legacyAdd.mockRestore();
    }
  });

  test("marks the device inactive when the provider says the token is dead", async () => {
    (webPushProvider.isConfigured as jest.Mock).mockReturnValue(true);
    (webPushProvider.send as jest.Mock).mockResolvedValue({ ok: false, invalid: true, error: "410 Gone" });
    (prisma.pushDevice.findMany as jest.Mock).mockResolvedValue([deviceRow()]);
    (prisma.pushDelivery.findUnique as jest.Mock).mockResolvedValue(null);

    const results = await pushService.sendToUser("user1", payload);
    expect(results[0].status).toBe("INVALID_TOKEN");
    // Dead token → deactivated so we never try again.
    expect(prisma.pushDevice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { isActive: false } })
    );
  });

  test("requires an eventId (idempotency contract)", async () => {
    await expect(
      pushService.sendToUser("user1", { ...payload, eventId: "" })
    ).rejects.toThrow(/eventId/);
  });
});

describe("PushNotificationService — notification dispatch gate", () => {
  beforeEach(() => jest.clearAllMocks());

  test("pushes only supported (non-noise) notification types", async () => {
    (prisma.pushDevice.findMany as jest.Mock).mockResolvedValue([]);
    const noisy = await pushService.dispatchForCreatedNotification({
      id: "n1", userId: "user1", type: "LIVE_INTERACTION", title: "t", message: "m",
    });
    expect(noisy).toEqual([]);
    expect(prisma.pushDevice.findMany).not.toHaveBeenCalled();

    const supported = await pushService.dispatchForCreatedNotification({
      id: "n2", userId: "user1", type: "follow", title: "New Follower", message: "x followed you", data: "{}",
    });
    expect(supported).toEqual([]); // no devices — still a clean no-op
  });
});

describe("PushNotificationService — conversation notification identity", () => {
  test("coalesces display by conversation without collapsing delivery IDs or exposing content", async () => {
    const service = new PushNotificationService();
    const send = jest.spyOn(service, "sendToUser").mockResolvedValue([]);
    (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValue({ pushAlerts: true });
    const notify = (id: string, conversationId: string) => service.dispatchForCreatedNotification({
      id, userId: "user1", type: "message", title: "Sender", message: "New message",
      data: JSON.stringify({ conversationId, messageId: id }),
    });
    await notify("a", "chat-a");
    await notify("b", "chat-a");
    await notify("c", "chat-b");
    const [a, b, c] = send.mock.calls.map(call => call[1]);
    expect(a.tag).toMatch(/^vanta-chat-[a-f0-9]{64}$/);
    expect(a.tag).toBe(b.tag);
    expect(a.tag).not.toBe(c.tag);
    expect(a.eventId).not.toBe(b.eventId);
    expect(a.body).toBe("New message");
    (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValue({ pushAlerts: false });
    await notify("d", "chat-a");
    expect(send).toHaveBeenCalledTimes(3);
    send.mockRestore();
    (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValue(undefined);
  });
});


describe("Incoming call push lifetime", () => {
  const incoming = { eventId: "call:call-a", type: "incoming_call", title: "Incoming call", body: "Caller", data: {
    callId: "call-a", callerId: "caller", conversationId: "chat-a",
  }, ttlSeconds: 90 };
  const android = deviceRow({ id: "android-device", platform: "android", provider: "fcm" });
  const session = { calleeId: "user1", callerId: "caller", conversationId: "chat-a", status: "RINGING", expiresAt: new Date(Date.now() + 20_000) };
  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.pushDevice.findUnique as jest.Mock).mockResolvedValue(android);
    (prisma.pushDelivery.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValue({ pushAlerts: true });
    (prisma.callSession.findUnique as jest.Mock).mockResolvedValue({ ...session, expiresAt: new Date(Date.now() + 20_000) });
  });
  afterEach(() => {
    (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValue(undefined);
  });
  test("uses the persisted call deadline for an Android retry", async () => {
    const result = await new PushNotificationService().deliverByDeviceId(android.id, incoming);
    expect(result?.status).toBe("SENT");
    const sent = (fcmProvider.send as jest.Mock).mock.calls[0][1];
    expect(sent.ttlSeconds).toBeGreaterThan(0);
    expect(sent.ttlSeconds).toBeLessThanOrEqual(20);
    expect(sent.data.expiresAt).toBeGreaterThan(Date.now());
  });
  test.each(["ANSWERED", "CANCELLED", "DECLINED", "EXPIRED"])("does not ring a %s call again", async status => {
    (prisma.callSession.findUnique as jest.Mock).mockResolvedValue({ ...session, status });
    const result = await new PushNotificationService().deliverByDeviceId(android.id, incoming);
    expect(result?.status).toBe("SKIPPED");
    expect(fcmProvider.send).not.toHaveBeenCalled();
  });
  test("does not send an expired ringing call", async () => {
    (prisma.callSession.findUnique as jest.Mock).mockResolvedValue({ ...session, expiresAt: new Date(Date.now() - 1) });
    expect((await new PushNotificationService().deliverByDeviceId(android.id, incoming))?.status).toBe("SKIPPED");
    expect(fcmProvider.send).not.toHaveBeenCalled();
  });
  test("does not deliver to the wrong callee", async () => {
    (prisma.callSession.findUnique as jest.Mock).mockResolvedValue({ ...session, calleeId: "other-user" });
    expect((await new PushNotificationService().deliverByDeviceId(android.id, incoming))?.status).toBe("SKIPPED");
    expect(fcmProvider.send).not.toHaveBeenCalled();
  });
  test("respects disabled pushes during a queued retry", async () => {
    (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValue({ pushAlerts: false });
    expect(await new PushNotificationService().deliverByDeviceId(android.id, incoming)).toBeNull();
    expect(fcmProvider.send).not.toHaveBeenCalled();
  });
});
