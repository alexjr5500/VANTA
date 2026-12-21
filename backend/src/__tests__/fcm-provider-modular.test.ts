import type { PushDeviceRecord, PushNotificationPayload } from "../services/push/push-types";

describe("FCM modular SDK integration", () => {
  const keys = ["FIREBASE_PROJECT_ID", "FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY", "FIREBASE_CREDENTIALS_JSON", "GOOGLE_APPLICATION_CREDENTIALS"] as const;
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const device: PushDeviceRecord = { id: "test-device", userId: "test-user", token: "synthetic-token-not-for-delivery", platform: "web", provider: "fcm", isActive: true, lastSeenAt: new Date() };
  const payload: PushNotificationPayload = { eventId: "test-event", type: "system", title: "Test", body: "Synthetic message" };
  const app = { name: "[DEFAULT]", options: { projectId: "synthetic-project" } };
  const cert = jest.fn();
  const applicationDefault = jest.fn();
  const initializeApp = jest.fn();
  const getApps = jest.fn();
  const getApp = jest.fn();
  const sendEachForMulticast = jest.fn();
  const getMessaging = jest.fn();

  function load() {
    jest.doMock("firebase-admin/app", () => ({ cert, applicationDefault, initializeApp, getApps, getApp }));
    jest.doMock("firebase-admin/messaging", () => ({ getMessaging }));
    return require("../services/push/fcm.provider").fcmProvider as typeof import("../services/push/fcm.provider").fcmProvider;
  }

  beforeEach(() => {
    jest.resetModules();
    jest.resetAllMocks();
    for (const key of keys) delete process.env[key];
    cert.mockReturnValue({ synthetic: true });
    initializeApp.mockReturnValue(app);
    getApps.mockReturnValue([]);
    getApp.mockReturnValue(app);
    getMessaging.mockReturnValue({ sendEachForMulticast });
    sendEachForMulticast.mockResolvedValue({ responses: [{ success: true }] });
  });

  afterEach(() => {
    for (const key of keys) {
      const value = saved[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    jest.dontMock("firebase-admin/app");
    jest.dontMock("firebase-admin/messaging");
    jest.resetModules();
  });

  it("remains disabled when credentials are absent", async () => {
    const provider = load();
    expect(provider.isConfigured()).toBe(false);
    expect((await provider.send(device, payload)).ok).toBe(false);
    expect(initializeApp).not.toHaveBeenCalled();
    expect(getMessaging).not.toHaveBeenCalled();
  });

  it("initializes the modular app and sends through its messaging instance", async () => {
    process.env.FIREBASE_PROJECT_ID = "synthetic-project";
    process.env.FIREBASE_CREDENTIALS_JSON = JSON.stringify({ project_id: "synthetic-project", client_email: "synthetic@example.invalid", private_key: "test-only" });
    const provider = load();
    expect(provider.isConfigured()).toBe(true);
    expect(cert).toHaveBeenCalledWith(expect.objectContaining({ projectId: "synthetic-project" }));
    expect(initializeApp).toHaveBeenCalledWith({ credential: { synthetic: true }, projectId: "synthetic-project" });
    expect(getMessaging).toHaveBeenCalledWith(app);
    expect(await provider.send(device, payload)).toEqual({ ok: true });
    expect(sendEachForMulticast).toHaveBeenCalledWith(expect.objectContaining({ tokens: [device.token], notification: { title: payload.title, body: payload.body } }));
    expect(initializeApp).toHaveBeenCalledTimes(1);
  });

  it("fills a missing project_id from the explicit Firebase project configuration", () => {
    process.env.FIREBASE_PROJECT_ID = "synthetic-project";
    process.env.FIREBASE_CREDENTIALS_JSON = JSON.stringify({ client_email: "synthetic@example.invalid", private_key: "test-only" });
    expect(load().isConfigured()).toBe(true);
    expect(cert).toHaveBeenCalledWith({ projectId: "synthetic-project", clientEmail: "synthetic@example.invalid", privateKey: "test-only" });
  });

  it("rejects mismatched Firebase projects and incomplete credentials", () => {
    process.env.FIREBASE_PROJECT_ID = "synthetic-project";
    process.env.FIREBASE_CREDENTIALS_JSON = JSON.stringify({ project_id: "other-project", client_email: "synthetic@example.invalid", private_key: "test-only" });
    expect(load().isConfigured()).toBe(false);
    expect(cert).not.toHaveBeenCalled();
  });

  it("rejects a credential blob without a service account email or key", () => {
    process.env.FIREBASE_PROJECT_ID = "synthetic-project";
    process.env.FIREBASE_CREDENTIALS_JSON = "{}";
    expect(load().isConfigured()).toBe(false);
    expect(cert).not.toHaveBeenCalled();
  });

  it("supplies the configured project ID when using split credentials", () => {
    process.env.FIREBASE_PROJECT_ID = "synthetic-project";
    process.env.FIREBASE_CLIENT_EMAIL = "synthetic@example.invalid";
    process.env.FIREBASE_PRIVATE_KEY = "test-only";
    expect(load().isConfigured()).toBe(true);
    expect(cert).toHaveBeenCalledWith({ projectId: "synthetic-project", clientEmail: "synthetic@example.invalid", privateKey: "test-only" });
  });

  it("uses application-default credentials and reuses only the default app for the configured project", () => {
    process.env.FIREBASE_PROJECT_ID = "synthetic-project";
    process.env.GOOGLE_APPLICATION_CREDENTIALS = "/synthetic/test-only.json";
    getApps.mockReturnValue([app]);
    const provider = load();
    expect(provider.isConfigured()).toBe(true);
    expect(applicationDefault).toHaveBeenCalledTimes(1);
    expect(getApp).toHaveBeenCalledTimes(1);
    expect(initializeApp).not.toHaveBeenCalled();
    expect(getMessaging).toHaveBeenCalledWith(app);
  });

  it.each([["high", "high"], ["normal", "normal"], ["low", "normal"]] as const)(
    "maps Android %s priority and seconds to Admin SDK values",
    async (priority, expected) => {
      process.env.FIREBASE_PROJECT_ID = "synthetic-project";
      process.env.FIREBASE_CREDENTIALS_JSON = JSON.stringify({ client_email: "synthetic@example.invalid", private_key: "test-only" });
      const provider = load();
      expect(await provider.send({ ...device, platform: "android" }, {
        ...payload, priority, ttlSeconds: 45, icon: "/branding/pwa-192.png",
      })).toEqual({ ok: true });
      expect(sendEachForMulticast).toHaveBeenCalledWith(expect.objectContaining({
        android: expect.objectContaining({
          priority: expected, ttl: 45000,
          notification: { title: payload.title, body: payload.body, channelId: "vanta_notifications" },
        }),
      }));
    }
  );

  it("routes Android chat pushes to the intended conversation without overriding explicit routes", async () => {
    process.env.FIREBASE_PROJECT_ID = "synthetic-project";
    process.env.FIREBASE_CREDENTIALS_JSON = JSON.stringify({ client_email: "synthetic@example.invalid", private_key: "test-only" });
    const provider = load();
    const android = { ...device, platform: "android" };
    await provider.send(android, { ...payload, data: { type: "message", conversationId: "conv-123" } });
    expect(sendEachForMulticast).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { type: "message", conversationId: "conv-123", route: "/chat?conversation=conv-123" },
      android: expect.objectContaining({ data: { type: "message", conversationId: "conv-123", route: "/chat?conversation=conv-123" } }),
    }));
    await provider.send(android, { ...payload, data: { conversationId: "conv-123", route: "/chat/requests" } });
    expect(sendEachForMulticast).toHaveBeenLastCalledWith(expect.objectContaining({ data: { conversationId: "conv-123", route: "/chat/requests" } }));
    await provider.send(android, { ...payload, data: { conversationId: "../invalid" } });
    expect(sendEachForMulticast).toHaveBeenLastCalledWith(expect.objectContaining({ data: { conversationId: "../invalid" } }));
  });

  it.each(["incoming_call", "call_cancelled", "call_answered", "call_declined", "call_ended", "missed_call"])(
    "sends %s as a high-priority data-only push only for upgraded Android devices",
    async (type) => {
      process.env.FIREBASE_PROJECT_ID = "synthetic-project";
      process.env.FIREBASE_CREDENTIALS_JSON = JSON.stringify({ client_email: "synthetic@example.invalid", private_key: "test-only" });
      const provider = load();
      const call = { ...payload, type, ttlSeconds: 90, data: { callId: "call-123", type } };
      await provider.send({ ...device, platform: "android", appVersion: "android-call-v1" }, call);
      const native = sendEachForMulticast.mock.calls.at(-1)?.[0];
      expect(native.notification).toBeUndefined();
      expect(native.android.notification).toBeUndefined();
      expect(native.android).toMatchObject({ priority: "high", ttl: 90000, data: { type, callId: "call-123", title: payload.title, body: payload.body } });
      await provider.send({ ...device, platform: "android", appVersion: "android" }, call);
      const legacy = sendEachForMulticast.mock.calls.at(-1)?.[0];
      expect(legacy.notification).toEqual({ title: payload.title, body: payload.body });
      expect(legacy.android.notification.channelId).toBe("vanta_notifications");
    }
  );

  it.each(["message", "wallet", "incoming_call", "call_cancelled", "missed_call"])(
    "binds owner-aware Android %s to the registered recipient, with no OS auto-display payload",
    async type => {
      process.env.FIREBASE_PROJECT_ID = "synthetic-project";
      process.env.FIREBASE_CREDENTIALS_JSON = JSON.stringify({ client_email: "synthetic@example.invalid", private_key: "test-only" });
      const provider = load();
      const android = { ...device, platform: "android", appVersion: "android-owner-v1", userId: "alice" };
      expect(await provider.send(android, { ...payload, type, data: { vantaRecipient: "bob", callId: "synthetic-call" } })).toEqual({ ok: true });
      const wire = sendEachForMulticast.mock.calls.at(-1)?.[0];
      expect(wire.notification).toBeUndefined();
      expect(wire.android.notification).toBeUndefined();
      expect(wire.tokens).toEqual([android.token]);
      expect(wire.data).toMatchObject({ vantaRecipient: "alice", type });
      expect(wire.android.data).toMatchObject({ vantaRecipient: "alice", type });
    }
  );

  it("does not deactivate a device on ambiguous invalid-argument responses", async () => {
    process.env.FIREBASE_PROJECT_ID = "synthetic-project";
    process.env.FIREBASE_CREDENTIALS_JSON = JSON.stringify({ client_email: "synthetic@example.invalid", private_key: "test-only" });
    const provider = load();
    sendEachForMulticast.mockResolvedValue({ responses: [{ success: false, error: { code: "messaging/invalid-argument" } }] });
    expect(await provider.send(device, payload)).toMatchObject({ ok: false, invalid: false });
    sendEachForMulticast.mockRejectedValue({ code: "messaging/invalid-argument" });
    expect(await provider.send(device, payload)).toMatchObject({ ok: false, invalid: false });
  });

  it("retains invalid-token handling", async () => {
    process.env.FIREBASE_PROJECT_ID = "synthetic-project";
    process.env.FIREBASE_CREDENTIALS_JSON = JSON.stringify({ client_email: "synthetic@example.invalid", private_key: "test-only" });
    sendEachForMulticast.mockResolvedValue({ responses: [{ success: false, error: { code: "messaging/registration-token-not-registered" } }] });
    const provider = load();
    expect(await provider.send(device, payload)).toMatchObject({ ok: false, invalid: true });
  });
});
