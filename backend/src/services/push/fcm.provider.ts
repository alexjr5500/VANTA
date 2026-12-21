import type { Messaging } from "firebase-admin/messaging";
import type { PushDeviceRecord, PushNotificationPayload } from "./push-types";
import type { PushProvider } from "./push-provider.interface";

// ============================================================================
// Firebase Cloud Messaging (FCM) provider — for Android/iOS native tokens and
// FCM-registered web tokens. This is the provider the spec asks for; it is
// inert until Firebase server credentials are configured, and it never exposes
// any credential to clients. The VANTA PWA delivers through the web-push
// (VAPID) provider; native Android/iOS apps register their FCM registration
// token through the same device endpoint with provider="fcm".
//
// Credentials (backend only — NEVER committed):
//   FIREBASE_PROJECT_ID        (already used by VANTA's phone OTP flow)
//   FIREBASE_CLIENT_EMAIL      service account client_email
//   FIREBASE_PRIVATE_KEY       service account private_key (JSON escaped)
//   FIREBASE_PRIVATE_KEY_ID    optional (service account private_key_id)
//   FIREBASE_CLIENT_ID         optional (service account client_id)
//   -- OR --
//   FIREBASE_CREDENTIALS_JSON  full service-account JSON (single line)
//   -- OR --
//   GOOGLE_APPLICATION_CREDENTIALS  path to service-account JSON (firebase-admin default)
// ============================================================================

let configured: boolean | null = null;
let admin: Messaging | null = null;

function loadAdmin(): { admin: Messaging | null } | null {
  if (configured !== null) return configured ? { admin } : null;

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;
  const credsJson = process.env.FIREBASE_CREDENTIALS_JSON;
  const googlePath = process.env.GOOGLE_APPLICATION_CREDENTIALS;

  if (!projectId) {
    configured = false;
    return null;
  }

  try {
    // Import lazily so an FCM-less deployment never pays for firebase-admin
    // at startup and a broken install can never crash the backend.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const firebaseAdmin = require("firebase-admin/app") as typeof import("firebase-admin/app");
    const { getMessaging } = require("firebase-admin/messaging") as typeof import("firebase-admin/messaging");

    let certData: { projectId: string; clientEmail: string; privateKey: string } | undefined;
    if (credsJson) {
      const raw = JSON.parse(credsJson);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid Firebase service account JSON");
      const declaredProject = raw.project_id ?? raw.projectId ?? projectId;
      if (declaredProject !== projectId) throw new Error("Firebase project mismatch");
      const email = raw.client_email ?? raw.clientEmail;
      const key = raw.private_key ?? raw.privateKey;
      if (typeof email !== "string" || !email.trim() || typeof key !== "string" || !key.trim()) {
        throw new Error("Firebase service account fields missing");
      }
      certData = { projectId, clientEmail: email.trim(), privateKey: key.replace(/\\n/g, "\n") };
    } else if (clientEmail && privateKey) {
      certData = { projectId, clientEmail: clientEmail.trim(), privateKey: privateKey.replace(/\\n/g, "\n") };
    } else if (!googlePath) {
      configured = false;
      return null;
    }

    if (certData || googlePath) {
      const credential = certData
        ? firebaseAdmin.cert(certData)
        : firebaseAdmin.applicationDefault();
      const app = firebaseAdmin.getApps().some(app => app.name === "[DEFAULT]")
        ? firebaseAdmin.getApp()
        : firebaseAdmin.initializeApp({ credential, projectId });
      if (app.options.projectId !== projectId) throw new Error("Firebase project mismatch");
      admin = getMessaging(app);
    }
    configured = Boolean(admin);
  } catch (error) {
    // Parsing and SDK errors can include credential content; do not log them verbatim.
    console.error("[push:fcm] Failed to initialize Firebase Admin (FCM disabled). Check service account project, email and private key.");
    admin = null;
    configured = false;
  }
  return configured ? { admin } : null;
}

