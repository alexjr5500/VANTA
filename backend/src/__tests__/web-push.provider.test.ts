import { createECDH, randomBytes } from "node:crypto";
import type { PushDeviceRecord, PushNotificationPayload } from "../services/push/push-types";

describe("webPushProvider SDK options", () => {
  test.each([
    { ttlSeconds: 45, expected: 45 },
    { ttlSeconds: 0, expected: 0 },
    { ttlSeconds: undefined, expected: 86_400 },
  ])("uses TTL $expected seconds in the generated request", async ({ ttlSeconds, expected }) => {
    const client = createECDH("prime256v1");
    client.generateKeys();
    const device: PushDeviceRecord = {
      id: "device-test",
      userId: "user-test",
      token: JSON.stringify({
        endpoint: "https://example.invalid/web-push",
        keys: {
          p256dh: client.getPublicKey().toString("base64url"),
          auth: randomBytes(16).toString("base64url"),
        },
      }),
      platform: "web",
      provider: "webpush",
      isActive: true,
      lastSeenAt: new Date(0),
    };
    const payload: PushNotificationPayload = {
      eventId: "test:notification",
      type: "follow",
      title: "Test notification",
      body: "Synthetic payload",
      ttlSeconds,
      data: { vantaRecipient: 'not-the-device-owner' },
    };

    await jest.isolateModulesAsync(async () => {
      const sdk: typeof import("web-push") = jest.requireActual("web-push");
      const vapid = sdk.generateVAPIDKeys();
      const env = jest.replaceProperty(process, "env", {
        ...process.env,
        VAPID_SUBJECT: "mailto:test@example.invalid",
        VAPID_PUBLIC_KEY: vapid.publicKey,
        VAPID_PRIVATE_KEY: vapid.privateKey,
      });
      let actualTtl: number | undefined;
      // Exercise the SDK's real validation, signing and request generation,
      // while substituting only the outbound send to prevent network traffic.
      const send = jest.spyOn(sdk, "sendNotification").mockImplementation(
        async (subscription, body, options) => {
          expect(JSON.parse(String(body)).data.vantaRecipient).toBe(device.userId);
          actualTtl = Number(sdk.generateRequestDetails(subscription, body, options).headers.TTL);
          return { statusCode: 201, headers: {}, body: "" };
        },
      );
      try {
        const { webPushProvider } = await import("../services/push/web-push.provider");
        await expect(webPushProvider.send(device, payload)).resolves.toEqual({ ok: true });
        expect(send).toHaveBeenCalledTimes(1);
        expect(actualTtl).toBe(expected);
      } finally {
        send.mockRestore();
        env.restore();
      }
    });
  });
});
