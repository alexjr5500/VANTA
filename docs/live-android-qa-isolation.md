# VANTA Live QA — separate Android build and deployment gate

This is an internal, non-debuggable candidate, not a production APK. It uses the
same Kotlin WebView activity, a separate package (com.vanta.app.liveqa), separate
signing variables, a required VANTA HTTPS preview origin, and a QA manifest that
removes production app links, notification permission, Firebase initialization and
the app's FCM messaging service. QA mode does not apply the Google Services
plugin and disables the release/debug variants. The ordinary production release
path is unchanged. Do not distribute or install an APK before verification.

## Compile-only CI
The Android Live QA isolation job in the standard pull request workflow uses a throwaway signing key and a
synthetic preview URL. It must never launch the app or upload its APK. It verifies
origin rejection, package identity, label, non-debuggable status, manifest,
certificate and absent Google Services generated resources. It proves build
isolation only, not actual backend, socket, WebRTC or WebView behavior.

## Actual isolated deployment — REQUIRED before any device launch
- Use an explicitly approved dedicated nonproduction frontend and backend at
  the intended commit, with synthetic users and separate PostgreSQL, Redis and
  storage. Do not change the existing production or other staging services.
- Configure only the dedicated LiveKit Cloud test project. Use matching frontend
  NEXT_PUBLIC_LIVEKIT_URL and backend media project; verify the production host
  is different without exposing credentials. Never copy production secrets.
- Verify NEXT_PUBLIC_API_URL and NEXT_PUBLIC_SOCKET_URL resolve exclusively to
  the intended test backend; verify actual deployment configuration and outbound
  requests including redirects, WebSockets, WebRTC and service workers. A trusted
  preview suffix does NOT prove that its API or media traffic is isolated.
- Disable real payments, withdrawals, production push, emails, marketing and
  other real-user delivery channels; do not restore production user data.
- Check Vercel/Railway costs and existing test capacity before provisioning.
  Existing staging backend is on audit/production-stability-admin-safety;
  inventory shows no LiveKit variables. Vercel project reports zero available
  custom environments. Do not reuse that backend or promote any preview.
- Use an independently controlled QA keystore (not the CI throwaway key or any
  production key); compare its public fingerprint with the production signer
  and confirm they differ. Keep all key material out of git, logs and chat.

Only after these checks, build internally from android/ with Java 17, SDK 36 and
Gradle 8.11.1. Supply VANTA_QA_KEYSTORE_PATH, VANTA_QA_KEYSTORE_PASSWORD,
VANTA_QA_KEY_ALIAS and VANTA_QA_KEY_PASSWORD securely outside source control.
Do not set any ANDROID_KEYSTORE_* or production signing variables.

    gradle --no-daemon -PvantaLiveQa=true -PvantaLiveQaOrigin=https://<approved-preview>-vanta-73db.vercel.app assembleLiveQa

Verify package/signature/manifest before installation on a controlled device.
Use the existing live-device-evidence.mjs collector, synthetic media, and
separate Android startup/recovery/audio-sync measurements. No production APK
release, public download, real payments or provider migration is authorized.


## Viewer recovery instrumentation
The opt-in live benchmark now records SDK signaling duration and the elapsed
time from SDK reconnecting to the first video presentation at or after
reconnected. Only viewer benchmark surfaces participate; local host previews
are excluded. Hidden tabs, stale callback generations, failed sessions and
superseded recoveries cannot be reported as successful recoveries. Unsupported
requestVideoFrameCallback remains unmeasured. One-shot observers are armed
on recovery and cleaned up on remount/visibility changes. Reports are local
and bounded to 20 recovery attempts. Presentation is not proof of fresh
incoming RTP, audio recovery, or time from physical network restoration.
Physical Android tests remain mandatory; no provider selection or startup
speedup is inferred from these diagnostics.