const stringifyData = (data: Record<string, unknown>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || value === null) continue;
    out[key] = typeof value === "string" ? value : JSON.stringify(value);
  }
  return out;
};
export const fcmProvider: PushProvider = {
  name: "fcm",

  isConfigured(): boolean {
    const loaded = loadAdmin();
    return configured === true && loaded !== null && Boolean(admin);
  },

  async send(device: PushDeviceRecord, payload: PushNotificationPayload) {
    const loaded = loadAdmin();
    if (!loaded) {
      return { ok: false, invalid: false, error: "FCM is not configured (FIREBASE_PROJECT_ID + service account)" };
    }

    const token = device.token;
    if (!token || token.length < 20) {
      return { ok: false, invalid: true, error: "Malformed FCM registration token" };
    }

    const ttl = payload.ttlSeconds ?? 86_400;
    const urgency = payload.priority === "high" ? "HIGH" : payload.priority === "low" ? "LOW" : "NORMAL";

    const message: any = {
      tokens: [token],
      notification: { title: payload.title, body: payload.body },
      data: stringifyData(payload.data || {}),
    };

    if (device.platform === "android") {
      // Both the FCM launcher intent and the foreground service read this route.
      // Keep older APKs compatible and only derive an internal route from a valid ID.
      const androidData = stringifyData(payload.data || {});
      if (!androidData.route && androidData.conversationId && /^[A-Za-z0-9_-]{1,200}$/.test(androidData.conversationId)) {
        androidData.route = `/chat?conversation=${encodeURIComponent(androidData.conversationId)}`;
      }
      // Match the native foreground notification identity to Android's background FCM tag.
      if (payload.tag) androidData.notificationTag = payload.tag;
      const nativeCallEvents = new Set(["incoming_call", "call_cancelled", "call_answered", "call_declined", "call_ended", "missed_call"]);
      // Only APKs that explicitly registered support may receive data-only calls.
      // Legacy clients still depend on Android's automatic notification display.
      if (device.appVersion === "android-owner-v1" || (device.appVersion === "android-call-v1" && nativeCallEvents.has(payload.type))) {
        delete message.notification;
        const data = { ...androidData, type: payload.type, title: payload.title, body: payload.body,
          ...(device.appVersion === "android-owner-v1" ? { vantaRecipient: device.userId } : {}) };
        message.data = data;
        message.android = { priority: "high", ttl: ttl * 1000, data };
      } else {
      message.data = androidData;
      message.android = {
        // Admin SDK accepts only lower-case high/normal and milliseconds.
        priority: payload.priority === "high" ? "high" : "normal",
        ttl: ttl * 1000,
        notification: {
          title: payload.title,
          body: payload.body,
          channelId: "vanta_notifications",
          ...(payload.tag ? { tag: payload.tag } : {}),
          // Android icons are drawable resource names, not web asset URLs.
          ...(payload.icon && /^[a-z][a-z0-9_]*$/.test(payload.icon) ? { icon: payload.icon } : {}),
          // Web sound URLs are not Android raw resource names.
          ...(payload.sound && /^[a-z][a-z0-9_]*$/.test(payload.sound) ? { sound: payload.sound } : {}),
        },
        data: androidData,
      };
      }
    } else if (device.platform === "ios") {
      // APNs payload is limited to 4KB — keep data minimal.
      message.ios = {
        priority: urgency.toLowerCase(),
        ttl,
        notification: { title: payload.title, body: payload.body },
        ...(payload.data ? { data: stringifyData(payload.data) } : {}),
      };
    } else {
      message.webpush = {
        headers: {
          TTL: String(ttl),
          Urgency: urgency.toLowerCase(),
          ...(payload.tag ? { Topic: payload.tag.slice(0, 32) } : {}),
        },
        notification: {
          title: payload.title,
          body: payload.body,
          ...(payload.icon ? { icon: payload.icon } : {}),
          ...(payload.badge ? { badge: payload.badge } : {}),
          ...(payload.sound ? { sound: payload.sound } : {}),
        },
      };
    }

    try {
      // sendEachForMulticast resolves with per-token results (HTTP v1): a dead
      // token surfaces as an error entry instead of throwing the whole batch.
      const batch = await loaded.admin!.sendEachForMulticast(message);
      const response = batch?.responses?.[0];
      if (response?.success) return { ok: true };

      const error = response?.error as { code?: string; message?: string } | undefined;
      const code = String(error?.code || "");
      const text = error?.message || "FCM delivery failed";
      if (/registration-token-not-registered|invalid-registration-token|^UNREGISTERED$/.test(code)) {
        return { ok: false, invalid: true, error: `FCM token invalid (${code})` };
      }
      return { ok: false, invalid: false, error: `FCM: ${code} ${text}`.slice(0, 300) };
    } catch (error: any) {
      const code = String(error?.code || "");
      if (/registration-token-not-registered|invalid-registration-token|^UNREGISTERED$/.test(code)) {
        return { ok: false, invalid: true, error: code.slice(0, 120) };
      }
      return {
        ok: false,
        invalid: false,
        error: error?.message ? String(error.message).slice(0, 300) : "FCM request failed",
      };
    }
  },
};